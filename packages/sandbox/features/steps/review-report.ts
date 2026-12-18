import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unseenCharacters, type PageLine, type PlanForm } from '@architect-os/contracts';
import type { GivenClaim } from '../../src/build-claims.js';
import { loadPlanForm } from '../../src/intent-source.js';
import { renderReport, reportLines, type KeptVerdict, type ReportSource } from '../../src/review-report.js';
import type { ReviewVerdict } from '../../src/review-verdict.js';
import { parseStepFile } from '../../src/step-file.js';
import { buildRecord, stepRecordSchema, type RecordParts } from '../../src/step-record.js';
import { Given, PKG, ROOT, Then, When, stored, type SandboxWorld } from './helpers.js';

// The report of a step (review-report.feature): pure, over a source the scenario builds, then over the step tool.

const FIXTURES = join(PKG, 'fixtures', 'report');
/** The hostile corpus of the Plan's pages (journal, §282): one source for every page the host lays out. */
const CORPORA = join(ROOT, 'tools', 'plan', 'features', 'fixtures', 'readable');

interface Scene {
  source: ReportSource;
  lines?: PageLine[];
  report?: string;
}
const scene = (world: SandboxWorld): Scene => stored<Scene>(world, 'report');

/** Characters a scenario names: `{rlo}` the right-to-left override, `{zw}` the zero-width space, `{ls}` U+2028. */
const given = (text: string): string =>
  text.replaceAll('{rlo}', '‮').replaceAll('{zw}', '​').replaceAll('{ls}', ' ');

const digit = (d: string) => d.repeat(64);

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

const session = (
  role: 'build' | 'review',
  model: string,
  effort: 'low' | 'medium' | 'high',
  durationSeconds: number,
  name?: string,
  completed = true,
): RecordParts['sessions'][number] => ({
  role,
  ...(name === undefined ? {} : { name }),
  config: { model, effort },
  completed,
  exitCode: completed ? 0 : 1,
  stopped: false,
  durationSeconds,
  costUsd: 0.25,
  costByModel: { [model]: 0.25 },
});

const inputs = {
  'brief.md': 'Build the thing.\n',
  'step.json': '{}\n',
  'spec.md': '# Spec\n',
  'plan.md': '# Plan\n',
};

/** The sessions of a reviewed step: the build, then each review. */
const SESSIONS = (): RecordParts['sessions'] => [
  session('build', 'claude-sonnet-5-5', 'medium', 600),
  session('review', 'claude-opus-5-5', 'high', 120, 'correctness'),
  session('review', 'claude-opus-5-5', 'high', 90, 'secure'),
];

/** A step that passed: a build, a check, two reviews that met both criteria and verified the one departure. */
function passed(texts: Texts): ReportSource {
  const step = parseStepFile({
    build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 },
    scouts: [],
    checks: [{ name: 'types', command: ['npm', 'run', 'typecheck'], limitSeconds: 600 }],
    reviews: [
      { name: 'correctness', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 },
      { name: 'secure', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900, dimension: 'security' },
    ],
    tickets: [
      { id: 'TICKET-001', story_points: 3, depends_on: [], acceptance_ids: ['AC-1'] },
      { id: 'TICKET-002', story_points: 2, depends_on: ['TICKET-001'], acceptance_ids: ['AC-2'] },
    ],
    acceptance: ['AC-1', 'AC-2'],
  });
  const claims: GivenClaim[] = [
    {
      id: 'CL-1',
      brief_item: texts.briefItem,
      instead: texts.instead,
      evidence: [{ file: 'src/a.ts', line: 1 }, { command: 'npx cucumber-js features/a.feature' }],
    },
  ];
  const verdict = (findings: ReviewVerdict['findings'], notChecked: string[]): ReviewVerdict => ({
    verdict: 'accept',
    findings,
    not_checked: notChecked,
    criteria: ['AC-1', 'AC-2'].map((id) => ({
      id,
      status: 'met' as const,
      evidence: [{ file: 'src/a.ts', line: 1, quote: texts.quote }],
      reason: texts.words,
    })),
    claims: [
      {
        id: 'CL-1',
        status: 'verified',
        evidence: [{ file: 'src/a.ts', line: 1, quote: texts.quote }],
        reason: texts.words,
      },
    ],
  });
  const verdicts: Record<string, KeptVerdict> = {
    correctness: verdict([], [texts.words]),
    secure: verdict(
      [{ level: 'proposal', file: 'src/a.ts', line: 1, quote: texts.quote, reason: texts.words }],
      [],
    ),
  };
  return {
    step,
    claims,
    verdicts,
    record: record({
      tickets: step.tickets,
      claims: { valid: true, given: [{ id: 'CL-1', sha256: digit('c') }] },
      sessions: SESSIONS(),
      checks: [{ name: 'types', passed: true, stopped: false, durationSeconds: 42 }],
      reviews: [
        {
          name: 'correctness',
          verdict: 'accept',
          findings: 0,
          criteria: [
            { id: 'AC-1', status: 'met' },
            { id: 'AC-2', status: 'met' },
          ],
          claims: [{ id: 'CL-1', status: 'verified' }],
        },
        {
          name: 'secure',
          dimension: 'security',
          verdict: 'accept',
          findings: 1,
          levels: { correctness: 0, rule: 0, contradiction: 0, proposal: 1 },
          scenarios: 0,
          criteria: [
            { id: 'AC-1', status: 'met' },
            { id: 'AC-2', status: 'met' },
          ],
          claims: [{ id: 'CL-1', status: 'verified' }],
        },
      ],
      outcome: 'passed',
    }),
  };
}

/** A step refused: a review that requested changes with a finding that blocks, and a verdict the host refused. */
function refused(): ReportSource {
  const base = passed(NEUTRAL);
  const failing: ReviewVerdict = {
    verdict: 'request_changes',
    findings: [
      {
        level: 'correctness',
        file: 'src/a.ts',
        line: 1,
        quote: NEUTRAL.quote,
        reason: 'The second kind is never read.',
        scenario: { file: 'features/a.feature', line: 3, step: 'Then the second kind is listed' },
      },
    ],
    not_checked: [],
    criteria: [
      {
        id: 'AC-1',
        status: 'met',
        evidence: [{ file: 'src/a.ts', line: 1, quote: NEUTRAL.quote }],
        reason: 'Listed.',
      },
      { id: 'AC-2', status: 'unmet', evidence: [], reason: 'The second kind is never read.' },
    ],
    claims: [{ id: 'CL-1', status: 'refuted', evidence: [], reason: 'One file still holds both kinds.' }],
  };
  return {
    ...base,
    verdicts: { correctness: failing, secure: { invalid: 'claims.0.id: the verdict names CL-2, not CL-1' } },
    record: record({
      tickets: base.step.tickets,
      claims: { valid: true, given: [{ id: 'CL-1', sha256: digit('c') }] },
      sessions: SESSIONS(),
      checks: base.record.checks,
      reviews: [
        {
          name: 'correctness',
          verdict: 'request_changes',
          findings: 1,
          criteria: [
            { id: 'AC-1', status: 'met' },
            { id: 'AC-2', status: 'unmet' },
          ],
          claims: [{ id: 'CL-1', status: 'refuted' }],
        },
        { name: 'secure', dimension: 'security', verdict: 'invalid', findings: 0 },
      ],
      outcome: 'refused',
    }),
  };
}

/** A step whose plan sets no review, no check and no criterion: a build, and nothing else. */
function bare(): ReportSource {
  return {
    step: parseStepFile({
      build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 },
      scouts: [],
    }),
    claims: [],
    verdicts: {},
    record: record({
      sessions: [session('build', 'claude-sonnet-5-5', 'medium', 300)],
      checks: [],
      reviews: [],
      outcome: 'passed',
      inputs: { 'brief.md': inputs['brief.md'], 'step.json': inputs['step.json'] },
    }),
  };
}

/** A record the schema accepts, from the parts a source gives; the same tree, admission, launcher and kept files. */
function record(
  parts: Pick<RecordParts, 'sessions' | 'checks' | 'reviews' | 'outcome'> &
    Partial<Pick<RecordParts, 'tickets' | 'claims' | 'inputs'>>,
) {
  return stepRecordSchema().parse(
    buildRecord({
      step: 'demo',
      admission_sha256: digit('4'),
      startedAt: new Date('2026-12-18T09:30:00.000Z'),
      tree: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
      inputs,
      launcher: { 'code.json': '{}' },
      kept: {
        run: 'r0fixture',
        files: Object.fromEntries([
          ...parts.checks.map(({ name }) => [`check.${name}.json`, `{"check":"${name}"}`]),
          ...parts.reviews.map(({ name }) => [`review.${name}.verdict.json`, `{"review":"${name}"}`]),
        ]),
      },
      ...parts,
    }),
  );
}

const SOURCES: Readonly<Record<string, () => ReportSource>> = {
  passed: () => passed(NEUTRAL),
  refused,
  bare,
};

const form = (): PlanForm => loadPlanForm();

Given('the report source {string}', function (name: string) {
  this.state['report'] = { source: SOURCES[name]!() } satisfies Scene;
});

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
    this.state['report'] = {
      source: passed({
        // A departure is one line of its contract: the corpus joined on one, then its line, as the build may write.
        briefItem: lines.join(' ').slice(0, 500),
        instead: lines.join(' '),
        words: lines.join('\n'),
        quote: lines.find((line) => line.includes('</pre>'))!,
      }),
    } satisfies Scene;
  },
);

Given(
  'the report source {string}, every text its sessions wrote reading {string}',
  function (name: string, text: string) {
    assert.equal(name, 'passed');
    this.state['report'] = {
      source: passed({ briefItem: text, instead: text, words: text, quote: text }),
    } satisfies Scene;
  },
);

Given(
  'the report source {string}, whose departure leaves the brief item {string}',
  function (name: string, item: string) {
    assert.equal(name, 'passed');
    this.state['report'] = { source: passed({ ...NEUTRAL, briefItem: given(item) }) } satisfies Scene;
  },
);

When('the host lays out its report', function () {
  const state = scene(this);
  state.lines = reportLines(form(), state.source);
  state.report = renderReport(form(), state.source);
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
    assert.deepEqual(host(scene(this).lines!), host(reportLines(form(), SOURCES[name]!())));
  },
);

Then('the report holds the line {string}', function (line: string) {
  const report = scene(this).report!;
  assert.ok(report.split('\n').includes(line), report);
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
