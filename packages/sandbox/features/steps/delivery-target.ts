import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseDeliveryTarget,
  parseLauncherTargetForAdmission,
  parseTargetDemands,
  requiredStepChecks,
} from '../../src/delivery-target.js';
import { parseLauncherDeliveryTarget } from '../../src/launcher-delivery-target.js';
import { readPlanningTarget } from '../../src/planning-target.js';
import { Given, Then, When, type SandboxWorld } from './helpers.js';
import { scenarioLauncher } from '../launcher-fixture.js';

type Parsed = ReturnType<typeof parseLauncherDeliveryTarget>;

interface Scene {
  raw: Record<string, unknown>;
  parsed?: Parsed;
  admitted?: ReturnType<typeof parseLauncherTargetForAdmission>;
  /** Parsed as a description read on the host. */
  host?: boolean;
}

const scene = (world: SandboxWorld): Scene => world.state['deliveryTarget'] as Scene;
const parsed = (world: SandboxWorld): Parsed => scene(world).parsed as Parsed;

/** A target that requires a gate and a workflow, written out so that a scenario does not move with a committed file. */
const base = (): Record<string, unknown> => ({
  description: 'A delivery target.',
  repository: 'cdeust/architect-os',
  remote: 'origin',
  destination: 'main',
  workPrefix: 'deliver/',
  pullRequestTitle: 'Deliver the step ${name}',
  trialPrefix: 'sentinel/gate-1a-',
  requires: {
    step: { outcome: 'passed', checks: 'none' },
    gate: { command: ['npm', 'run', 'gate'] },
    ci: { workflow: 'gate', jobs: ['gate-linux', 'gate-macos'] },
    identity: 'operator',
  },
  appendOnly: ['docs/design/journal.md'],
  skills: 'none',
  operators: [3167767],
});

/** The object that holds the last key of a dotted path, and that key. */
function holder(raw: Record<string, unknown>, path: string): [Record<string, unknown>, string] {
  const keys = path.split('.');
  let at = raw;
  for (const key of keys.slice(0, -1)) at = at[key] as Record<string, unknown>;
  return [at, keys.at(-1) as string];
}

function set(world: SandboxWorld, path: string, value: unknown): void {
  const [at, key] = holder(scene(world).raw, path);
  at[key] = value;
}

Given('a delivery target of the base form', function () {
  this.state['deliveryTarget'] = { raw: base() } satisfies Scene;
});

Given('a delivery target that is the JSON value {string}', function (value: string) {
  // Not an object, or one without the keys of a description: what the schema is given is what the file held.
  this.state['deliveryTarget'] = { raw: JSON.parse(value) as Record<string, unknown> } satisfies Scene;
});

Given(
  'the Linux and macOS families of the delivery target use {string} and {string} in {string} order with a shared preflight',
  function (linux: string, macos: string, order: string) {
    const group = (prefix: string, suffix: string) => ({
      admissionStep: 'Check',
      producers: ['preflight'],
      plannedProducers: [{ prefix, suffixes: [suffix] }],
    });
    const linuxGroup = group(linux, ':m');
    const macGroup = group(macos, ':r');
    assert.ok(['Linux first', 'macOS first'].includes(order));
    set(
      this,
      'requires.ci.dependencies',
      order === 'Linux first'
        ? { 'gate-linux': linuxGroup, 'gate-macos': macGroup }
        : { 'gate-macos': macGroup, 'gate-linux': linuxGroup },
    );
  },
);

Given('the delivery target field {string} is set to {string}', function (field: string, value: string) {
  set(this, field, JSON.parse(value));
});

Given(
  'the delivery target field {string} is set to a string of {int} characters',
  function (field: string, length: number) {
    set(this, field, 'x'.repeat(length));
  },
);

Given(
  'the delivery target field {string} is set to a list of one string of {int} characters',
  function (field: string, length: number) {
    set(this, field, ['x'.repeat(length)]);
  },
);

Given('the delivery target field {string} is removed', function (field: string) {
  const [at, key] = holder(scene(this).raw, field);
  delete at[key];
});

// Parsed as the description the commit of the launcher records, unless the scenario says it was read on the host.
When('the delivery target is parsed', function () {
  scene(this).parsed = parseLauncherDeliveryTarget(scene(this).raw);
});

When('the delivery target is parsed as a description read on the host', function () {
  scene(this).host = true;
  scene(this).parsed = parseDeliveryTarget(scene(this).raw);
});

Then('the parsed delivery target dependencies equal every entry of the input', function () {
  const result = parsed(this);
  assert.ok(result.ok);
  const { ci } = result.target.requires;
  assert.ok(ci !== 'none');
  const [at, key] = holder(scene(this).raw, 'requires.ci.dependencies');
  assert.deepEqual(ci.dependencies, at[key]);
});

Then('the parsed delivery target requires {string}', function (expected: string) {
  const result = parsed(this);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.equal(JSON.stringify(result.target.requires), expected);
});

Then('the parsed delivery target requires the checks {string}', function (expected: string) {
  const result = parsed(this);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.deepEqual(result.target.requires.step.checks, JSON.parse(expected));
});

// The declarations the planning request copies into the policy: what the description writes, nothing else.
Then('the checks the delivery target requires are read as written', function () {
  const [at, key] = holder(scene(this).raw, 'requires.step.checks');
  assert.deepStrictEqual(requiredStepChecks(scene(this).raw), at[key]);
});

Then('the parsed delivery target requires the identity {string}', function (expected: string) {
  const result = parsed(this);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.deepEqual(result.target.requires.identity, JSON.parse(expected));
});

Then(
  'the parsed delivery target is the one of the same copy whose skills are written {string}',
  function (this: SandboxWorld, written: string) {
    const result = parsed(this);
    assert.ok(result.ok, result.ok ? '' : result.reason);
    const reading = scene(this).host ? parseDeliveryTarget : parseLauncherDeliveryTarget;
    // The same copy, the key written.
    const raw = { ...structuredClone(scene(this).raw), skills: JSON.parse(written) as unknown };
    const twin = reading(raw);
    assert.ok(twin.ok, twin.ok ? '' : twin.reason);
    assert.deepStrictEqual(result.target, twin.target);
    assert.equal(result.target.skills, 'none');
  },
);

Then(
  'the parsed delivery target is the one of the same copy whose operators are written {string}',
  function (this: SandboxWorld, written: string) {
    const result = parsed(this);
    assert.ok(result.ok, result.ok ? '' : result.reason);
    const reading = scene(this).host ? parseDeliveryTarget : parseLauncherDeliveryTarget;
    const raw = { ...structuredClone(scene(this).raw), operators: JSON.parse(written) as unknown };
    const twin = reading(raw);
    assert.ok(twin.ok, twin.ok ? '' : twin.reason);
    assert.deepStrictEqual(result.target, twin.target);
    assert.equal(result.target.operators, 'none');
  },
);

Then(
  'the parsed delivery target is the one of the same copy whose identity is written {string} and skills {string}',
  function (this: SandboxWorld, identity: string, skills: string) {
    const result = parsed(this);
    assert.ok(result.ok, result.ok ? '' : result.reason);
    const reading = scene(this).host ? parseDeliveryTarget : parseLauncherDeliveryTarget;
    // The same copy, both keys written.
    const raw = structuredClone(scene(this).raw) as { requires: Record<string, unknown>; skills?: unknown };
    raw.requires.identity = JSON.parse(identity) as unknown;
    raw.skills = JSON.parse(skills) as unknown;
    const twin = reading(raw);
    assert.ok(twin.ok, twin.ok ? '' : twin.reason);
    assert.deepStrictEqual(result.target, twin.target);
    assert.equal(result.target.requires.identity, 'operator');
    assert.equal(result.target.skills, 'none');
  },
);

Then('the parsed delivery target has no field {string}', function (field: string) {
  const result = parsed(this);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.equal(Object.hasOwn(result.target, field), false);
});

Then('the parsed delivery target field {string} is {string}', function (field: string, expected: string) {
  const result = parsed(this);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.deepStrictEqual((result.target as Record<string, unknown>)[field], JSON.parse(expected));
});

Then('the delivery target is accepted', function () {
  const result = parsed(this);
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
});

Then('the delivery target is refused with a reason holding {string}', function (reason: string) {
  const result = parsed(this);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.reason.includes(reason), result.ok ? '' : result.reason);
});

Then('the delivery target is refused with the reason {string}', function (reason: string) {
  const result = parsed(this);
  assert.equal(result.ok, false);
  assert.equal(result.ok ? '' : result.reason, reason);
});

When('the launcher delivery target is parsed for admission', function () {
  scene(this).admitted = parseLauncherTargetForAdmission(scene(this).raw);
});

Then(
  'the admitted target metadata is accepted for {string} to {string} with checks {string}',
  function (repository: string, destination: string, checks: string) {
    const result = scene(this).admitted;
    assert.ok(result && result.ok, result && !result.ok ? result.reason : 'not parsed');
    assert.deepEqual(result.target, {
      repository,
      destination,
      checks: checks === 'none' ? 'none' : checks.split(','),
    });
  },
);

Then('the admitted target metadata is refused with a reason holding {string}', function (reason: string) {
  const result = scene(this).admitted;
  assert.ok(result && !result.ok);
  assert.ok(result.reason.includes(reason), result.reason);
});

/** Host descriptions of the planning read, without a gate: the base form with the checks of the Step written. */
const PLANNING_HOST: Record<string, unknown> = {
  'a host description declaring "test" naming "lint"': [
    { name: 'test', command: ['cargo', 'test', '--locked'], limitSeconds: 1200 },
    'lint',
  ],
  'a host description requiring no check': 'none',
};

When('the planning read of {} is taken', function (this: SandboxWorld, target: string) {
  // The read takes the bytes of a file outside the worktree it is told of, as the planning request does.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-planning-read-')));
  try {
    // The committed target of a launcher checkout of the scenario's own, the one description that may declare a gate.
    const launcher = scenarioLauncher(dir);
    let path = launcher.target;
    if (target !== "the launcher's own target") {
      const raw = base();
      const requires = raw['requires'] as Record<string, unknown>;
      requires['gate'] = 'none';
      // Without a gate, no base holds append-only paths.
      raw['appendOnly'] = [];
      requires['step'] = { outcome: 'passed', checks: PLANNING_HOST[target] };
      path = join(dir, 'target.json');
      writeFileSync(path, JSON.stringify(raw));
    }
    const worktree = join(dir, 'worktree');
    mkdirSync(worktree);
    this.state['planningRead'] = readPlanningTarget(path, worktree, launcher.launcherTarget);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then(
  'the planning read says the gate is {word}, with the declared checks {string} and the names alone {string}',
  function (this: SandboxWorld, gated: string, declared: string, alone: string) {
    const read = this.state['planningRead'] as ReturnType<typeof readPlanningTarget>;
    const names = (text: string) => (text === 'none' ? [] : text.split(', '));
    assert.equal(read.gated, gated === 'judged');
    assert.deepEqual(
      read.checks.declared.map(({ name }) => name),
      names(declared),
    );
    assert.deepEqual(read.checks.undeclared, names(alone));
  },
);

When('the demands of the delivery target on the delivery are read', function () {
  this.state['deliveryDemands'] = parseTargetDemands(scene(this).raw);
});

Then('the delivery target demands {string}', function (expected: string) {
  assert.deepEqual(this.state['deliveryDemands'], { ok: true, demands: JSON.parse(expected) });
});

Then(
  'the demands of the delivery target are refused with a reason holding {string}',
  function (reason: string) {
    const read = this.state['deliveryDemands'] as ReturnType<typeof parseTargetDemands>;
    assert.equal(read.ok, false);
    assert.ok(!read.ok && read.reason.includes(reason), JSON.stringify(read));
  },
);
