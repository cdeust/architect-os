import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { PassThrough, Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import { driveSpec } from '../../src/application/drive-spec.js';
import { openPlanningJournal } from '../../src/infrastructure/planning-journal.js';
import { localDecisions } from '../../src/infrastructure/local-decisions.js';
import { recordedAnswers } from '../../src/infrastructure/in-memory-dispatcher.js';
import { recordedUsage } from '../../src/infrastructure/in-memory-usage-meter.js';
import { recordedCosts } from '../../src/infrastructure/in-memory-cost-ledger.js';
import { journalCostLedger } from '../../src/infrastructure/journal-cost-ledger.js';
import { hostBilling, localStageCommit, requireLocalAcceptance, startAuthProxy } from '@architect-os/sandbox';
import { unseenCharacters } from '@architect-os/contracts';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StateJournal } from '@architect-os/sandbox/state-journal';
import type { CostLedger } from '../../src/domain/cost-ledger.js';
import type { UsageMeter } from '../../src/domain/usage-meter.js';
import { journalUsageMeter } from '../../src/infrastructure/journal-usage-meter.js';
import { loadPricing } from '../../src/infrastructure/pricing.js';
import { planningDirectory } from '../../src/planning.js';
import { fixture, passedProducer } from './spec-host-recovery.js';
import { runPlanSpec } from '../../src/plan-spec.js';
import { planSpecCommand } from '../../src/plan-spec-command.js';

type World = IWorld & { state: Record<string, unknown>; cleanups: Array<() => void> };
interface Ran {
  code: number;
  stdout: string;
  stderr: string;
  turns: number;
}
const SESSION = 'stand-in';

/**
 * The last line of the standard error of a run the host accepted: the estimated cost of its answers (journal 283).
 * The day the prices were read is the one of the pricing file, which `planning-cost.feature` pins to the day.
 */
const COST =
  /architect-os plan:spec: estimated cost at the public API price \(https:\/\/platform\.claude\.com\/docs\/en\/about-claude\/pricing, read on \d{4}-\d{2}-\d{2}\), not an invoice, billed as subscription: this command (?<command>[^\n]*) USD over (?<answers>\d+) answers; the planning so far (?<planning>[^\n]*) USD over (?<total>\d+) answers; unpriced so far: (?<unpriced>[^\n;]*); unreadable lines so far: (?<unreadable>\d+)\n$/;

/** The line of a run whose cost the host could not read: named, after the outcome, which it does not change. */
const UNAVAILABLE =
  'architect-os plan:spec: estimated cost unavailable (PLAN_COST_UNAVAILABLE): the usage or cost journal could not be read\n';

/** The standard error before the cost line, which a run Spec started must end with. */
function costOff(stderr: string): string {
  const line = COST.exec(stderr);
  assert.ok(line, `no cost line ends: ${stderr}`);
  return stderr.slice(0, line.index);
}

/** A line of the usage journal whose model would write to the terminal: an escape, a bell, a forged outcome line. */
const HOSTILE = '{"model":"\\u001b[2J\\u001b]0;pwn\\u0007\\nSPEC_OK fake","input_tokens":1}';

/** Lines of the proxy's usage journal: one before the run, two the run's answers append (one of an unpriced model). */
const BEFORE = '{"status":200,"model":"claude-opus-5-5","input_tokens":1000000,"output_tokens":0}';
const DURING = [
  '{"status":200,"model":"claude-fable-5-2","input_tokens":4,"output_tokens":256,"cache_read_input_tokens":1874,"cache_creation_input_tokens":464}',
  '{"status":200,"model":"claude-haiku-5-5","input_tokens":10,"output_tokens":10}',
];

/** The plugin root of the operator, holding the stand-in bundle of the planning transport scenarios, and a request. */
function pluginRoot(world: World) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-spec-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'mcp-server'));
  const bundle = join(root, 'mcp-server', 'index.js');
  copyFileSync(new URL('../fixtures/planning-server.cjs', import.meta.url), bundle);
  const reason = world.state['producer reason'] as string | undefined;
  if (reason !== undefined)
    writeFileSync(bundle, readFileSync(bundle, 'utf8').replace("'fixture complete'", JSON.stringify(reason)));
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
    drafter: account('openai', 'fixture-author'),
    reviewer: account('google', 'fixture-reviewer'),
  };
  const requestFile = join(root, 'request.json');
  writeFileSync(requestFile, JSON.stringify(request));
  return { root, bundle, request, requestFile };
}
type Plugin = ReturnType<typeof pluginRoot>;

function privateCommand(plugin: Plugin, mode = 'start', extra: string[] = []) {
  let err = '';
  const out: string[] = [];
  return {
    proc: {
      argv: ['node', 'plan-spec-cli.ts', mode, SESSION, plugin.root, plugin.requestFile, ...extra],
      execPath: process.execPath,
      stdout: { write: (text: string) => out.push(text) },
      stderr: { write: (text: string) => (err += text) },
    },
    error: () => err,
    out,
  };
}

Then(
  'the grounded planning entry rejects {string} with {string}',
  async function (this: World, kind: string, reason: string) {
    const ctx = this.state['runtime fixture'] as { root: string; env: Record<string, string> };
    const plugin = pluginRoot(this);
    chmodSync(plugin.requestFile, kind === 'a public request' ? 0o644 : 0o600);
    const command = privateCommand(
      plugin,
      kind === 'resume' ? 'resume' : 'start',
      kind === 'an answer on start' ? ['answer.json'] : [],
    );
    const failures: Record<string, string> = {
      'a named refusal': 'SPEC_PRODUCER_MISMATCH',
      'a prefixed refusal': '/private/SPEC_STOPPED',
      'a suffixed refusal': 'SPEC_STOPPED: private path',
    };
    const prior = process.env;
    try {
      process.env = { ...prior, ...ctx.env };
      const code = await runPlanSpec(
        command.proc,
        () => recordedAnswers([], 'subscription'),
        recordedUsage(),
        loadPricing(),
        () => recordedCosts(),
        (request, root) => {
          assert.equal(root, plugin.root);
          assert.equal(request.bundle_sha256, plugin.request.bundle_sha256);
          if (failures[kind]) throw Error(failures[kind]);
          assert.equal(kind, 'an incomplete start');
          return {
            policy: {},
            check: () => assert.fail('incomplete request reached verification'),
            observe: async () => assert.fail('incomplete request reached observation'),
          };
        },
      );
      assert.equal(code, 2);
      assert.deepEqual(command.out, []);
      const diagnostic = kind === 'an incomplete start' ? costOff(command.error()) : command.error();
      assert.equal(diagnostic, 'architect-os plan:spec: ' + reason + '\n');
      assert.equal(existsSync(join(ctx.root, 'state', 'spec-planning', SESSION)), false);
    } finally {
      process.env = prior;
    }
  },
);

Then(
  'the shared planning entry routes OpenAI only on the subscription and keeps the private cost ledger',
  async function (this: World) {
    const ctx = this.state['runtime fixture'] as { root: string; env: Record<string, string> };
    const plugin = pluginRoot(this);
    const { drafter, reviewer } = plugin.request;
    drafter.account = 'openai-subscription';
    reviewer.route.provider = reviewer.account = 'anthropic';
    chmodSync(plugin.requestFile, 0o600);
    mkdirSync(join(ctx.root, 'state'), { recursive: true, mode: 0o700 });
    const requested: unknown[] = [];
    const prior = process.env;
    try {
      for (const mode of ['api-key', 'oauth']) {
        process.env = { ...prior, ...ctx.env, ARCHITECT_OS_CLAUDE_AUTH: mode };
        drafter.billing = reviewer.billing = hostBilling(process.env);
        writeFileSync(plugin.requestFile, JSON.stringify(plugin.request));
        const ungrounded = privateCommand(plugin);
        assert.equal(
          await planSpecCommand(ungrounded.proc, undefined, () =>
            assert.fail('an ungrounded session must not construct an OpenAI account'),
          ),
          2,
        );
        assert.equal(ungrounded.error(), 'architect-os plan:spec: SPEC_ROUTE_REFUSED\n');
        const command = privateCommand(plugin);
        const code = await planSpecCommand(
          command.proc,
          () => ({
            policy: {},
            check: () => assert.fail('no Intent'),
            observe: async () => assert.fail('no Intent'),
          }),
          (runtime) => {
            requested.push(runtime);
            return {
              account: 'openai-subscription',
              async ready(model) {
                requested.push(model);
                return true;
              },
              answer: async () => assert.fail('no inference before an Intent'),
            };
          },
        );
        assert.equal(code, 2);
        assert.deepEqual(command.out, []);
        if (mode === 'api-key') {
          assert.deepEqual(requested, []);
          assert.equal(command.error(), 'architect-os plan:spec: SPEC_ROUTE_REFUSED\n');
        } else {
          assert.deepEqual(requested, [ctx.root, drafter.route.model]);
          assert.equal(costOff(command.error()), 'architect-os plan:spec: SPEC_DEFINE_INPUT_REQUIRED\n');
          const file = join(ctx.root, 'state', 'spec-planning', SESSION, 'cost.jsonl');
          assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1);
        }
      }
    } finally {
      process.env = prior;
    }
  },
);

async function inRun(world: World, argv: (p: Plugin) => string[], env: Record<string, string> = {}) {
  const ctx = world.state['runtime fixture'] as { root: string; env: Record<string, string> };
  mkdirSync(join(ctx.root, 'state'), { recursive: true, mode: 0o700 });
  const p = pluginRoot(world);
  const out: string[] = [];
  const err: string[] = [];
  const recorded = recordedAnswers([], 'subscription');
  const usage = recordedUsage([BEFORE]);
  // One ledger per scenario: the commands of one planning add to it, as its start and resumes do.
  const ledger = (world.state['cost ledger'] ??= recordedCosts()) as CostLedger;
  // The ledger the entry gives: a journal in the private folder of the session, under the runtime root.
  const ledgerOf = (session: string): CostLedger =>
    world.state['cost in the runtime'] === true
      ? journalCostLedger(new StateJournal(ctx.root, `\${state}/spec-planning/${session}/cost.jsonl`))
      : ledger;
  // The answers of a run append to the usage journal while it runs: the stand-in asks for an account first.
  const answers = Object.assign(Object.create(recorded) as typeof recorded, {
    async authorize(...args: Parameters<typeof recorded.authorize>) {
      if (world.state['usage during run']) for (const line of DURING) usage.append(line);
      if (world.state['usage during run'] === 'hostile') usage.append(HOSTILE);
      for (const line of (world.state['refused lines'] as string[] | undefined) ?? []) usage.append(line);
      await (world.state['during run'] as (() => Promise<void>) | undefined)?.();
      return recorded.authorize(...args);
    },
  });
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
      () => {
        // As the entry makes it: billed as the host's Claude mode says, read when the dispatcher is made.
        if (world.state['dispatcher from the mode'] === true) hostBilling(process.env);
        return answers;
      },
      world.state['meter fails'] === true
        ? {
            begin() {
              throw Error('the usage journal is not private');
            },
          }
        : ((world.state['meter'] as UsageMeter | undefined) ?? usage),
      loadPricing(),
      ledgerOf,
    );
    world.state['plan:spec'] = {
      code,
      stdout: out.join(''),
      stderr: err.join(''),
      turns: recorded.requests.length,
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

Given(
  'the stand-in producer ends with a reason whose last character reverses the display',
  function (this: World) {
    this.state['producer reason'] = `fixture complete${String.fromCharCode(0x202e)}`;
  },
);

Then(
  'plan:spec exits with 1 and prints the reason as an escape, which reads back into the reason',
  function (this: World) {
    const r = ran(this);
    assert.equal(r.code, 1);
    const unseen = [...r.stdout.matchAll(unseenCharacters())].filter(([character]) => character !== '\n');
    assert.deepEqual(unseen, []);
    const outcome = JSON.parse(r.stdout) as { action: { outcome: { reasons: string[] } } };
    assert.deepEqual(outcome.action.outcome.reasons, [this.state['producer reason']]);
  },
);

/** The outcome a run not reviewed prints on its standard output, exit 1. */
function notReviewed(r: Ran, status: string, reason: string) {
  assert.equal(r.code, 1);
  const outcome = JSON.parse(r.stdout);
  assert.equal(r.stdout, JSON.stringify(outcome) + '\n');
  assert.equal(outcome.status, status);
  assert.equal(outcome.run_id, 'run_fixture_native');
  assert.deepEqual(outcome.action.outcome.reasons, [reason]);
}

Then(
  'plan:spec exits with 1 and prints the {string} outcome {string}',
  function (this: World, status: string, reason: string) {
    const r = ran(this);
    assert.equal(costOff(r.stderr), '');
    notReviewed(r, status, reason);
  },
);

Then(
  'plan:spec exits with 1 and prints the {string} outcome {string} before the named cost',
  function (this: World, status: string, reason: string) {
    const r = ran(this);
    assert.equal(r.stderr, UNAVAILABLE);
    notReviewed(r, status, reason);
  },
);

Then('the dispatcher was asked no model turn', function (this: World) {
  const r = ran(this);
  assert.equal(r.turns, 0);
  const ctx = this.state['runtime fixture'] as { root: string };
  const submitted = readFileSync(
    join(ctx.root, 'state', 'spec-planning', SESSION, 'submitted.ndjson'),
    'utf8',
  );
  assert.deepEqual(JSON.parse(submitted).responses, [
    { invocation_id: 'first', error: 'SPEC_ACCOUNT_OR_QUOTA_REFUSED' },
  ]);
});

function targetRequest(p: Plugin, version?: string) {
  if (version) {
    const source = readFileSync(p.bundle, 'utf8').replace(
      'accepted_intent_v1:',
      "policy_skills: { type: '" + version + "' }, accepted_intent_v1:",
    );
    writeFileSync(p.bundle, source);
    p.request.bundle_sha256 = digest(source);
  }
  const proof = {
    target_sha256: digest('target'),
    commit: 'a'.repeat(40),
    skills: [{ name: 'dates', sha256: digest('dates') }],
  };
  const policy_source = { path: join(p.root, 'missing.json'), worktree: p.root, proof };
  writeFileSync(p.requestFile, JSON.stringify({ ...p.request, policy_source }));
  return ['start', SESSION, p.root, p.requestFile];
}

const refusals: Record<string, (p: Plugin) => string[]> = {
  'an older producer': (p) => targetRequest(p),
  'a string policy input': (p) => targetRequest(p, 'string'),
  'a missing policy target': (p) => targetRequest(p, 'object'),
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
    writeFileSync(join(p.root, 'shape.json'), JSON.stringify({ ...p.request, plan_step: 'Not a step' }));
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
  // Prepared under ARCHITECT_OS_CLAUDE_AUTH=api-key, started on a host whose proxy holds the subscription (journal 283).
  'a request paid by API key': (p) => {
    const paid = { ...p.request };
    paid.drafter = { ...paid.drafter, billing: 'api-key' };
    writeFileSync(join(p.root, 'paid.json'), JSON.stringify(paid));
    return ['start', SESSION, p.root, join(p.root, 'paid.json')];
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
    // Refused before Spec starts, a run has no answer to price; refused by Spec, it ends with the cost of its answers.
    const before =
      message.startsWith('usage:') ||
      ['SPEC_REQUEST_INVALID', 'RUNTIME_ENTRY_REQUIRED', 'SPEC_BILLING_MISMATCH'].includes(message);
    assert.equal(before ? r.stderr : costOff(r.stderr), `architect-os plan:spec: ${message}\n`);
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
    assert.equal(costOff(r.stderr), '');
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
    assert.equal(r.turns, 0);
  },
);

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const corrected = [
  '# Intent: Receipt export',
  '',
  'Author: Sam',
  'Status: ready',
  '',
  '## Problem',
  '',
  'No export.',
  '',
  '## Proposed outcome',
  '',
  // A variation selector, which no one sees, is echoed as its code (journal, §282).
  'Download the receipt\ufe0f.',
  '',
  '## Affected users and systems',
  '',
  'Help\tdesk.',
  '',
  '## Constraints',
  '',
  'Local only. No cloud.',
].join('\n');

function privateIntent(world: World) {
  const { root } = pluginRoot(world);
  const { config } = fixture();
  const path = join(root, 'intent.md');
  writeFileSync(path, corrected, { mode: 0o600 });
  config.feature_description = corrected;
  config.intent_source = { path, source_sha256: digest(corrected) };
  return { config, journal: openPlanningJournal(join(root, 'local')) };
}

Then(
  'the first local decision prints the escaped Intent and waits for the proposed commit',
  async function (this: World) {
    const { journal, config } = privateIntent(this);
    const stdin = Object.assign(new PassThrough(), { isTTY: true });
    try {
      let prompt = '';
      const decisions = localDecisions(journal, config, {
        stdin,
        stderr: {
          isTTY: true,
          write(text) {
            prompt += text;
            stdin.end(localStageCommit(journal.home, 'intent') + '\n');
          },
        },
      });
      const accepted = await decisions.confirm();
      const commit = localStageCommit(journal.home, 'intent');
      const visible = corrected.replace('\ufe0f', '\\u{fe0f}').replace('\t', '\\u{9}');
      assert.equal(
        prompt,
        '\n' +
          visible +
          '\n\nSource SHA-256: ' +
          digest(corrected) +
          '\n\nintent commit: ' +
          commit +
          '\nEnter the full commit ID to accept this revision, or stop to decline: ',
      );
      assert.deepEqual(accepted, { feature_sha256: digest(corrected), source_sha256: digest(corrected) });
      requireLocalAcceptance(journal.home, 'intent', commit);
    } finally {
      journal.release();
    }
  },
);

Then(
  'the local review stops at the last valid decision when the Intent has {string}',
  async function (this: World, fault: string) {
    const { journal, config } = privateIntent(this);
    const terminal = { stderr: { isTTY: true, write: () => assert.fail('unexpected prompt') } };
    const edit = () => writeFileSync(config.intent_source!.path, 'changed');
    const changed = { message: 'SPEC_INTENT_CHANGED' };
    try {
      if (fault === 'missing input')
        await assert.rejects(localDecisions(journal, config, terminal).confirm(), {
          message: 'SPEC_INTENT_TERMINAL_REQUIRED',
        });
      else {
        const fresh = localDecisions(journal, config, terminal, async (stage) => {
          assert.equal(stage, 'intent');
          if (fault === 'edits during review') edit();
        });
        if (fault === 'edits during review') await assert.rejects(fresh.confirm(), changed);
        else {
          await fresh.confirm();
          edit();
          await assert.rejects(fresh.specification('Spec', '{}', '{}'), changed);
          assert.equal(existsSync(join(journal.home, 'spec.md')), false);
          return;
        }
      }
      const commit = localStageCommit(journal.home, 'intent');
      assert.throws(() => requireLocalAcceptance(journal.home, 'intent', commit), {
        message: 'LOCAL_STAGE_INVALID',
      });
    } finally {
      journal.release();
    }
  },
);

Then(
  'a changed Spec stops before any further pull request or local acceptance',
  async function (this: World) {
    const { journal, config } = privateIntent(this);
    const page = 'Proposed specification';
    const terminal = { stderr: { write: () => assert.fail('unexpected terminal') } };
    const path = join(journal.home, 'spec.md');
    const saved = ['{}', '{"reviewed":true}'] as const;
    try {
      const firstReviews: string[] = [];
      const fresh = localDecisions(journal, config, terminal, async (stage) => {
        firstReviews.push(stage);
        if (stage === 'spec') {
          assert.equal(readFileSync(path, 'utf8'), page);
          throw Error('review interrupted');
        }
      });
      const accepted = await fresh.confirm();
      journal.writeArtifact('define.json', saved[0]);
      journal.writeArtifact('define-review.json', saved[1]);
      await assert.rejects(fresh.specification(page, ...saved), { message: 'review interrupted' });
      assert.deepEqual(firstReviews, ['intent', 'spec']);
      const spec = localStageCommit(journal.home, 'spec');
      const requireSpec = () => requireLocalAcceptance(journal.home, 'spec', spec);
      for (const [when, expected] of [
        ['before', []],
        ['intent', ['intent']],
        ['spec', ['intent', 'spec']],
        ['unchanged', ['intent', 'spec']],
      ] as const) {
        const pulls: string[] = [];
        const resume = localDecisions(
          journal,
          config,
          terminal,
          async (stage, shown, commit) => {
            pulls.push(stage);
            assert.equal(shown, stage === 'intent' ? corrected : page);
            assert.equal(commit, localStageCommit(journal.home, stage));
            if (when === stage) writeFileSync(path, 'changed');
          },
          true,
        );
        assert.deepEqual(await resume.confirm(), accepted);
        writeFileSync(path, when === 'before' ? 'changed' : page);
        const proposal = resume.specification(page, ...saved);
        if (when === 'unchanged') {
          assert.deepEqual((await proposal).verify(), accepted);
          requireSpec();
        } else {
          await assert.rejects(proposal, { message: 'SPEC_APPROVAL_CHANGED' });
          assert.throws(requireSpec, { message: 'LOCAL_STAGE_INVALID' });
        }
        assert.deepEqual(pulls, expected);
      }
    } finally {
      journal.release();
    }
  },
);

Then(
  'a missing local revision refuses planning before observation or model access',
  async function (this: World) {
    const ctx = this.state['runtime fixture'] as { env: Record<string, string> };
    const plugin = pluginRoot(this);
    targetRequest(plugin);
    const request = JSON.parse(readFileSync(plugin.requestFile, 'utf8'));
    const path = join(plugin.root, 'intent.md');
    writeFileSync(path, corrected, { mode: 0o600 });
    request.prd_context = 'feature';
    request.intent_source = { path, source_sha256: digest(corrected) };
    request.feature_description = corrected;
    request.drafter.route.provider = request.reviewer.route.provider = 'anthropic';
    writeFileSync(plugin.requestFile, JSON.stringify(request));
    chmodSync(plugin.requestFile, 0o600);
    const command = privateCommand(plugin);
    const dispatcher = recordedAnswers([], 'subscription');
    const build = { model: 'fixture-author', effort: 'medium', limitSeconds: 600 };
    const prior = process.env;
    try {
      process.env = { ...prior, ...ctx.env };
      const code = await runPlanSpec(
        command.proc,
        () => dispatcher,
        recordedUsage(),
        loadPricing(),
        () => recordedCosts(),
        () => ({
          policy: {
            step: { build, reviews: [{ ...build, model: 'fixture-reviewer', name: 'acceptance' }] },
            scout_questions: {},
          },
          check: () => localStageCommit(plugin.root, 'plan'),
          observe: async () => assert.fail('an absent local revision reached observation'),
        }),
      );
      assert.equal(code, 2, command.error());
      assert.equal(costOff(command.error()), 'architect-os plan:spec: SPEC_LOCAL_STAGE_INVALID\n');
      assert.deepEqual(command.out, []);
      assert.deepEqual(dispatcher.requests, []);
    } finally {
      process.env = prior;
    }
  },
);

async function intentRun(world: World, variant: string) {
  const ctx = world.state['runtime fixture'] as { root: string; env: Record<string, string> };
  mkdirSync(join(ctx.root, 'state'), { recursive: true, mode: 0o700 });
  const plugin = pluginRoot(world);
  if (variant === 'old producer') {
    const old = readFileSync(plugin.bundle, 'utf8').replace('accepted_intent_v1:', 'unknown:');
    writeFileSync(plugin.bundle, old);
    plugin.request.bundle_sha256 = digest(old);
  }
  const path = join(plugin.root, 'intent.md');
  const substitution = variant.startsWith('substituted ');
  const implicit = variant === 'implicit OpenAI role';
  if (implicit) chmodSync(plugin.requestFile, 0o600);
  const accepted = variant === 'with a panel' || variant === 'without a panel';
  const exclusive = substitution || accepted;
  const canonical = exclusive
    ? corrected.replace('Status: ready', 'Status: ready\nProvider: openai')
    : corrected;
  const source = '<!-- private note -->\r\n' + canonical.replaceAll('\n', '\r\n') + '  \r\n';
  const edit = () => writeFileSync(path, source.replace('Local only. No cloud.', 'Cloud only.'));
  const saved = () => writeFileSync(path, source);
  edit();
  saved();
  if (variant === 'changed before display') edit();
  const feature_description = variant === 'changed request' ? 'Other' : canonical;
  const source_sha256 = digest(source);
  const intent_source = {
    path:
      variant === 'missing source' ? path + '.missing' : variant === 'relative source' ? 'intent.md' : path,
    source_sha256,
  };
  const role = (name: string) => ({
    ...plugin.request.drafter,
    route: { model: 'fixture-' + name, provider: variant === 'substituted ' + name ? 'anthropic' : 'openai' },
  });
  writeFileSync(
    plugin.requestFile,
    JSON.stringify({
      ...plugin.request,
      feature_description,
      intent_source,
      ...(implicit && {
        drafter: { ...role('drafter'), route: { model: 'fixture-author', provider: 'anthropic' } },
        reviewer: role('reviewer'),
      }),
      ...(exclusive && {
        drafter: role('drafter'),
        reviewer: role('reviewer'),
        ...(variant !== 'without a panel' && { panel_reviewer: role('panel') }),
      }),
    }),
  );
  const directory = join(ctx.root, 'state', 'spec-planning', SESSION);
  const start = join(directory, 'spec-started');
  const journal = join(directory, '.host.json');
  const costs = recordedCosts();
  const run = async (mode: string) => {
    const stream = Readable.from([variant === 'declined' ? 'stop\n' : 'accept\n']);
    const stdin = Object.assign(stream, { isTTY: variant !== 'input redirected' });
    let text = '';
    const stderr = {
      isTTY: variant !== 'output redirected',
      write(value: string) {
        text += value;
        if (variant === 'changed during display') edit();
      },
    };
    const answers = recordedAnswers([], 'subscription');
    let output = '';
    const code = await runPlanSpec(
      {
        argv: ['node', 'plan-spec-cli.ts', mode, SESSION, plugin.root, plugin.requestFile],
        execPath: process.execPath,
        ...(mode === 'start' && variant !== 'terminal missing' ? { stdin } : {}),
        stdout: {
          write(value) {
            output += value;
          },
        },
        stderr,
      },
      () =>
        substitution || implicit
          ? { ...answers, preflight: async () => assert.fail('refuse before account access') }
          : answers,
      {
        begin: () => () =>
          variant === 'with a panel' && mode === 'start'
            ? [
                '{"provider":"openai","model":"fixture","input_tokens":10,"output_tokens":4}',
                '{"provider":"openai","terminal":"incomplete"}',
              ]
            : [],
      },
      loadPricing(),
      () => costs,
      implicit ? () => assert.fail('refuse before binding an undeclared account') : undefined,
    );
    assert.equal(answers.requests.length, 0);
    if (accepted) {
      const total = variant === 'with a panel' ? 2 : 0;
      const count = mode === 'start' ? total : 0;
      const usage =
        'architect-os plan:spec: OpenAI subscription selected. ' +
        `Usage records for this command ${count}, session total ${total}, unreadable ${total ? 1 : 0}. ` +
        'Remaining allowance and charges are unknown.\n';
      assert.ok(text.endsWith(usage), text);
      return { text: text.slice(0, -usage.length), output, code };
    }
    // A run Spec started ends with the cost of its answers, none here; one refused before has no cost line.
    // Refused when its request is read, a run has no cost line; any other run the host accepted ends with it.
    return {
      text: variant === 'relative source' || substitution || implicit ? text : costOff(text),
      output,
      code,
    };
  };
  const prior = process.env;
  try {
    process.env = { ...prior, ...ctx.env };
    const first = await run('start');
    if (variant !== 'accept' && !accepted) {
      assert.equal(first.code, 2, first.text);
      assert.equal(first.output, '');
      assert.equal(existsSync(start), false);
      assert.equal(existsSync(journal), false);
      return first.text;
    }
    const accepted_intent_v1 = { source_sha256, feature_sha256: digest(canonical) };
    assert.equal(first.code, 1, first.text);
    assert.equal(
      first.text,
      'Define input (not Plan approval):\n\n' +
        canonical.replace('\t', '\\u{9}').replace('\ufe0f', '\\u{fe0f}') +
        '\n\nSource SHA-256: ' +
        source_sha256 +
        '\nDefine SHA-256: ' +
        digest(canonical) +
        '\nType accept to start Define with this revision, or stop to correct it: ',
    );
    const started = readFileSync(start, 'utf8');
    assert.deepEqual(JSON.parse(started), {
      accepted_intent_v1,
      feature_description: canonical,
      plan_step: 'delivery',
      cortex_enabled: false,
    });
    assert.deepEqual(JSON.parse(readFileSync(journal, 'utf8')).accepted_intent_v1, accepted_intent_v1);
    assert.deepEqual(await run('resume'), { code: 1, output: first.output, text: '' });
    // Even an edit confined to omitted comments changes the reviewed revision.
    writeFileSync(path, source.replace('private note', 'changed note'));
    const changed = await run('resume');
    assert.equal(changed.code, 2);
    assert.match(changed.text, /SPEC_INTENT_CHANGED/);
    assert.equal(readFileSync(start, 'utf8'), started);
    return first.text;
  } finally {
    process.env = prior;
  }
}

Then(
  'the corrected private intent starts once, resumes unchanged and refuses a later edit',
  async function (this: World) {
    await intentRun(this, 'accept');
  },
);

Then(
  'an OpenAI Intent starts and resumes {string} and refuses an edit',
  async function (this: World, panel: string) {
    await intentRun(this, panel);
  },
);

Then(
  'the planning host refuses intent case {string} before start with {string}',
  async function (this: World, variant: string, reason: string) {
    assert.ok((await intentRun(this, variant)).endsWith('architect-os plan:spec: ' + reason + '\n'));
  },
);

Given('the answers of the run append to the usage journal while it runs', function (this: World) {
  this.state['usage during run'] = true;
});

Given('the usage journal cannot be read', function (this: World) {
  this.state['meter fails'] = true;
});

Then(
  'the standard error ends with the cost {string} of {int} answers, and {string} of {int} for the planning, unpriced {string}',
  function (
    this: World,
    command: string,
    answers: number,
    planning: string,
    total: number,
    unpriced: string,
  ) {
    const line = COST.exec(ran(this).stderr);
    assert.ok(line?.groups, ran(this).stderr);
    const { groups } = line;
    assert.deepEqual(
      {
        command: groups['command'],
        answers: Number(groups['answers']),
        planning: groups['planning'],
        total: Number(groups['total']),
        unpriced: groups['unpriced'],
        unreadable: groups['unreadable'],
      },
      { command, answers, planning, total, unpriced, unreadable: '0' },
    );
  },
);

Then('the standard error ends with the named cost unavailable, after the outcome', function (this: World) {
  assert.ok(ran(this).stderr.endsWith(UNAVAILABLE), ran(this).stderr);
});

Given(
  'a usage line whose model would write to the terminal is among the answers of the run',
  function (this: World) {
    this.state['usage during run'] = 'hostile';
  },
);

Then("the standard error holds no control character and no line but the host's", function (this: World) {
  const { stderr } = ran(this);
  // Only a line feed ends each line: no escape, bell or other control character reaches the terminal.
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(stderr), JSON.stringify(stderr));
  for (const line of stderr.split('\n').slice(0, -1))
    assert.ok(line.startsWith('architect-os plan:spec: '), line);
  assert.match(COST.exec(stderr)?.groups?.['unpriced'] ?? '', /^claude-haiku-5-5 x1, unknown x1$/);
});

Given('the cost of the planning is kept in the runtime, as the entry keeps it', function (this: World) {
  this.state['cost in the runtime'] = true;
});

When(
  'the operator runs plan:spec "start" for the session {string}',
  async function (this: World, session: string) {
    await inRun(this, (p) => ['start', session, p.root, p.requestFile]);
  },
);

Then(
  'plan:spec refuses with {string} alone, and writes nothing under the runtime',
  function (this: World, code: string) {
    const ctx = this.state['runtime fixture'] as { root: string };
    assert.equal(existsSync(join(ctx.root, 'state', 'spec-planning')), false);
    const r = ran(this);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, `architect-os plan:spec: ${code}\n`);
  },
);

Given(
  'the dispatcher is billed as the Claude mode of the host, as the entry makes it',
  function (this: World) {
    this.state['dispatcher from the mode'] = true;
  },
);

When(
  'the operator runs plan:spec "start" under the Claude mode {string}',
  async function (this: World, mode: string) {
    await inRun(this, (p) => ['start', SESSION, p.root, p.requestFile], { ARCHITECT_OS_CLAUDE_AUTH: mode });
  },
);

Given('the proxy recorded during the run the lines:', function (this: World, lines: string) {
  this.state['refused lines'] = lines.split('\n');
});

/** The refusal of the API when the account has no credit left, as its documentation writes the body. */
const CREDIT_REFUSAL =
  '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}';

Given(
  'the account refuses for credit every answer of the run, behind a real auth proxy whose usage journal plan:spec reads',
  async function (this: World) {
    const ctx = this.state['runtime fixture'] as { root: string };
    mkdirSync(join(ctx.root, 'state'), { recursive: true, mode: 0o700 });
    const upstream = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(400, {
          'content-type': 'application/json',
          'request-id': 'req_011CSHoEeqs5C35K2UUqR7Fy',
        });
        res.end(CREDIT_REFUSAL);
      });
    });
    await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
    // The journal the entry reads (`usageJournal` of spec.json), under the runtime root of the run.
    const journal = new StateJournal(ctx.root, '${state}/usage.jsonl');
    const proxy = await startAuthProxy({
      upstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      routes: ['^/v1/messages$'],
      betas: [],
      scheme: 'x-api-key',
      policy: { bodyFields: ['model', 'max_tokens', 'messages'], maxBodyBytes: 1024 },
      sessionToken: 'session-token',
      credential: async () => ({ accessToken: 'host-key' }),
      usageLog: journal,
    });
    this.cleanups.push(() => {
      void proxy.close();
      upstream.close();
    });
    // One answer of a session of the run: a request of 4 tokens, as the client of the session sends it.
    this.state['during run'] = () =>
      new Promise<void>((done, fail) => {
        const sent = request(
          {
            host: '127.0.0.1',
            port: proxy.port,
            path: '/v1/messages',
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-api-key': 'session-token' },
          },
          (res) => {
            res.resume();
            res.on('end', done);
          },
        );
        sent.on('error', fail);
        sent.end(
          '{"model":"claude-opus-5-5","max_tokens":4,"messages":[{"role":"user","content":"SECRET-PROMPT"}]}',
        );
      });
    this.state['meter'] = journalUsageMeter(journal);
    this.state['usage journal'] = journal;
  },
);

Then(
  'plan:spec exits with 1, prints the {string} outcome {string}, and names before the cost the line {string}',
  function (this: World, status: string, reason: string, line: string) {
    const r = ran(this);
    assert.equal(costOff(r.stderr), `architect-os plan:spec: ${line}\n`);
    notReviewed(r, status, reason);
  },
);

Then('the standard error names no refused answer', function (this: World) {
  assert.ok(!ran(this).stderr.includes('refused; the last:'), ran(this).stderr);
});

Then('the usage journal of the run holds neither the prompt nor a key', function (this: World) {
  const text = String((this.state['usage journal'] as StateJournal).read());
  for (const secret of ['SECRET-PROMPT', 'host-key', 'session-token'])
    assert.ok(!text.includes(secret), secret);
});
