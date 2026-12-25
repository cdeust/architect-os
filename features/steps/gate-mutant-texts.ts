import { generate } from '@babel/generator';
import { parse, parseExpression, type ParserOptions } from '@babel/parser';
import { isExpression, isSwitchCase, type File, type Node, type SwitchStatement } from '@babel/types';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isProduction } from '../../tools/test-gate/src/domain/layout.js';
import { CONFIG_PATH, parseGateConfig } from '../../tools/test-gate/src/infrastructure/config.js';
import { mutatedSource, type Replacement } from '../../tools/test-gate/src/infrastructure/mutated-source.js';
import { mutationLots } from '../../tools/test-gate/src/infrastructure/mutation-inventory.js';
import { ROOT, Then } from './helpers.js';

// Steps of features/repository/gate-mutant-texts.feature. The mutation tool puts a new node in the tree of a file: the
// same is done here, with its parser, and the tree is printed with its printer. The text of the gate must print the same.

const optionsOf = (file: string): ParserOptions => ({
  sourceType: 'module',
  plugins: file.endsWith('.ts') ? ['typescript'] : [],
});
const printed = (tree: Node): string => generate(tree, { comments: false, compact: true }).code;

/** Where a node stands: the node or the list that holds it, and its name there. */
interface Place {
  readonly holder: Record<string, unknown>;
  readonly name: string;
  readonly parent: Node;
  readonly node: Node;
}

/** The outermost places of `tree` whose node stands from `start` to `end`, a list and its node being one step. */
function placesOf(tree: Node, start: number, end: number): Place[] {
  const found: Place[] = [];
  const within = (holder: object, parent: Node): void => {
    for (const [name, value] of Object.entries(holder)) {
      if (value === null || typeof value !== 'object' || name === 'loc' || name === 'extra') continue;
      const node = value as Node;
      if (typeof node.type !== 'string') within(value, parent);
      else if (Number(node.start) <= start && Number(node.end) >= end) {
        if (node.start === start && node.end === end)
          found.push({ holder: holder as Record<string, unknown>, name, parent, node });
        within(node, node);
      }
    }
  };
  within(tree, tree);
  return found;
}

/** The node that the tool printed as `replacement`, read as what it replaces is: an expression, a case or a statement. */
function newNode(file: string, old: Node, replacement: string): Node {
  const options: ParserOptions = {
    ...optionsOf(file),
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
    allowSuperOutsideMethod: true,
    errorRecovery: true,
  };
  if (isExpression(old)) return parseExpression(replacement, options);
  if (isSwitchCase(old)) {
    const [statement] = parse(`switch (0) {${replacement}\n}`, options).program.body;
    return (statement as SwitchStatement).cases[0] as Node;
  }
  return parse(replacement, options).program.body[0] as Node;
}

/** The operator of a node, or its kind alone. */
const kindOf = (node: Node) => `${node.type} ${'operator' in node ? node.operator : ''}`;

/** One mutant, with the place it takes in the tree of its file. */
interface Placed {
  readonly file: string;
  readonly source: string;
  readonly mutant: Replacement;
  readonly tree: Node;
  readonly start: number;
  readonly end: number;
}

/** What the tool names: the tree of the file, with the new node in the place of the old one. */
function named({ file, mutant, tree, start, end }: Placed): string[] {
  return placesOf(tree, start, end).map(({ holder, name, node }) => {
    holder[name] = newNode(file, node, mutant.replacement);
    try {
      return printed(tree);
    } finally {
      holder[name] = node;
    }
  });
}

/** Whether `text` is a program, and the one the tool names. */
function reads(placed: Placed, text: string): boolean {
  let read: string;
  try {
    read = printed(parse(text, optionsOf(placed.file)));
  } catch {
    return false;
  }
  return named(placed).includes(read);
}

/**
 * The shape of a mutant: its mutator, what holds the old node and where, the old node, the new one, and whether the tool
 * printed a comment with it. What stands around a node decides whether the text of the new one keeps its place.
 */
function shapeOf({ file, mutant, tree, start, end }: Placed, mutator: string): string {
  const { parent, name, node } = placesOf(tree, start, end)[0] as Place;
  const added = newNode(file, node, mutant.replacement);
  const comments = `${added.leadingComments?.length ?? 0} ${added.trailingComments?.length ?? 0}`;
  return [mutator, kindOf(parent), name.replace(/^\d+$/, 'n'), kindOf(node), kindOf(added), comments].join(
    ' | ',
  );
}

/** Every mutant of `files`, each with its shape. */
async function* mutantsOf(files: readonly string[]): AsyncGenerator<{ shape: string; placed: Placed }> {
  const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
  const perimeter = { judged: [], files: [], retired: files, changedLines: new Map() };
  for (const { file, mutants } of await mutationLots(ROOT, perimeter, undefined, read)) {
    const source = read(file);
    const tree: File = parse(source, optionsOf(file));
    const starts = [0, ...[...source.matchAll(/\n/g)].map(({ index }) => index + 1)];
    const offset = ({ line, column }: Replacement['start']) => (starts[line - 1] as number) + column - 1;
    for (const mutant of mutants) {
      const placed = { file, source, mutant, tree, start: offset(mutant.start), end: offset(mutant.end) };
      yield { shape: shapeOf(placed, mutant.mutatorName), placed };
    }
  }
}

/** The mutants whose text, as `write` gives it, does not read as the tree the tool names: one of each shape is tried. */
async function misread(files: readonly string[], write: (placed: Placed) => string): Promise<string[]> {
  const seen = new Set<string>();
  const wrong: string[] = [];
  for await (const { shape, placed } of mutantsOf(files)) {
    if (seen.has(shape)) continue;
    seen.add(shape);
    if (!reads(placed, write(placed)))
      wrong.push(`${placed.file}:${placed.mutant.start.line} ${shape} ${placed.mutant.replacement}`);
  }
  assert.ok(seen.size > 0, 'no mutant was read');
  return wrong;
}

/** The production files that git holds, those the gate mutates. */
function production(): string[] {
  const config = parseGateConfig(readFileSync(join(ROOT, CONFIG_PATH), 'utf8'));
  assert.ok(!('failure' in config));
  const listed = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0');
  return listed.filter((path) => isProduction(config, path));
}

Then(
  'the text of one mutant of each shape reads as the tree that the mutation tool names',
  { timeout: 600_000 },
  async function () {
    assert.deepEqual(
      await misread(production(), ({ file, source, mutant }) => mutatedSource(file, source, mutant)),
      [],
    );
  },
);

Then(
  'the same reading refuses a text that only exchanges the characters of {string}',
  async function (file: string) {
    const spliced = ({ source, start, end, mutant }: Placed) =>
      source.slice(0, start) + mutant.replacement + source.slice(end);
    assert.notDeepEqual(await misread([file], spliced), []);
  },
);
