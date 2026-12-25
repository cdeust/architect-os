import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CREDENTIAL_SHAPES,
  loadSources,
  readModel,
  treeReader,
  type PathKind,
  type Sources,
} from './architecture-files.js';
import { loadPlaybook, readPlaybook } from './playbook-file.js';
import { STATUSES } from './svg-kit.js';

// The synthetic model of the views of docs/diagrams/ (journal §227): a few bricks of each status on the stations of a
// frame of its own, an overview, three explanations, the figure of the playbook and a roadmap, under
// features/fixtures/diagram-model/, in the layout the real files have. The scenarios that break a copy of the files, or
// change a brick and read what the views draw, start from it, never from the bricks of architect-os: a gap that closes
// or a brick that moves on main changes no scenario. What stays on the real files is the equality of each committed
// view with what its files give, the schemas of those files, and the checks that read a committed image whatever it
// holds.
//
// Its tree is not on disk: a committed manifest, tree.json, gives the text of each file the literal checks read (the
// scripts of package.json, the source files that call the reader of a receipt, the cases of a command file, a workflow,
// a ruleset, a profile) and the files a brick or a step names; a directory is any parent of one of them. A file of the
// model ending in .feature would be run by Cucumber and counted by the gate, which is why the evidence of its ready
// bricks lives in the manifest too. One path is read from the repository: the shapes of a credential, which are the
// floor every text of a view is held to, never a copy of it.

export const MODEL_DIR = join('features', 'fixtures', 'diagram-model');
export const MODEL_TREE = 'tree.json';
/** The scenario file the ready bricks of the model name, and a brick turned ready by a scenario names: a file of the manifest. */
export const MODEL_EVIDENCE = 'features/fixture/shown.feature';

export class SyntheticModelRefused extends Error {
  constructor(readonly reasons: string[]) {
    super(`the synthetic model is refused:\n${reasons.join('\n')}`);
  }
}

export interface SyntheticModel {
  sources: Sources;
  playbook: unknown;
}

/** A path of the manifest: relative, in the form a brick names it, inside the model. */
function pathDefect(path: string): string | undefined {
  if (path === '' || path.startsWith('/') || path.endsWith('/')) return 'is not a relative path of a file';
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..'))
    return 'leaves the model or names a part twice';
  if (path === CREDENTIAL_SHAPES) return 'is read from the repository, never from the model';
  return undefined;
}

/** The reading of the manifest: the files it gives, by path, or every reason it is refused. */
export function readTree(value: unknown): { files: Map<string, string>; reasons: string[] } {
  const reasons: string[] = [];
  const files = new Map<string, string>();
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    reasons.push(`${MODEL_TREE}: the manifest is not an object`);
    return { files, reasons };
  }
  for (const key of Object.keys(value))
    if (key !== 'files') reasons.push(`${MODEL_TREE}: the manifest has an unknown key "${key}"`);
  const given = (value as Record<string, unknown>)['files'];
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    reasons.push(`${MODEL_TREE}: files is not an object of paths`);
    return { files, reasons };
  }
  for (const [path, text] of Object.entries(given)) {
    const defect = pathDefect(path);
    if (defect !== undefined) reasons.push(`${MODEL_TREE}: ${path} ${defect}`);
    else if (typeof text !== 'string') reasons.push(`${MODEL_TREE}: ${path} gives no text`);
    else files.set(path, text);
  }
  for (const path of files.keys())
    for (const other of files.keys())
      if (other.startsWith(`${path}/`)) reasons.push(`${MODEL_TREE}: ${path} is a file and a directory`);
  return { files, reasons };
}

/** The tree the manifest gives: its files, their parents as directories, and the shapes of a credential of `root`. */
export function manifestReader(
  files: ReadonlyMap<string, string>,
  root: string,
): Pick<Sources, 'kindOf' | 'readText' | 'listFiles'> {
  const repository = treeReader(root);
  const directories = new Set<string>();
  for (const path of files.keys()) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) directories.add(parts.slice(0, i).join('/'));
  }
  const kindOf = (path: string): PathKind =>
    path === CREDENTIAL_SHAPES
      ? repository.kindOf(path)
      : files.has(path)
        ? 'file'
        : directories.has(path)
          ? 'directory'
          : undefined;
  return {
    kindOf,
    readText: (path) => (path === CREDENTIAL_SHAPES ? repository.readText(path) : files.get(path)),
    listFiles: (dir) => [...files.keys()].filter((path) => path.startsWith(`${dir}/`)).sort(),
  };
}

/**
 * What the scenarios ask of the model, each by name: a brick of every status, a gap id that two bricks hold and one
 * of two digits, a practice cited by one brick alone and one cited by two, a brick of no practice, two beyond entries
 * and the evidence its ready bricks name. A model that loses one is refused here, before a scenario reads it.
 */
export function modelDefects(model: SyntheticModel): string[] {
  const defects: string[] = [];
  if (model.sources.kindOf(MODEL_EVIDENCE) !== 'file')
    defects.push(`the manifest gives no file ${MODEL_EVIDENCE}`);
  let bricks;
  try {
    bricks = readModel(model.sources).bricks;
  } catch (error) {
    return [...defects, `the views refuse the model: ${(error as Error).message}`];
  }
  const reasons: string[] = [];
  const playbook = readPlaybook(model.playbook, reasons);
  defects.push(...reasons.map((r) => `the playbook view refuses the model: ${r}`));
  for (const status of STATUSES)
    if (!bricks.some((b) => b.status === status)) defects.push(`no brick is marked ${status}`);
  const holders = new Map<string, number>();
  for (const b of bricks) for (const id of b.gap) holders.set(id, (holders.get(id) ?? 0) + 1);
  if (![...holders.values()].some((n) => n > 1)) defects.push('no gap id is held by two bricks');
  if (![...holders.keys()].some((id) => /\d\d$/.test(id))) defects.push('no gap id has two digits');
  const citing = (name: string) => bricks.filter((b) => b.practice.name === name).length;
  const practices = playbook.practices.map((p) => p.name);
  if (!practices.some((name) => citing(name) === 1)) defects.push('no practice is cited by one brick alone');
  if (!practices.some((name) => citing(name) > 1)) defects.push('no practice is cited by two bricks');
  if (citing('none') === 0) defects.push('no brick cites no practice');
  if (bricks.filter((b) => b.beyond !== undefined).length < 2)
    defects.push('fewer than two bricks say beyond');
  return defects;
}

/** The synthetic model under `root` (the root of the repository): its files, read by the readers of the real ones. */
export function loadSyntheticModel(root: string): SyntheticModel {
  const dir = join(root, MODEL_DIR);
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(dir, MODEL_TREE), 'utf8')) as unknown;
  } catch {
    throw new SyntheticModelRefused([`${MODEL_TREE}: is not JSON`]);
  }
  return modelOf(loadSources(dir), loadPlaybook(dir), manifest, root);
}

/** The model from its files as read, and the manifest of its tree; refused, with every reason, when either is broken. */
export function modelOf(files: Sources, playbook: unknown, manifest: unknown, root: string): SyntheticModel {
  const tree = readTree(manifest);
  if (tree.reasons.length > 0) throw new SyntheticModelRefused(tree.reasons);
  const model = { sources: { ...files, ...manifestReader(tree.files, root) }, playbook };
  const defects = modelDefects(model);
  if (defects.length > 0) throw new SyntheticModelRefused(defects);
  return model;
}

/**
 * Where a text names a brick or a gap row of architect-os, in the forms a scenario or a step uses to name one: a brick
 * file, the id of its group, its chip or its mark, a brick between quotes or as a cell of a table, a brick a step
 * changes; and a gap id of the roadmap as a word. Each finding says the form it was found in.
 */
export function realNamesIn(text: string, bricks: readonly string[], gaps: readonly string[]): string[] {
  const found: string[] = [];
  for (const id of bricks)
    for (const form of [
      `bricks/${id}.json`,
      `'${id}.json'`,
      `brick-${id}"`,
      `chip-${id}"`,
      `mark-${id}"`,
      `"${id}"`,
      `| ${id} `,
      `brick(c, '${id}')`,
      `markReady(c, '${id}')`,
    ])
      if (text.includes(form)) found.push(`the brick ${id}, as ${form}`);
  for (const id of gaps)
    if (new RegExp(`(?<![\\w-])${id.replace(/[-]/g, '\\-')}(?![\\w-])`).test(text))
      found.push(`the gap row ${id}`);
  return found;
}
