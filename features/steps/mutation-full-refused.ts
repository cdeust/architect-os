import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { repository } from '../../tools/test-gate/features/steps/repository.js';
import { FULL_THROUGHPUT } from '../../tools/test-gate/src/infrastructure/hosted-lots.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import { WORKFLOW, play, type Job, type Pass, type Step } from './mutation-full-play.js';

// The scenarios of a full pass refused by its estimate, played from the lines of .github/workflows/mutation-full.yml
// (mutation-full-play.ts, docs/design/journal/272.md): what its plan, its lanes, its judge and Maintain did, and the
// committed copies of the file that each break one link of the refused path.

const WEEK_S = 7 * 24 * 60 * 60;

Given('the gate repository holds the committed throughput of the full pass', function () {
  repository(this).write(FULL_THROUGHPUT, readFileSync(join(ROOT, FULL_THROUGHPUT), 'utf8'));
});

When(
  'the scheduled full pass of main is played from the lines of mutation-full.yml, then again a week later',
  async function () {
    this.state['refused passes'] = [await play(this, 0), await play(this, WEEK_S)];
  },
);

Given(
  'the gate repository file {string} holds {int} functions of one sum each',
  function (file: string, count: number) {
    // Two mutants a function, its body and its sum: enough of them and the lane of the file alone ends past the hour.
    const text = Array.from({ length: count }, (_, at) => `export const sum${at} = (a, b) => a + b;\n`).join(
      '',
    );
    repository(this).write(file, text);
  },
);

const job = (pass: Pass, name: string) => {
  const played = pass.jobs[name];
  assert.ok(played !== undefined && played !== 'skipped', name + ' did not run');
  return played;
};

// The reason is what the planner says of this fixture on the committed throughput; the arithmetic of an estimate is
// pinned term by term in tools/test-gate/features/full-pass.feature, and the record of the refusal is compared with
// the claim below.
Then(
  'each time its plan announces no lane, no lane starts, and its judge is red on the one step that names {string}',
  function (REASON: string) {
    judgedRed(stored<Pass[]>(this, 'refused passes'), REASON);
  },
);

function judgedRed(passes: readonly Pass[], REASON: string): void {
  for (const pass of passes) {
    const plan = job(pass, 'mutation-full-plan');
    assert.equal(plan.result, 'success', 'the plan job is red');
    assert.deepEqual(
      plan.outputs['plan'],
      { lanes: '[]', refused: 'yes' },
      'the plan does not announce its refusal',
    );
    assert.deepEqual(
      plan.lines,
      [`${REASON} -> reports/mutation-full-refusal.json\n`],
      'the plan does not state it',
    );
    assert.equal(pass.jobs['mutation-full-lane'], 'skipped', 'lanes start behind a refused plan');
    const judge = job(pass, 'mutation-full');
    assert.equal(judge.result, 'failure', 'the judge of a refused pass is green');
    assert.deepEqual(
      Object.entries(judge.outcomes).filter(([, outcome]) => outcome !== 'success'),
      [
        ['refused', 'failure'],
        ['Fetch reports from the effective producer jobs', 'skipped'],
        ['replay', 'skipped'],
        ['compare', 'skipped'],
      ],
      'the judge is not red on the one step that names the refusal',
    );
    assert.deepEqual(
      judge.lines,
      [`${REASON} -> reports/mutation-full-refusal.json\n`, `porte de test hébergée : ${REASON}\n`],
      'the judge does not name the refusal',
    );
    assert.equal(job(pass, 'maintain').result, 'success', 'Maintain is red');
  }
}

Then(
  'Maintain holds the one intent of the refusal the first time, {string}, and records it as held already the second',
  function (said: string) {
    heldOnce(stored<Pass[]>(this, 'refused passes'), said);
  },
);

function heldOnce(passes: readonly Pass[], said: string): void {
  const [first, later] = passes as [Pass, Pass];
  assert.equal(first.claim['kind'], 'refused-by-estimate', 'the judge exports no claim of the refusal');
  assert.equal(first.claim['standing'], true, 'the refusal is not standing the first time');
  const bounds = first.claim['lowerBounds'] as string[];
  assert.equal(
    said,
    `Refused by its estimate: ${String(first.claim['lanes'])} lanes, ` +
      `${Math.ceil((first.claim['estimateMs'] as number) / 60_000)} minutes estimated, against a target under 60 minutes` +
      (bounds.length === 0 ? '.' : `, on the lower bounds ${bounds.join(', ')}.`),
  );
  assert.equal(bounds.length === 0, (first.claim['estimateMs'] as number) >= 3_600_000);
  assert.deepEqual(
    Object.keys(first.intents),
    ['mutation-full-refused.intent.md'],
    'Maintain holds no intent',
  );
  assert.deepEqual(job(first, 'maintain').outputs['hold'], { held: 'yes' });
  assert.equal(job(first, 'maintain').outcomes['exports'], 'success');
  const text = first.intents['mutation-full-refused.intent.md'] as string;
  assert.ok(text.startsWith('# Intent: Bring the full mutation pass under the hour\n'), text);
  assert.ok(text.includes(said), text);
  assert.equal(
    first.watch.at(-1),
    "queue mutation-full-refused held for the operator's triage: mutation-full-refused.intent.md\n",
  );

  assert.equal(later.claim['standing'], false);
  assert.deepEqual(later.intents, {});
  assert.deepEqual(job(later, 'maintain').outputs['hold'], {});
  assert.equal(job(later, 'maintain').outcomes['exports'], 'skipped');
  assert.equal(
    later.watch.at(-1),
    'finding mutation-full-refused held already, unchanged since the run that held it; no intent\n',
  );
}

// The five copies of the refused path that each break one link of it, committed so that CI plays them (journal 272):
// each is played as the file is, and the play or one of its checks refuses it, by the first line of what it says.
type Doc = { jobs: Record<string, Job & { outputs: Record<string, string>; steps: Step[] }> };
const step = (doc: Doc, job: string, id: string) => {
  const found = doc.jobs[job]!.steps.find((candidate) => candidate.id === id);
  assert.ok(found !== undefined, `${job} has no step ${id}`);
  return found as Step & { env: Record<string, string>; run: string };
};
const REFUSED_BREAKS: Record<string, (doc: Doc) => void> = {
  'an export without the output of refused': (doc) =>
    (step(doc, 'mutation-full', 'exports').env['AOS_FULL_COMPARISON'] =
      '${{ steps.compare.outputs.mutation_observation_sha256 }}'),
  'a plan that hides its refusal': (doc) => delete doc.jobs['mutation-full-plan']!.outputs['refused'],
  'a judge without the step that names the refusal': (doc) => {
    doc.jobs['mutation-full']!.steps = doc.jobs['mutation-full']!.steps.filter(({ id }) => id !== 'refused');
  },
  'an admission that takes skipped lanes': (doc) =>
    (step(doc, 'mutation-full', 'admission').run =
      'test "$PLAN_RESULT" = success && { test "$LANES_RESULT" = success || test "$LANES_RESULT" = skipped; }'),
  'a Maintain without the result of refused': (doc) => {
    const maintain = doc.jobs['maintain']!.steps.find((candidate) => candidate.env?.['AOS_MUTATION_REFUSED']);
    assert.ok(maintain !== undefined, 'Maintain reads no result of refused');
    delete (maintain.env as Record<string, string>)['AOS_MUTATION_REFUSED'];
  },
};

When(
  'the scheduled full pass of main is played twice from a copy of mutation-full.yml with {}',
  async function (fault: string) {
    const edit = REFUSED_BREAKS[fault];
    assert.ok(edit !== undefined, 'no such fault: ' + fault);
    const original = readFileSync(join(ROOT, WORKFLOW), 'utf8');
    const doc = parse(original) as Doc;
    edit(doc);
    const broken = stringify(doc);
    assert.notEqual(broken, stringify(parse(original)));
    try {
      const passes = [await play(this, 0, broken), await play(this, WEEK_S, broken)];
      judgedRed(passes, 'passage complet refusé : 12 lot(s), 86 min estimées, au moins 60');
      heldOnce(
        passes,
        'Refused by its estimate: 12 lanes, 86 minutes estimated, against a target under 60 minutes.',
      );
      admissionRefusesSkippedLanes(broken);
      this.state['refusal of the copy'] = null;
    } catch (error) {
      this.state['refusal of the copy'] =
        error instanceof Error ? error.message.split('\n')[0] : String(error);
    }
  },
);

Then('the copy is refused, saying {string}', function (refusal: string) {
  assert.equal(this.state['refusal of the copy'], refusal);
});

Then(
  'the line of the judge that requires its producers refuses lanes skipped behind a plan that did not refuse the pass',
  function () {
    admissionRefusesSkippedLanes(readFileSync(join(ROOT, WORKFLOW), 'utf8'));
  },
);

function admissionRefusesSkippedLanes(text: string): void {
  const jobs = (parse(text) as { jobs: Record<string, Job> }).jobs;
  const line = jobs['mutation-full']?.steps?.find(({ id }) => id === 'admission')?.run as string;
  const ends = (PLAN_RESULT: string, LANES_RESULT: string, PLAN_REFUSED: string) =>
    spawnSync('sh', ['-c', line], {
      env: { PATH: process.env['PATH'], PLAN_RESULT, LANES_RESULT, PLAN_REFUSED },
    }).status;
  assert.equal(ends('success', 'skipped', 'yes'), 0);
  assert.equal(ends('success', 'success', 'no'), 0);
  for (const [plan, lanes, refused] of [
    ['success', 'skipped', 'no'],
    ['success', 'skipped', ''],
    ['failure', 'skipped', 'yes'],
    ['success', 'failure', 'yes'],
    ['success', 'cancelled', 'yes'],
  ] as const)
    assert.notEqual(ends(plan, lanes, refused), 0, 'the admission takes ' + [plan, lanes, refused].join(' '));
}
