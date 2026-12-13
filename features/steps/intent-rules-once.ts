import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Then, ROOT, stored, When } from './helpers.js';

// The reading rules of an intent live in docs/design/journal/191.md alone (journal, §191). The codes are read from
// the code that defines them, so there is one source; the phrases are the closed set of ways a rule was restated.

const RULES_HOME = 'docs/design/journal/191.md';
const TEMPLATE = 'plugins/architect-os/templates/intent.md';

/** Phrases that state how an intent is read, as the template header and the guides once did. */
const RULE_PHRASES: readonly RegExp[] = [
  /starts? with "## "/i,
  /fenced code block/i,
  /(?:host|comments?) (?:removes|are removed)/i,
  /removes? comments/i,
];

function walk(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, directory)).sort()) {
    const path = `${directory}/${entry}`;
    if (entry === 'node_modules' || entry === 'dist') continue;
    if (statSync(join(ROOT, path)).isDirectory()) walk(path, found);
    else if (/\.(md|json)$/.test(entry)) found.push(path);
  }
  return found;
}

function sourceFiles(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, directory)).sort()) {
    const path = `${directory}/${entry}`;
    if (entry === 'node_modules' || entry === 'dist' || entry === 'features') continue;
    if (statSync(join(ROOT, path)).isDirectory()) sourceFiles(path, found);
    else if (entry.endsWith('.ts')) found.push(path);
  }
  return found;
}

const definedCodes = (): string[] => {
  const codes = new Set<string>();
  for (const file of [
    ...sourceFiles('tools/plan/src'),
    'packages/contracts/src/intent.ts',
    'packages/sandbox/src/intent-source.ts',
    'tools/define/src/infrastructure/intent-decision.ts',
  ]) {
    for (const match of readFileSync(join(ROOT, file), 'utf8').matchAll(/INTENT_[A-Z_]+/g))
      codes.add(match[0]);
  }
  assert.ok(codes.size > 0, 'tools/plan defines no INTENT_ code: the scan would prove nothing');
  return [...codes].sort();
};

const documents = (): Map<string, string> => {
  const paths = ['README.md', ...walk('docs'), ...walk('plugins')].filter((path) => path !== RULES_HOME);
  return new Map(paths.map((path) => [path, readFileSync(join(ROOT, path), 'utf8')]));
};

const namingCode = (docs: Map<string, string>): string[] => {
  const codes = definedCodes();
  return [...docs].filter(([, text]) => codes.some((code) => text.includes(code))).map(([path]) => path);
};

const restating = (docs: Map<string, string>): string[] =>
  [...docs].filter(([, text]) => RULE_PHRASES.some((phrase) => phrase.test(text))).map(([path]) => path);

When('I read every document of the README, docs and the plugin outside journal 191', function () {
  this.state['documents'] = documents();
});

Then('none of them names an INTENT_ code defined by the code of Plan', function () {
  assert.deepEqual(namingCode(stored<Map<string, string>>(this, 'documents')), []);
});

Then('none of them restates a reading rule of the intent', function () {
  assert.deepEqual(restating(stored<Map<string, string>>(this, 'documents')), []);
});

When(
  'I read a copy of the plugin template that also names the code of a refusal defined by the code of Plan',
  function () {
    const docs = new Map([
      [TEMPLATE, `${readFileSync(join(ROOT, TEMPLATE), 'utf8')}\n${definedCodes()[0]}\n`],
    ]);
    this.state['copy'] = docs;
  },
);

When(
  'I read a copy of the plugin template that also says the host reads a line that starts with "## " as a part',
  function () {
    const text = `${readFileSync(join(ROOT, TEMPLATE), 'utf8')}\nThe host reads a line that starts with "## " as a part.\n`;
    this.state['copy'] = new Map([[TEMPLATE, text]]);
  },
);

Then('that copy is refused for naming an INTENT_ code', function () {
  assert.deepEqual(namingCode(stored<Map<string, string>>(this, 'copy')), [TEMPLATE]);
});

Then('that copy is refused for restating a reading rule', function () {
  assert.deepEqual(restating(stored<Map<string, string>>(this, 'copy')), [TEMPLATE]);
});
