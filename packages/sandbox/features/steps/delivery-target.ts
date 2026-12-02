import assert from 'node:assert/strict';
import { parseDeliveryTarget } from '../../src/delivery-target.js';
import { Given, Then, When, type SandboxWorld } from './helpers.js';

type Parsed = ReturnType<typeof parseDeliveryTarget>;

interface Scene {
  raw: Record<string, unknown>;
  parsed?: Parsed;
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
    gate: { command: ['npm', 'run', 'gate'] },
    ci: { workflow: 'gate', jobs: ['gate-linux', 'gate-macos'], attempts: 6, polls: 90 },
  },
  appendOnly: ['docs/design/journal.md'],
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

Given(
  'the Linux and macOS families of the delivery target use {string} and {string} in {string} order with a shared preflight',
  function (linux: string, macos: string, order: string) {
    const group = (prefix: string, suffix: string) => ({
      admissionStep: 'Check',
      producers: ['preflight'],
      plannedProducers: { prefix, suffixes: [suffix] },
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

When('the delivery target is parsed', function () {
  scene(this).parsed = parseDeliveryTarget(scene(this).raw);
});

Then('the parsed delivery target dependencies equal every entry of the input', function () {
  const result = parsed(this);
  assert.ok(result.ok);
  const [at, key] = holder(scene(this).raw, 'requires.ci.dependencies');
  assert.deepEqual(result.target.requires.ci.dependencies, at[key]);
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
