import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRubric, rubricDimensions, rubricFile } from '../../packages/sandbox/src/review-rubric.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// REVIEW.md, the review policy of this repository in the form of the playbook (docs/design/journal/210.md): three
// passes, each with its rubric; what Important means; the cap on nits; what is not reported. Its form is closed, so
// that a pass, a rubric or a section cannot leave it without the gate turning red.

/** The passes, in the order of the file, each with the dimension of its rubric. */
const PASSES = [
  ['Bugs', 'correctness'],
  ['Security', 'security'],
  ['Compliance', 'conformity'],
] as const;
const SECTIONS = ['Passes', 'What Important means here', 'Cap the nits', 'Do not report'];
/** The section of CLAUDE.md that stays the list of what a review refuses. */
const REFUSALS = 'What the review must refuse';
/** The line by which CLAUDE.md sends a session to the policy. */
const POINTER = '`REVIEW.md`';

/** What the policy is checked against: the tree, the rubrics, CLAUDE.md, and the cap of the CI answer. */
interface Around {
  /** A path of the repository that exists. */
  exists: (path: string) => boolean;
  /** The lines of .gitignore. */
  ignored: string[];
  /** The text of a file of packages/sandbox, `undefined` when it is absent. */
  launcher: (file: string) => string | undefined;
  claude: string;
  /** `maxItems` of `notes` in .github/claude-review/review.schema.json. */
  notesCap: number;
}

const bullets = (body: string): string[] =>
  body
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2));

function passDefects(given: string[], around: Around): string[] {
  const defects: string[] = [];
  if (given.length !== PASSES.length) defects.push(`${given.length} passes, not ${PASSES.length}`);
  PASSES.forEach(([label, dimension], at) => {
    const line = given[at] ?? '';
    if (!line.startsWith(`${label}: `)) return void defects.push(`pass ${at + 1} is not ${label}`);
    const named = / Rubric: `([^`]+)`$/.exec(line)?.[1];
    const expected = `packages/sandbox/${rubricFile(dimension)}`;
    if (named !== expected)
      return void defects.push(`the pass ${label} does not end with its rubric ${expected}`);
    const rubric = around.launcher(rubricFile(dimension));
    try {
      parseRubric(rubric ?? '', dimension);
    } catch {
      defects.push(`the rubric of the pass ${label} does not load`);
    }
  });
  return defects;
}

function refusalNamingDefects(compliance: string, important: string): string[] {
  const defects: string[] = [];
  for (const [where, body] of [
    ['the pass Compliance', compliance],
    ['the definition of Important', important],
  ] as const) {
    if (!body.includes('`CLAUDE.md`') || !body.includes(`"${REFUSALS}"`))
      defects.push(`${where} does not name "${REFUSALS}" of CLAUDE.md`);
  }
  return defects;
}

function claudeDefects(around: Around): string[] {
  const defects: string[] = [];
  if (!around.claude.includes(`\n## ${REFUSALS}\n`)) defects.push(`CLAUDE.md has no section "${REFUSALS}"`);
  if (!around.claude.includes(POINTER)) defects.push('CLAUDE.md does not point to REVIEW.md');
  // The playbook names a page, not a byte limit. We check the source a session reads, not a viewport.
  // We reserve the at sign in this one file: even a short instruction can import a whole manual.
  const page = around.claude.replace(/\n$/, '').split('\n');
  if (page.length > 54 || page.some((line) => line.length > 96 || line.includes('\t')))
    defects.push('CLAUDE.md exceeds one page');
  if (around.claude.includes('@')) defects.push('CLAUDE.md reserves the at sign to prevent imports');
  if (!around.claude.includes('`docs/engineering.md`') || !around.exists('docs/engineering.md'))
    defects.push('CLAUDE.md has lost its command and boundary reference');
  const list = around.claude.split(`\n## ${REFUSALS}\n`)[1]?.split(/^## /m)[0] ?? '';
  if (bullets(list).length < 16) defects.push('CLAUDE.md has fewer than sixteen refusal clauses');
  return defects;
}

function capDefects(cap: string, notesCap: number): string[] {
  const capped = /^Report at most (\d+) nits per review; summarize the rest as a count\.$/m.exec(cap)?.[1];
  if (capped === undefined) return ['the cap of the nits is not written in its sentence'];
  if (Number(capped) !== notesCap)
    return [`the cap is ${capped} nits, the answer of the CI review takes ${notesCap} notes`];
  return [];
}

function exclusionDefects(skipped: string, around: Around): string[] {
  const defects: string[] = [];
  const excluded = bullets(skipped);
  if (excluded.length === 0) defects.push('nothing is excluded');
  for (const line of excluded) {
    const path = /^`([^`]+)`: /.exec(line)?.[1];
    // A line without a path says a kind of finding, not a place.
    if (path === undefined) continue;
    const bare = path.replace(/\/$/, '');
    if (!around.exists(bare) && !around.ignored.some((rule) => rule.replace(/^\//, '') === path))
      defects.push(`the excluded path ${path} is neither in the tree nor ignored`);
  }
  return defects;
}

/** Why the policy is refused; nothing when it holds. */
export function policyDefects(text: string, around: Around): string[] {
  const [head, ...parts] = text.split(/^## /m);
  if (!head!.startsWith('# Review instructions\n')) return ['the title is not "# Review instructions"'];
  const sections = parts.map((part) => ({
    title: part.slice(0, part.indexOf('\n')),
    body: part.slice(part.indexOf('\n') + 1),
  }));
  const titles = sections.map(({ title }) => title);
  if (JSON.stringify(titles) !== JSON.stringify(SECTIONS))
    return [`the sections are ${JSON.stringify(titles)}, not ${JSON.stringify(SECTIONS)}`];
  const [passes, important, cap, skipped] = sections.map(({ body }) => body) as [
    string,
    string,
    string,
    string,
  ];
  const given = bullets(passes);
  return [
    ...passDefects(given, around),
    ...refusalNamingDefects(given[2] ?? '', important),
    ...claudeDefects(around),
    ...(/\bA Nit never blocks\b/.test(important) ? [] : ['a Nit is not said never to block']),
    ...capDefects(cap, around.notesCap),
    ...exclusionDefects(skipped, around),
  ];
}

const aroundOf = (root: string): Around => ({
  exists: (path) => existsSync(join(root, path)),
  ignored: readFileSync(join(root, '.gitignore'), 'utf8').split('\n'),
  launcher: (file) => {
    const path = join(root, 'packages', 'sandbox', file);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  },
  claude: readFileSync(join(root, 'CLAUDE.md'), 'utf8'),
  notesCap: (
    JSON.parse(readFileSync(join(root, '.github', 'claude-review', 'review.schema.json'), 'utf8')) as {
      properties: { notes: { maxItems: number } };
    }
  ).properties.notes.maxItems,
});

interface World {
  text: string;
  around: Around;
}
const worldOf = (world: Parameters<typeof stored>[0]) => stored<World>(world, 'reviewPolicy');

Given('the committed review policy', function () {
  this.state['reviewPolicy'] = {
    text: readFileSync(join(ROOT, 'REVIEW.md'), 'utf8'),
    around: aroundOf(ROOT),
  } satisfies World;
});

const replaced = (w: World, from: string | RegExp, to: string): void => {
  const changed = w.text.replace(from, to);
  assert.notEqual(changed, w.text, `the committed policy holds no ${String(from)}`);
  w.text = changed;
};
const BREAKS: Record<string, (w: World) => void> = {
  'another title': (w) => replaced(w, '# Review instructions', '# Review'),
  'the pass Security removed': (w) => replaced(w, /^- Security: .*\n/m, ''),
  'the passes in another order': (w) => replaced(w, /^(- Bugs: .*\n)(- Security: .*\n)/m, '$2$1'),
  'a pass that names the rubric of another': (w) =>
    replaced(w, 'rubrics/security.json', 'rubrics/correctness.json'),
  'a pass without its rubric': (w) => replaced(w, ' Rubric: `packages/sandbox/rubrics/correctness.json`', ''),
  'the section of the cap removed': (w) => replaced(w, /^## Cap the nits\n[^#]*/m, ''),
  'a section added': (w) => void (w.text += '\n## Exceptions\n\nNone.\n'),
  'a cap the answer of the CI review does not take': (w) => replaced(w, 'at most 3 nits', 'at most 5 nits'),
  'a cap without a number': (w) => replaced(w, 'at most 3 nits', 'at most a few nits'),
  'a Nit that may block': (w) => replaced(w, 'A Nit never blocks', 'A Nit seldom blocks'),
  'Important defined without the refusals of CLAUDE.md': (w) =>
    replaced(w, 'breaches a rule of "What the review must refuse" (`CLAUDE.md`)', 'breaches a policy'),
  'the pass Compliance without the refusals of CLAUDE.md': (w) =>
    replaced(w, 'the section "What the review must refuse" of `CLAUDE.md`', 'our design principles'),
  'an excluded path the tree does not hold': (w) => replaced(w, '`package-lock.json`', '`src/gen/`'),
  'no exclusion': (w) => replaced(w, /^## Do not report\n[^]*$/m, '## Do not report\n\nNothing.\n'),
  'a rubric that does not load': (w) => {
    const { launcher } = w.around;
    w.around.launcher = (file) => (file === 'rubrics/conformity.json' ? '{}' : launcher(file));
  },
  'a rubric removed from the launcher': (w) => {
    const { launcher } = w.around;
    w.around.launcher = (file) => (file === 'rubrics/security.json' ? undefined : launcher(file));
  },
  'a CLAUDE.md without the section of the refusals': (w) =>
    void (w.around.claude = w.around.claude.replace(`## ${REFUSALS}`, '## Review')),
  'a CLAUDE.md that no longer points to the policy': (w) =>
    void (w.around.claude = w.around.claude.replaceAll(POINTER, '`the policy`')),
  'a CLAUDE.md longer than a page': (w) => void (w.around.claude += '\n'.repeat(55)),
  'a CLAUDE.md with an overwide line': (w) => void (w.around.claude += 'x'.repeat(97)),
  'a CLAUDE.md with a tab': (w) => void (w.around.claude = w.around.claude.replace(' ', '\t')),
  'a CLAUDE.md that imports a second file': (w) => void (w.around.claude += '@README.md'),
  'a CLAUDE.md that drops the reference path': (w) =>
    void (w.around.claude = w.around.claude.replaceAll('`docs/engineering.md`', 'the reference')),
  'a CLAUDE.md without its reference': (w) => {
    const { exists } = w.around;
    w.around.exists = (file) => file !== 'docs/engineering.md' && exists(file);
  },
  'a CLAUDE.md with an incomplete refusal list': (w) => {
    const at = w.around.claude.indexOf(`\n## ${REFUSALS}\n`);
    let count = 0;
    const shortened = w.around.claude.slice(at).replace(/^- .*/gm, (line) => (++count > 15 ? '' : line));
    w.around.claude = w.around.claude.slice(0, at) + shortened;
  },
};

When('the copy of the review policy is broken with {}', function (defect: string) {
  const apply = BREAKS[defect];
  assert.ok(apply !== undefined, `no break named "${defect}"`);
  apply(worldOf(this));
});

Then('the review policy holds', function () {
  const { text, around } = worldOf(this);
  assert.deepEqual(policyDefects(text, around), []);
});

Then('the review policy is refused', function () {
  const { text, around } = worldOf(this);
  assert.notDeepEqual(policyDefects(text, around), []);
});

Then('every dimension that has a rubric is the rubric of one pass', function () {
  assert.deepEqual([...rubricDimensions()].sort(), PASSES.map(([, dimension]) => dimension).sort());
});
