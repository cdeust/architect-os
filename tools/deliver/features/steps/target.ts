import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ciState } from '../../src/domain/ci.js';
import type { CiRequirement, PlannedFamily, Target } from '../../src/domain/target.js';
import { hostTarget } from '../../src/infrastructure/host-target.js';
import type { LoadedTarget } from '../../src/infrastructure/launcher-target.js';
import { parseDeliveryTarget } from '@architect-os/sandbox/delivery-target';
import {
  parseLauncherDeliveryTarget,
  requiredStepChecks,
} from '@architect-os/sandbox/launcher-delivery-target';
import { temporaryDirectory } from './fixtures.js';
import { Given, REPOSITORY, Then, When, type DeliverWorld } from './support.js';

type Parsed = ReturnType<typeof parseLauncherDeliveryTarget>;

interface Scene {
  raw: Record<string, unknown>;
  parsed?: Parsed;
}

/** The target description this repository commits. */
export const COMMITTED_TARGET = `${REPOSITORY}tools/deliver/targets/architect-os.json`;
/** The example of a description an operator writes on the host for another repository. */
const EXAMPLE = `${REPOSITORY}tools/deliver/examples/third-party-target.json`;
/** The example of a target whose pull request comes from a fork. */
const FORK_EXAMPLE = `${REPOSITORY}tools/deliver/examples/fork-target.json`;

const scene = (world: DeliverWorld): Scene => world.state['targetDescription'] as Scene;
const parsed = (world: DeliverWorld): Parsed => scene(world).parsed as Parsed;

function accepted(world: DeliverWorld): Target {
  const result = parsed(world);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  return result.target;
}

/** The CI the accepted description declares. */
function declaredCi(world: DeliverWorld): CiRequirement {
  const { ci } = accepted(world).requires;
  assert.ok(ci !== 'none', 'the description declares no CI');
  return ci;
}

/** The form of the committed file, written out so that a scenario does not move with the file. */
export const baseTarget = (): Record<string, unknown> => ({
  description: 'La cible de livraison.',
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
});

/** The object that holds the last key of a dotted path, and that key. */
export function holder(raw: Record<string, unknown>, path: string): [Record<string, unknown>, string] {
  const keys = path.split('.');
  let at = raw;
  for (const key of keys.slice(0, -1)) at = at[key] as Record<string, unknown>;
  return [at, keys.at(-1) as string];
}

Given('a target description of the base form', function () {
  this.state['targetDescription'] = { raw: baseTarget() } satisfies Scene;
});

Given('the target description field {string} is set to {string}', function (field: string, value: string) {
  const [at, key] = holder(scene(this).raw, field);
  at[key] = JSON.parse(value);
});

Given('the target description field {string} is removed', function (field: string) {
  const [at, key] = holder(scene(this).raw, field);
  delete at[key];
});

Given(
  'the Linux and macOS families of the target description use {string} and {string} in {string} order with a shared preflight',
  function (linux: string, macos: string, order: string) {
    const group = (prefix: string, suffix: string) => ({
      admissionStep: 'Check',
      producers: ['preflight'],
      plannedProducers: [{ prefix, suffixes: [suffix] }],
    });
    const linuxGroup = group(linux, ':m');
    const macGroup = group(macos, ':r');
    assert.ok(['Linux first', 'macOS first'].includes(order));
    const [ci, key] = holder(scene(this).raw, 'requires.ci.dependencies');
    ci[key] =
      order === 'Linux first'
        ? { 'gate-linux': linuxGroup, 'gate-macos': macGroup }
        : { 'gate-macos': macGroup, 'gate-linux': linuxGroup };
  },
);

// Parsed as the description the commit of the launcher records, unless the scenario says it was read on the host.
When('the target description is parsed', function () {
  scene(this).parsed = parseLauncherDeliveryTarget(scene(this).raw);
});

When('the target description is parsed as a description read on the host', function () {
  scene(this).parsed = parseDeliveryTarget(scene(this).raw);
});

When('the committed target description is loaded', function () {
  const text = readFileSync(COMMITTED_TARGET, 'utf8');
  this.state['targetDescription'] = { raw: JSON.parse(text) as Record<string, unknown> } satisfies Scene;
  scene(this).parsed = parseLauncherDeliveryTarget(scene(this).raw);
});

When('the committed example of a third-party target description is loaded, as read on the host', function () {
  const text = readFileSync(EXAMPLE, 'utf8');
  this.state['targetDescription'] = { raw: JSON.parse(text) as Record<string, unknown> } satisfies Scene;
  scene(this).parsed = parseDeliveryTarget(scene(this).raw);
});

When('the committed example of a target that names a fork is loaded, as read on the host', function () {
  const raw = JSON.parse(readFileSync(FORK_EXAMPLE, 'utf8')) as Record<string, unknown>;
  this.state['targetDescription'] = { raw, parsed: parseDeliveryTarget(raw) } satisfies Scene;
});

Then(
  /^the accepted target description publishes, written out, '(.*)'$/,
  function (this: DeliverWorld, expected: string) {
    assert.deepEqual(accepted(this).publication, JSON.parse(expected));
  },
);

Then('the target description is accepted', function () {
  const result = parsed(this);
  assert.equal(result.ok, true, result.ok ? '' : result.reason);
});

Then('the target description is refused with a reason holding {string}', function (reason: string) {
  const result = parsed(this);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.reason.includes(reason), result.ok ? '' : result.reason);
});

Then(
  'the accepted target description judges the names {string} with {string} failing as {string}',
  function (names: string, failed: string, expected: string) {
    const ci = declaredCi(this);
    const jobs = names.split(', ').map((name) => ({
      name,
      conclusion: name === failed ? ('failure' as const) : ('success' as const),
      hadRunner: true,
      failedStep: name === failed,
    }));
    assert.ok(jobs.some((job) => job.name === failed));
    assert.equal(ciState({ id: 1, completed: true, jobs }, ci.jobs, ci.dependencies), expected);
  },
);

Then(
  'the accepted target description judges {int} numbered lanes with {string} as {string}',
  function (count: number, observations: string, expected: string) {
    const ci = declaredCi(this);
    const group = ci.dependencies?.['gate-linux'];
    assert.ok(group?.plannedProducers);
    const [{ prefix, suffixes }] = group.plannedProducers as [PlannedFamily];
    const names = [...ci.jobs, ...group.producers];
    for (let lane = 1; lane <= count; lane++) {
      for (const suffix of suffixes) names.push(prefix + lane + suffix);
    }
    assert.ok(['unique names', 'all jobs'].includes(observations));
    const rows = observations === 'unique names' ? [...new Set(names)] : names;
    const jobs = rows.map((name) => ({
      name,
      conclusion: 'success' as const,
      hadRunner: true,
      failedStep: false,
    }));
    assert.equal(ciState({ id: 1, completed: true, jobs }, ci.jobs, ci.dependencies), expected);
  },
);

Then(
  'the accepted target description asks for a pull request on {string} to {string} from a branch under {string}, titled {string}, by the remote {string}',
  function (repository: string, destination: string, prefix: string, title: string, remote: string) {
    const target = accepted(this);
    assert.deepEqual(
      [target.repository, target.destination, target.workPrefix, target.pullRequestTitle, target.remote],
      [repository, destination, prefix, title, remote],
    );
  },
);

Then(
  'the accepted target description requires the gate {string} and the jobs {string} of the workflow {string}',
  function (gate: string, jobs: string, workflow: string) {
    const { requires } = accepted(this);
    const ci = declaredCi(this);
    assert.ok(requires.gate !== 'none', 'the description declares no gate');
    assert.deepEqual(
      [requires.gate.command.join(' '), ci.jobs, ci.workflow],
      [gate, jobs.split(', '), workflow],
    );
  },
);

Then('the accepted target description declares a gate and a CI', function () {
  const { gate, ci } = accepted(this).requires;
  assert.notEqual(gate, 'none');
  assert.notEqual(ci, 'none');
});

/** The checks a description requires with their commands: none is a name alone here. */
const requiredChecks = (world: DeliverWorld) => {
  const checks = requiredStepChecks(scene(world).raw);
  assert.ok(checks !== 'none', 'the description requires no check');
  assert.deepEqual(
    accepted(world).requires.step.checks,
    checks.map((check) => (typeof check === 'object' ? check.name : check)),
  );
  return checks.map((check) => {
    assert.ok(typeof check === 'object', `the check ${String(check)} is a name alone`);
    return check;
  });
};

Then(
  'the accepted target description requires the checks of the step, in this order:',
  function (table: DataTable) {
    assert.deepEqual(
      requiredChecks(this).map(({ name, command }) => ({ name, command: command.join(' ') })),
      table.hashes(),
    );
  },
);

Then(
  'each check the accepted target description requires is limited to {int} seconds',
  function (limit: number) {
    const checks = requiredChecks(this);
    assert.ok(checks.length > 0);
    for (const check of checks) assert.equal(check.limitSeconds, limit);
  },
);

Then('the accepted target description requires, written out, {string}', function (expected: string) {
  assert.equal(JSON.stringify(accepted(this).requires), expected);
});

Then('the accepted target description requires the identity {string}', function (expected: string) {
  assert.deepEqual(accepted(this).requires.identity, JSON.parse(expected));
});

Then('the accepted target description declares the operators {string}', function (expected: string) {
  const result = parsed(this);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  assert.deepEqual(result.target.operators, expected.split(', ').map(Number));
});

Then('the accepted target description keeps no append-only file', function () {
  assert.deepEqual(accepted(this).appendOnly, []);
});

Then('the committed example names the section of its design', function () {
  const description = scene(this).raw['description'] as string;
  assert.ok(description.includes('docs/design/journal/152-la-cible-d-une-livraison.md'));
});

Then('the committed target description names the section of its design', function () {
  const description = scene(this).raw['description'] as string;
  assert.ok(description.includes('docs/design/orchestration-fable-5-2.md §14'));
  assert.ok(description.includes('docs/design/journal/152-la-cible-d-une-livraison.md'));
});

Then(
  'the committed Linux gate requires the jobs that plan its work, the proof of the decisions, its admission and the four divisions the run planned at {string}',
  function (step: string) {
    assert.deepEqual(declaredCi(this).dependencies, {
      // The jobs of the gate are jobs of gate-run.yml, which the job `gate` of the push entry calls: GitHub names
      // each `gate / <job>` (docs/infrastructure.md, "The receipt of the gate").
      'gate / gate-linux': {
        producers: [
          'gate / gate-linux-plan',
          'gate / gate-linux-evidence',
          'gate / gate-linux-units',
          'gate / gate-linux-proof / proof',
          'gate / gate-linux-admission',
        ],
        plannedProducers: [
          { prefix: 'gate / gate-linux-cucumber-', suffixes: [''] },
          { prefix: 'gate / gate-linux-first-', suffixes: [' / work'] },
          { prefix: 'gate / gate-linux-lane-', suffixes: [' / work'] },
          { prefix: 'gate / gate-linux-unit-', suffixes: [' / work'] },
        ],
        admissionStep: step,
      },
    });
  },
);

When('hostTarget reads a valid host target file', function () {
  const dir = temporaryDirectory(this);
  const path = join(dir, 'host-target.json');
  const bytes = readFileSync(EXAMPLE);
  writeFileSync(path, bytes);
  this.state['hostTargetExpectedSha'] = createHash('sha256').update(bytes).digest('hex');
  this.state['hostTargetResult'] = hostTarget(path);
});

When('hostTarget reads a host target file that is {string}', function (kind: string) {
  const dir = temporaryDirectory(this);
  const path = join(dir, 'host-target.json');
  if (kind === 'not JSON') {
    writeFileSync(path, '{not-json');
  } else if (kind === 'invalid UTF-8') {
    const raw = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as Record<string, unknown>;
    raw['description'] = 'MARK';
    const text = JSON.stringify(raw);
    const bytes = Buffer.concat([
      Buffer.from(text.slice(0, text.indexOf('MARK')), 'utf8'),
      Buffer.from([0xff]),
      Buffer.from(text.slice(text.indexOf('MARK') + 4), 'utf8'),
    ]);
    writeFileSync(path, bytes);
  } else if (kind === 'declaring a gate') {
    const raw = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as Record<string, unknown>;
    (raw['requires'] as Record<string, unknown>)['gate'] = { command: ['npm', 'test'] };
    writeFileSync(path, JSON.stringify(raw));
  } else {
    assert.equal(kind, 'missing');
  }
  this.state['hostTargetResult'] = hostTarget(path);
});

Then('hostTarget accepted the target with its exact SHA-256', function () {
  const loaded = this.state['hostTargetResult'] as LoadedTarget;
  assert.equal(loaded.ok, true, loaded.ok ? '' : loaded.reason);
  assert.equal(loaded.sha256, this.state['hostTargetExpectedSha']);
});

Then('hostTarget refused the target with exact reason {string}', function (reason: string) {
  const loaded = this.state['hostTargetResult'] as LoadedTarget;
  assert.deepEqual(loaded, { ok: false, reason });
});

Then(
  'hostTarget refused the target with reason prefix {string} and holding {string}',
  function (prefix: string, marker: string) {
    const loaded = this.state['hostTargetResult'] as LoadedTarget;
    assert.equal(loaded.ok, false);
    assert.ok(loaded.reason.startsWith(prefix), loaded.reason);
    assert.ok(loaded.reason.includes(marker), loaded.reason);
  },
);
