import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import { driveSpec } from '../../src/application/drive-spec.js';
import { openPlanningJournal } from '../../src/infrastructure/planning-journal.js';
import { recordedAnswers } from '../../src/infrastructure/in-memory-dispatcher.js';
import { planningDirectory } from '../../src/planning.js';
import { fixture, passedProducer } from './spec-host-recovery.js';
import { runPlanSpec } from '../../src/plan-spec.js';

type World = IWorld & { state: Record<string, unknown>; cleanups: Array<() => void> };
interface Ran {
  code: number;
  stdout: string;
  stderr: string;
  limits: number[];
  turns: number;
}
const SESSION = 'stand-in';

/** The plugin root of the operator, holding the stand-in bundle of the planning transport scenarios, and a request. */
function pluginRoot(world: World) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-spec-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'mcp-server'));
  const bundle = join(root, 'mcp-server', 'index.js');
  copyFileSync(new URL('../fixtures/planning-server.cjs', import.meta.url), bundle);
  const account = (provider: string, model: string) => ({
    route: { provider, model },
    account: provider,
    billing: 'subscription',
    quota: 1,
  });
  const request = {
    bundle_sha256: createHash('sha256').update(readFileSync(bundle)).digest('hex'),
    feature_description: 'Test a planning run',
    plan_step: 'delivery',
    session_limit_seconds: 600,
    verdict_cap: 30,
    drafter: account('openai', 'fixture-author'),
    reviewer: account('google', 'fixture-reviewer'),
  };
  const requestFile = join(root, 'request.json');
  writeFileSync(requestFile, JSON.stringify(request));
  return { root, bundle, request, requestFile };
}
type Plugin = ReturnType<typeof pluginRoot>;

async function inRun(world: World, argv: (p: Plugin) => string[], env: Record<string, string> = {}) {
  const ctx = world.state['runtime fixture'] as { root: string; env: Record<string, string> };
  mkdirSync(join(ctx.root, 'state'), { recursive: true, mode: 0o700 });
  const p = pluginRoot(world);
  const out: string[] = [];
  const err: string[] = [];
  const limits: number[] = [];
  const answers = recordedAnswers([]);
  const prior = process.env;
  try {
    process.env = { ...prior, ...ctx.env, ...env };
    const code = await runPlanSpec(
      {
        argv: ['node', 'plan-spec-cli.ts', ...argv(p)],
        execPath: process.execPath,
        stdout: { write: (text: string) => out.push(text) },
        stderr: { write: (text: string) => err.push(text) },
      },
      (limitSeconds) => {
        limits.push(limitSeconds);
        return answers;
      },
    );
    world.state['plan:spec'] = {
      code,
      stdout: out.join(''),
      stderr: err.join(''),
      limits,
      turns: answers.requests.length,
    } satisfies Ran;
  } finally {
    process.env = prior;
  }
}
const ran = (world: World) => world.state['plan:spec'] as Ran;

When(
  'the operator runs plan:spec {string} on the stand-in request',
  async function (this: World, mode: string) {
    await inRun(this, (p) => [mode, SESSION, p.root, p.requestFile]);
  },
);

Then(
  'plan:spec exits with 1 and prints the {string} outcome {string}',
  function (this: World, status: string, reason: string) {
    const r = ran(this);
    assert.equal(r.stderr, '');
    assert.equal(r.code, 1);
    const outcome = JSON.parse(r.stdout);
    assert.equal(r.stdout, JSON.stringify(outcome) + '\n');
    assert.equal(outcome.status, status);
    assert.equal(outcome.run_id, 'run_fixture_native');
    assert.deepEqual(outcome.action.outcome.reasons, [reason]);
  },
);

Then(
  "the dispatcher was made for the operator's {int} seconds and was asked no model turn",
  function (this: World, limit: number) {
    const r = ran(this);
    assert.deepEqual(r.limits, [limit]);
    assert.equal(r.turns, 0);
    const ctx = this.state['runtime fixture'] as { root: string };
    const submitted = readFileSync(
      join(ctx.root, 'state', 'spec-planning', SESSION, 'submitted.ndjson'),
      'utf8',
    );
    assert.deepEqual(JSON.parse(submitted).responses, [
      { invocation_id: 'first', error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED' },
    ]);
  },
);

const refusals: Record<string, (p: Plugin) => string[]> = {
  'no argument': () => [],
  'an unknown mode': (p) => ['begin', SESSION, p.root, p.requestFile],
  'an empty session name': (p) => ['start', '', p.root, p.requestFile],
  'an empty plugin root': (p) => ['start', SESSION, '', p.requestFile],
  'no request': (p) => ['start', SESSION, p.root],
  'an extra argument': (p) => ['start', SESSION, p.root, p.requestFile, p.requestFile, 'more'],
  'a missing request file': (p) => ['start', SESSION, p.root, join(p.root, 'absent.json')],
  'a request that is not JSON': (p) => {
    writeFileSync(join(p.root, 'prose.json'), 'not json');
    return ['start', SESSION, p.root, join(p.root, 'prose.json')];
  },
  'a request of another shape': (p) => {
    writeFileSync(join(p.root, 'shape.json'), JSON.stringify({ ...p.request, session_limit_seconds: 0 }));
    return ['start', SESSION, p.root, join(p.root, 'shape.json')];
  },
  'an answer of another shape': (p) => {
    writeFileSync(join(p.root, 'answer.json'), JSON.stringify({ run_id: 'run_fixture_native' }));
    return ['resume', SESSION, p.root, p.requestFile, join(p.root, 'answer.json')];
  },
  'a substituted bundle': (p) => {
    writeFileSync(p.bundle, readFileSync(p.bundle, 'utf8') + '\n// changed\n');
    return ['start', SESSION, p.root, p.requestFile];
  },
  'a resume without a journal': (p) => ['resume', SESSION, p.root, p.requestFile],
  'no admitted run': (p) => ['start', SESSION, p.root, p.requestFile],
  'a bundle that exits': (p) => {
    writeFileSync(p.bundle, 'process.exit(1);\n');
    const request = {
      ...p.request,
      bundle_sha256: createHash('sha256').update('process.exit(1);\n').digest('hex'),
    };
    writeFileSync(join(p.root, 'exits.json'), JSON.stringify(request));
    return ['start', SESSION, p.root, join(p.root, 'exits.json')];
  },
};

When('the operator runs plan:spec with {string}', async function (this: World, name: string) {
  assert.ok(Object.hasOwn(refusals, name));
  const env: Record<string, string> =
    name === 'no admitted run' ? { ARCHITECT_OS_ADMISSION_BINDING: '' } : {};
  await inRun(this, refusals[name]!, env);
});

Then(
  'plan:spec exits with {int}, prints nothing and names {string}',
  function (this: World, code: number, message: string) {
    const r = ran(this);
    assert.equal(r.code, code);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, `architect-os plan:spec: ${message}\n`);
    assert.equal(r.turns, 0);
    const ctx = this.state['runtime fixture'] as { root: string };
    assert.equal(existsSync(join(ctx.root, 'state', 'spec-planning', SESSION, '.host.json')), false);
  },
);

Given('a planning session whose host journal holds a run the producer passed', async function (this: World) {
  const ctx = this.state['runtime fixture'] as { root: string; env: Record<string, string> };
  mkdirSync(join(ctx.root, 'state'), { recursive: true, mode: 0o700 });
  const { host, config } = fixture();
  const prior = process.env;
  try {
    process.env = { ...prior, ...ctx.env };
    const journal = openPlanningJournal(planningDirectory(SESSION));
    try {
      const reviewed = await driveSpec(
        { ...host, ...journal, call: passedProducer(config, 'reviewed').call },
        config,
        false,
      );
      assert.equal(reviewed.status, 'reviewed');
    } finally {
      journal.release();
    }
  } finally {
    process.env = prior;
  }
  this.state['plan:spec request'] = config;
});

When('the operator resumes that planning session with plan:spec', async function (this: World) {
  const config = this.state['plan:spec request'];
  await inRun(this, (p) => {
    writeFileSync(join(p.root, 'passed.json'), JSON.stringify(config));
    return ['resume', SESSION, p.root, join(p.root, 'passed.json')];
  });
});

Then(
  'plan:spec exits with 0 and prints the reviewed outcome with the paths of define.json and reviewed-plan.json',
  function (this: World) {
    const r = ran(this);
    assert.equal(r.stderr, '');
    assert.equal(r.code, 0);
    const ctx = this.state['runtime fixture'] as { root: string };
    const directory = join(ctx.root, 'state', 'spec-planning', SESSION);
    assert.equal(
      r.stdout,
      JSON.stringify({
        status: 'reviewed',
        run_id: 'run_host_bound',
        step: 'audit',
        define: join(directory, 'define.json'),
        reviewed_plan: join(directory, 'reviewed-plan.json'),
      }) + '\n',
    );
    assert.deepEqual(r.limits, [600]);
    assert.equal(r.turns, 0);
  },
);
