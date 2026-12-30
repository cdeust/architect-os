import assert from 'node:assert/strict';
import { ZodError } from 'zod';
import { parseStepFile, type StepFile } from '../../src/step-file.js';
import { Then, When, stored } from './helpers.js';
import {
  example,
  reviewNamed,
  scoutNamed,
  checkNamed,
  withCheck,
  freshPolicy,
  withFresh,
  EDGES,
  DEFECTS,
} from './step-file-example.js';

When('I parse the step file example', function () {
  this.state['step'] = parseStepFile(example());
});

When('I parse the step file example with {int} scouts', function (count: number) {
  const raw = example();
  raw['scouts'] = Array.from({ length: count }, (_, i) => scoutNamed(`scout-${i}`));
  this.state['step'] = parseStepFile(raw);
});

When('I parse the step file example without scouts', function () {
  this.state['step'] = parseStepFile(example());
});

When('I parse the step file example with the scout name {string}', function (name: string) {
  const raw = example();
  raw['scouts'] = [scoutNamed(name)];
  this.state['step'] = parseStepFile(raw);
});

When('I parse the step file example with the scout name {string} refused', function (name: string) {
  const raw = example();
  raw['scouts'] = [scoutNamed(name)];
  this.state['broken'] = raw;
});

When('I parse the step file example with a scout and a review both named {string}', function (name: string) {
  const raw = example();
  raw['scouts'] = [scoutNamed(name)];
  raw['reviews'] = [reviewNamed(name)];
  this.state['step'] = parseStepFile(raw);
});

Then('the step has {int} scout sessions', function (count: number) {
  assert.equal(stored<StepFile>(this, 'step').scouts.length, count);
});

Then(
  'the step scout {int} is {string}, {string}, {string}, {int} seconds',
  function (n: number, name: string, model: string, effort: string, limitSeconds: number) {
    assert.deepEqual(stored<StepFile>(this, 'step').scouts[n - 1], { name, model, effort, limitSeconds });
  },
);

When(
  'I make a broken copy of the step file example with two scouts both named {string}',
  function (name: string) {
    const broken = example();
    broken['scouts'] = [scoutNamed('first'), scoutNamed(name), scoutNamed(name)];
    this.state['broken'] = broken;
  },
);

When(
  'I make a broken copy of the step file example with the scouts named {string}',
  function (names: string) {
    const broken = example();
    broken['scouts'] = names.split(', ').map(scoutNamed);
    this.state['broken'] = broken;
  },
);

When('I parse the step file example without reviews', function () {
  const raw = example();
  delete raw['reviews'];
  this.state['step'] = parseStepFile(raw);
});

When('I parse the step file example with the build limit {int}', function (limit: number) {
  const raw = example();
  raw['build']['limitSeconds'] = limit;
  this.state['step'] = parseStepFile(raw);
});

When('I parse the step file example with the build effort {string}', function (effort: string) {
  const raw = example();
  raw['build']['effort'] = effort;
  this.state['step'] = parseStepFile(raw);
});

Then('the step build limit is {int} seconds', function (limit: number) {
  assert.equal(stored<StepFile>(this, 'step').build.limitSeconds, limit);
});

Then('the step build effort is {string}', function (effort: string) {
  assert.equal(stored<StepFile>(this, 'step').build.effort, effort);
});

Then(
  'the step build session is {string}, {string}, {int} seconds',
  function (model: string, effort: string, limitSeconds: number) {
    assert.deepEqual(stored<StepFile>(this, 'step').build, { model, effort, limitSeconds });
  },
);

Then(
  'the step review {int} is {string}, {string}, {string}, {int} seconds',
  function (n: number, name: string, model: string, effort: string, limitSeconds: number) {
    assert.deepEqual(stored<StepFile>(this, 'step').reviews[n - 1], { name, model, effort, limitSeconds });
  },
);

Then('the step has {int} review sessions', function (count: number) {
  assert.equal(stored<StepFile>(this, 'step').reviews.length, count);
});

When('I parse the step file example with {int} reviews', function (count: number) {
  const raw = example();
  raw['reviews'] = Array.from({ length: count }, (_, i) => reviewNamed(`review-${i}`));
  this.state['step'] = parseStepFile(raw);
});

When('I parse the step file example with the review name {string}', function (name: string) {
  const raw = example();
  raw['reviews'][0]['name'] = name;
  this.state['step'] = parseStepFile(raw);
});

When('I parse the step file example with the review name {string} refused', function (name: string) {
  const raw = example();
  raw['reviews'][0]['name'] = name;
  this.state['broken'] = raw;
});

Then('parsing the step file fails', function () {
  assert.throws(() => parseStepFile(stored(this, 'broken')));
});

When('I parse the step file example with the parallel {int}', function (parallel: number) {
  const raw = example();
  raw['parallel'] = parallel;
  this.state['step'] = parseStepFile(raw);
});

Then('the step parallel is {int}', function (parallel: number) {
  assert.equal(stored<StepFile>(this, 'step').parallel, parallel);
});

When(
  'I make a broken copy of the step file example with two reviews both named {string}',
  function (name: string) {
    const broken = example();
    broken['reviews'] = [reviewNamed('first'), reviewNamed(name), reviewNamed(name)];
    this.state['broken'] = broken;
  },
);

When(
  'I make a broken copy of the step file example with the reviews named {string}',
  function (names: string) {
    const broken = example();
    broken['reviews'] = names.split(', ').map(reviewNamed);
    this.state['broken'] = broken;
  },
);

Then('parsing the broken step file fails with {string}', function (message: string) {
  assert.throws(
    () => parseStepFile(stored(this, 'broken')),
    (error: unknown) => {
      assert.ok(error instanceof ZodError);
      assert.deepEqual(
        error.issues.map((issue) =>
          issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
        ),
        [message],
      );
      return true;
    },
  );
});

When('I break a copy of the step file example with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = example();
  breakIt(broken);
  this.state['broken'] = broken;
});

Then('parsing the broken step file fails', function () {
  assert.throws(() => parseStepFile(stored(this, 'broken')));
});

When('I parse the step file example with a check', function () {
  const raw = example();
  withCheck(raw);
  this.state['step'] = parseStepFile(raw);
});

When('I parse a copy of the step file example holding {}', function (edge: string) {
  const change = EDGES[edge];
  assert.ok(change, `no edge named "${edge}"`);
  const raw = example();
  change(raw);
  this.state['raw'] = raw;
  this.state['step'] = parseStepFile(raw);
});

Then('the step has {int} checks', function (count: number) {
  assert.equal(stored<StepFile>(this, 'step').checks.length, count);
});

Then(
  'the step check {int} is {string}, {string}, {int} seconds',
  function (n: number, name: string, command: string, limitSeconds: number) {
    assert.deepEqual(stored<StepFile>(this, 'step').checks[n - 1], {
      name,
      command: command.split(' '),
      limitSeconds,
    });
  },
);

When(
  'I parse the step file example with a check, a scout and a review all named {string}',
  function (name: string) {
    const raw = example();
    raw['checks'] = [checkNamed(name)];
    raw['scouts'] = [scoutNamed(name)];
    raw['reviews'] = [reviewNamed(name)];
    this.state['step'] = parseStepFile(raw);
  },
);

When(
  'I make a broken copy of the step file example with two checks both named {string}',
  function (name: string) {
    const broken = example();
    broken['checks'] = [checkNamed('first'), checkNamed(name), checkNamed(name)];
    this.state['broken'] = broken;
  },
);

When(
  'I make a broken copy of the step file example with the checks named {string}',
  function (names: string) {
    const broken = example();
    broken['checks'] = names.split(', ').map(checkNamed);
    this.state['broken'] = broken;
  },
);

Then('the Step file binds the provider, model and effort of a subscription build', function () {
  const review = {
    provider: 'anthropic',
    dimension: 'correctness',
    name: 'reader',
    model: 'claude-opus-5-5',
    effort: 'high',
    limitSeconds: 30,
  };
  for (const model of ['gpt-6.3-astra', 'gpt-6.2-sol'])
    for (const effort of ['low', 'medium', 'high', 'xhigh']) {
      const build = { provider: 'openai', model, effort, limitSeconds: 60 },
        raw = { build, reviews: [review] };
      assert.deepEqual(parseStepFile(raw).build, build);
      assert.deepEqual(parseStepFile(raw).reviews, [review]);
      const reader = { ...review, provider: 'openai', model, effort };
      assert.deepEqual(parseStepFile({ ...raw, reviews: [reader] }).reviews, [reader]);
      for (const other of [
        { ...build, provider: 'unknown' },
        { ...build, model: 'other' },
        // Admitted until 2026-12-30: a retired name is an unknown one, and never the name of its successor.
        { ...build, model: 'gpt-6.2-astra' },
        { ...build, effort: 'max' },
      ])
        assert.throws(() => parseStepFile({ ...raw, build: other }));
      for (const bad of [
        { ...review, provider: 'openai' },
        { ...review, dimension: 'unknown' },
      ])
        assert.throws(() => parseStepFile({ ...raw, reviews: [bad] }));
      assert.throws(() => parseStepFile({ ...raw, scouts: [review] }));
    }
});

const twoTickets = () => [
  { id: 'TICKET-002', story_points: 8, depends_on: ['TICKET-001'], acceptance_ids: ['AC-002'] },
  { id: 'TICKET-001', story_points: 3, depends_on: [], acceptance_ids: ['AC-001'] },
];

When('I parse the step file example with two tickets', function () {
  this.state['step'] = parseStepFile({ ...example(), tickets: twoTickets() });
});

Then('the step tickets are {string} in that order', function (ids: string) {
  const step = stored<StepFile>(this, 'step');
  assert.deepEqual(step.tickets, twoTickets());
  assert.deepEqual(
    step.tickets?.map(({ id }) => id),
    ids.split(', '),
  );
});

When('I make a broken copy of the step file example whose tickets depend on each other', function () {
  const [second, first] = twoTickets();
  this.state['broken'] = { ...example(), tickets: [second, { ...first!, depends_on: ['TICKET-002'] }] };
});

// R2 (docs/design/exigences-spec.md): the acceptance identifiers Plan approved for the Step.
When('I make a copy of the step file example with the acceptance {}', function (json: string) {
  const raw = example();
  raw['acceptance'] = JSON.parse(json);
  this.state['broken'] = raw;
});

Then('the step file copy keeps the acceptance {}', function (json: string) {
  assert.deepEqual(parseStepFile(stored(this, 'broken')).acceptance, JSON.parse(json));
});

Then('the step replay is the one of the copy', function () {
  assert.deepEqual(stored<StepFile>(this, 'step').replay, stored<Record<string, any>>(this, 'raw')['replay']);
});

Then('the step reviews have the dimensions {string}', function (dimensions: string) {
  assert.deepEqual(
    stored<StepFile>(this, 'step').reviews.map(({ dimension }) => dimension ?? 'none'),
    dimensions.split(' '),
  );
});

const eightTags = () => Array.from({ length: 8 }, (_, i) => `${'t'.repeat(31)}${i}`);
const reflection = { model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 };

When('I parse the step file example with eight tags and a reflection', function () {
  this.state['step'] = parseStepFile({ ...example(), tags: eightTags(), reflection });
});

Then('the step file keeps its eight tags and its reflection', function () {
  const step = stored<StepFile>(this, 'step');
  assert.deepEqual(step.tags, eightTags());
  assert.deepEqual(step.reflection, reflection);
});

When('I parse the step file example with fresh inputs', function () {
  const raw = example();
  withFresh(raw);
  this.state['step'] = parseStepFile(raw);
});

Then('the step fresh inputs are the policy of the example', function () {
  assert.deepEqual(stored<StepFile>(this, 'step').freshInputs, freshPolicy());
});

Then('the step has no fresh inputs', function () {
  assert.equal(stored<StepFile>(this, 'step').freshInputs, undefined);
});
