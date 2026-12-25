import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  hostWords,
  quotedLine,
  unseenCharacters,
  type PageLine,
  type PlanForm,
} from '@architect-os/contracts';
import type { GivenClaim } from '../../src/build-claims.js';
import type { DeliveryDemands } from '../../src/delivery-target.js';
import { loadPlanForm, readPlanFormText } from '../../src/intent-source.js';
import { PLAN_FORM_FILE } from '../../src/report-source.js';
import { renderReport, reportLines, type KeptVerdict, type ReportSource } from '../../src/review-report.js';
import type { CommittedLine } from '../../src/cited-trees.js';
import {
  claimsRefusal,
  committedLines,
  criteriaRefusal,
  findingLevels,
  findingsReplays,
} from '../../src/review-verdict.js';
import { parseStepFile } from '../../src/step-file.js';
import { buildRecord, stepRecordSchema, type RecordParts } from '../../src/step-record.js';
import { Given, PKG, ROOT, Then, When, stored, type SandboxWorld } from './helpers.js';
import { playedStep } from './step-tool.js';

// The report of a step (review-report.feature): pure, over a source the scenario builds, then over the step tool.

const FIXTURES = join(PKG, 'fixtures', 'report');
/** The hostile corpus of the Plan's pages (journal, §282): one source for every page the host lays out. */
const CORPORA = join(ROOT, 'tools', 'plan', 'features', 'fixtures', 'readable');

interface Scene {
  source: ReportSource;
  /** What the sessions wrote where a verdict quotes the change: line 1 of `src/a.ts`. */
  quote: string;
  lines?: PageLine[];
  report?: string;
}
const scene = (world: SandboxWorld): Scene => stored<Scene>(world, 'report');

/** Characters a scenario names: `{rlo}` the right-to-left override, `{zw}` the zero-width space, `{ls}` U+2028. */
const given = (text: string): string =>
  text.replaceAll('{rlo}', '\u202e').replaceAll('{zw}', '\u200b').replaceAll('{ls}', '\u2028');

/** What every session of a source wrote: the texts a scenario may replace, each in its place. */
interface Texts {
  briefItem: string;
  instead: string;
  /** A reason, a thing not checked, a cited quote: text of several lines where its contract allows it. */
  words: string;
  quote: string;
}

const NEUTRAL: Texts = {
  briefItem: 'Keep the list in one file',
  instead: 'Two files, one per kind',
  words: 'The kinds are split as the departure says.',
  quote: "export const kinds = ['a', 'b'];",
};

/** A source of the fixtures, as written: its texts are placeholders, its record the parts the step gives. */
export interface WrittenSource {
  step: unknown;
  claims: GivenClaim[];
  verdicts: Record<string, KeptVerdict>;
  demands: DeliveryDemands;
  committed?: CommittedLine[];
  record: Pick<RecordParts, 'sessions' | 'checks' | 'reviews' | 'outcome'> &
    Partial<Pick<RecordParts, 'tickets' | 'claims' | 'freshInputs'>> & { inputs?: (keyof typeof INPUTS)[] };
}

const INPUTS = {
  'brief.md': 'Build the thing.\n',
  'step.json': '{}\n',
  'spec.md': '# Spec\n',
  'plan.md': '# Plan\n',
};

/** Each placeholder of a written source replaced by the text a session wrote there. */
function written(value: unknown, texts: Texts): unknown {
  if (typeof value === 'string')
    return value.replace(/\{\{(briefItem|instead|words|quote)\}\}/g, (_, key: keyof Texts) => texts[key]);
  if (Array.isArray(value)) return value.map((item) => written(item, texts));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, written(item, texts)]));
}

/** The kept files of a record: the verdict of each review, the result of each check, the departures when declared. */
function keptOf(parts: WrittenSource['record']): Record<string, string> {
  return Object.fromEntries([
    ...parts.checks.map(({ name }) => [`check.${name}.json`, `{"check":"${name}"}`]),
    ...parts.reviews.map(({ name }) => [`review.${name}.verdict.json`, `{"review":"${name}"}`]),
    ...(parts.claims === undefined ? [] : [['build.claims.json', '{"claims":[]}']]),
  ]);
}

/** A record the schema accepts, from the parts a source gives; the same tree, admission, launcher and form. */
function record({ inputs, ...parts }: WrittenSource['record']) {
  const files = (inputs ?? Object.keys(INPUTS)) as (keyof typeof INPUTS)[];
  return stepRecordSchema().parse(
    buildRecord({
      step: 'demo',
      admission_sha256: '4'.repeat(64),
      startedAt: new Date('2026-12-18T09:30:00.000Z'),
      tree: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
      inputs: Object.fromEntries(files.map((file) => [file, INPUTS[file]])),
      launcher: { 'code.json': '{}', [PLAN_FORM_FILE]: readPlanFormText() },
      kept: { run: 'r0fixture', files: keptOf(parts) },
      ...parts,
    }),
  );
}

/** The files of the sources: those of the first renders, of steps refused before any review, of judged steps. */
const SOURCES = ['sources.json', 'sources-stopped.json', 'sources-judged.json'];

/** What a scenario changes in a written source before the host reads it. */
export type Edit = (raw: WrittenSource) => void;

/** The source `name` of the fixtures, its sessions having written `texts`, changed by `edit`. */
function source(name: string, texts: Texts = NEUTRAL, edit: Edit = () => {}): ReportSource {
  const all = Object.assign(
    {},
    ...SOURCES.map(
      (file) => JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
  const raw = written(all[name], texts) as WrittenSource;
  edit(raw);
  const { step, claims, verdicts, demands, committed } = raw;
  return {
    step: parseStepFile(step),
    claims,
    verdicts,
    demands,
    committed: committed ?? [],
    record: record(raw.record),
  };
}

/** The scene of a source whose sessions wrote `texts`. */
const sourced = (name: string, texts: Texts = NEUTRAL): Scene => ({
  source: source(name, texts),
  quote: texts.quote,
});

/** The scene of a source a scenario changed, its sessions having written the neutral texts. */
export function editedSource(world: SandboxWorld, name: string, edit: Edit): void {
  world.state['report'] = { source: source(name, NEUTRAL, edit), quote: NEUTRAL.quote };
}

const form = (): PlanForm => loadPlanForm();

Given('the report source {string}', function (name: string) {
  this.state['report'] = sourced(name);
});

Given(
  'the report source {string}, whose check {string} runs with the argument {string}',
  function (name: string, check: string, argument: string) {
    const scene = sourced(name);
    const checks = scene.source.step.checks!.map((each) =>
      each.name === check ? { ...each, command: [...each.command, argument] } : each,
    );
    assert.ok(
      checks.some((each) => each.command.includes(argument)),
      check,
    );
    this.state['report'] = { ...scene, source: { ...scene.source, step: { ...scene.source.step, checks } } };
  },
);

Then('the report shows the command {string} in a code span', function (command: string) {
  const report = scene(this).report!;
  assert.ok(report.includes('`' + command + '`'), report);
});

Then(
  'the words of the host outside its code spans are those of the report of the source {string}',
  function (name: string) {
    assert.equal(hostWords(scene(this).lines!), hostWords(reportLines(form(), source(name))));
  },
);

/** The lines of a corpus, the empty ones left out: a text of several lines, and one line for a field of one. */
const corpus = (file: string) =>
  readFileSync(join(CORPORA, file), 'utf8')
    .split('\n')
    .filter((line) => line !== '');

Given(
  'the report source {string}, every text its sessions wrote reading the lines of {string}',
  function (name: string, file: string) {
    assert.equal(name, 'passed');
    const lines = corpus(file);
    this.state['report'] = sourced('passed', {
      // A departure is one line of its contract: the corpus joined on one, then its line, as the build may write.
      briefItem: lines.join(' ').slice(0, 500),
      instead: lines.join(' '),
      words: lines.join('\n'),
      quote: lines.find((line) => line.includes('</pre>'))!,
    });
  },
);

Given(
  'the report source {string}, every text its sessions wrote reading {string}',
  function (name: string, text: string) {
    assert.equal(name, 'passed');
    this.state['report'] = sourced('passed', { briefItem: text, instead: text, words: text, quote: text });
  },
);

Given(
  'the report source {string}, whose departure leaves the brief item {string}',
  function (name: string, item: string) {
    assert.equal(name, 'passed');
    this.state['report'] = sourced('passed', { ...NEUTRAL, briefItem: given(item) });
  },
);

When('the host lays out its report', function () {
  const state = scene(this);
  state.lines = reportLines(form(), state.source);
  state.report = renderReport(form(), state.source);
});

/**
 * The commit the build started from: the line a review cites that the build moved (`src/gone.ts`, line 2), which the
 * worktree holds on line 1 with another line in its place.
 */
const BASE = new Map([['src/gone.ts', 'export const kept = true;\nexport const removed = true;\n']]);

/** The commit the step started from, before an earlier pass removed this file. */
const ORIGIN = new Map([['src/older.ts', 'export const older = true;\n']]);

/** The worktree the verdicts of a source cite: the quote on line 1, and the scenario a correctness finding names. */
const worktree = (quote: string) =>
  new Map([
    ['src/a.ts', quote + '\n'],
    ['src/gone.ts', 'export const removed = true;\nexport const kept = false;\n'],
    ['features/a.feature', 'Feature: kinds\n\n  Scenario: both kinds\n    Then the second kind is listed\n'],
  ]);

Then('the host receives each verdict the page shows, against the worktree its lines cite', function () {
  const { source: shown, quote } = scene(this);
  const read = (path: string) => worktree(quote).get(path);
  const base = (path: string) => BASE.get(path);
  const origin = (path: string) => ORIGIN.get(path);
  const context = { levels: findingLevels(), read, base, origin, locate: (path: string) => path };
  const trees = { built: read, base, origin };
  const committed: CommittedLine[] = [];
  for (const [name, kept] of Object.entries(shown.verdicts)) {
    if ('invalid' in kept) continue;
    const refused =
      criteriaRefusal(kept, shown.step.acceptance ?? [], trees) ??
      claimsRefusal(
        kept,
        shown.claims.map(({ id }) => id),
        trees,
      );
    assert.equal(refused, undefined, name);
    committed.push(...committedLines(kept, trees));
    assert.ok(!('refused' in findingsReplays(kept, context, 1)), name);
  }
  // The lines the page says the host found before the build are those the host finds there, and no other.
  assert.deepEqual(shown.committed, committed);
});

Then('the report is the reference render {string}', function (file: string) {
  assert.equal(scene(this).report, readFileSync(join(FIXTURES, file), 'utf8'));
});

/** What GitHub makes of text it reads as Markdown: none may come from a text a session wrote. */
const TRANSFORMED = [
  '<a ',
  '<img',
  'g-emoji',
  'class="emoji"',
  'user-mention',
  'issue-link',
  'math-renderer',
  '<math',
];

Then(
  'the GitHub renders of the report {string} and {string} hold no link, image, emoji, mention, issue reference or formula',
  function (alone: string, context: string) {
    this.state['renders'] = [alone, context];
    for (const render of [alone, context]) {
      const html = readFileSync(join(FIXTURES, render), 'utf8');
      for (const transformed of TRANSFORMED)
        assert.equal(html.includes(transformed), false, render + ': ' + transformed);
    }
  },
);

/** The text of some HTML: its tags removed, its entities read. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot));/gi,
      (_entity, decimal?: string, hex?: string, name?: string) =>
        decimal !== undefined
          ? String.fromCodePoint(Number(decimal))
          : hex !== undefined
            ? String.fromCodePoint(parseInt(hex, 16))
            : { amp: '&', lt: '<', gt: '>', quot: '"' }[name!.toLowerCase()]!,
    );

/** Each run of quoted lines of the page, its indent removed: the text as the block shows it. */
function quotedTexts(lines: readonly PageLine[]): string[] {
  const texts: string[][] = [];
  let open = false;
  for (const { quoted, text } of lines) {
    if (!quoted) {
      open = false;
      continue;
    }
    if (!open) texts.push([]);
    open = true;
    texts.at(-1)!.push(text.replace(/^ {4,6}/, ''));
  }
  // CommonMark leaves out the empty lines at the end of a block.
  return texts.map((block) => block.join('\n').replace(/\n+$/, ''));
}

Then(
  'each block of those renders is one text a session wrote, as written, and each such text is one block',
  function () {
    const quoted = quotedTexts(scene(this).lines!).toSorted();
    for (const render of this.state['renders'] as string[]) {
      const html = readFileSync(join(FIXTURES, render), 'utf8');
      const blocks = [...html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/g)].map(([, inner]) =>
        textOf(inner!).replace(/\n$/, ''),
      );
      assert.deepEqual(blocks.toSorted(), quoted, render);
    }
  },
);

Then(
  'every line of the report a session wrote is empty or four spaces in at least, and each of its blocks follows an empty line of the host',
  function () {
    const lines = scene(this).lines!;
    assert.ok(lines.some(({ quoted }) => quoted));
    lines.forEach(({ quoted, text }, index) => {
      if (!quoted) return;
      assert.match(text, /^$|^ {4}/, text);
      if (!lines[index - 1]!.quoted) assert.deepEqual(lines[index - 1], { quoted: false, text: '' }, text);
    });
  },
);

Then(
  'the lines of the host are those of the report of the source {string}, in the same order',
  function (name: string) {
    const host = (lines: readonly PageLine[]) =>
      lines.filter(({ quoted }) => !quoted).map(({ text }) => text);
    assert.deepEqual(host(scene(this).lines!), host(reportLines(form(), source(name))));
  },
);

Then('the lines its bytes show as quoted are the lines a session wrote, its empty lines apart', function () {
  const lines = scene(this).lines!;
  assert.deepEqual(
    lines.map(({ text }) => quotedLine(text)),
    lines.map(({ quoted, text }) => quoted && text !== ''),
  );
});

Then('the report holds the line {string}', function (line: string) {
  const report = scene(this).report!;
  assert.ok(report.split('\n').includes(line), report);
});

Then('the report does not hold the text {string}', function (text: string) {
  const report = scene(this).report!;
  assert.ok(!report.includes(text), report);
});

Then('the report holds no character a person cannot read as written, but the line feed', function () {
  const unseen = [...scene(this).report!.matchAll(unseenCharacters())].map(([character]) => character);
  assert.deepEqual(
    unseen.filter((character) => character !== '\n'),
    [],
  );
});

Then('the glossary of the report defines {string} and no other word', function (terms: string) {
  const glossary = scene(this).report!.split(`\n## ${form().glossary.title}\n\n`)[1] ?? '';
  const defined = [...glossary.matchAll(/^- \*\*([^*]+)\*\*: /gm)].map(([, term]) => term);
  assert.deepEqual(defined, terms.split(', '));
});

Given('the Plan form of the launcher is refused', function () {
  stored<{ formRefusal?: Error }>(this, 'step').formRefusal = new Error('the form is refused');
});

Given(
  'the report source {string}, whose admitted target asks the delivery for {string}',
  function (name: string, demands: string) {
    const scene = sourced(name);
    this.state['report'] = {
      ...scene,
      source: { ...scene.source, demands: JSON.parse(demands) as DeliveryDemands },
    };
  },
);

Then('the report does not say {string}', function (word: string) {
  const report = scene(this).report!;
  assert.ok(!report.toLowerCase().includes(word), report);
});

Given('the target description of the admission has changed since', function () {
  stored<{ targetChanged?: boolean }>(this, 'step').targetChanged = true;
});

/** A file the step published, in the one folder it published. */
const publishedFile = (world: SandboxWorld, file: string): string =>
  [...playedStep(world).published.values()][0]![file]!;

const formDigest = () => createHash('sha256').update(readPlanFormText()).digest('hex');

Then(
  'the published record binds the Plan form of the launcher among its files, by the SHA-256 of its text',
  function () {
    const record = JSON.parse(publishedFile(this, 'record.json')) as { launcher: Record<string, string> };
    assert.equal(record.launcher[PLAN_FORM_FILE], formDigest());
  },
);

Then(
  'the published report holds the line {string} and the SHA-256 of the Plan form',
  function (start: string) {
    assert.ok(
      publishedFile(this, 'report.md')
        .split('\n')
        .includes(start + '`' + formDigest() + '`.'),
    );
  },
);

Then(
  'the published record keeps {string} by the SHA-256 of the step file {string}',
  function (kept: string, file: string) {
    const record = JSON.parse(publishedFile(this, 'record.json')) as {
      kept: { files: Record<string, string> };
    };
    const text = readFileSync(join(playedStep(this).retained, file), 'utf8');
    assert.equal(record.kept.files[kept], createHash('sha256').update(text).digest('hex'));
  },
);
