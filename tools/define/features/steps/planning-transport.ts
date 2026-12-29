import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Then, type IWorld } from '@cucumber/cucumber';
import { specPlanningConfig, specHostJournal } from '@architect-os/contracts';
import { driveSpec } from '../../src/application/drive-spec.js';
import { fixture, noBatch } from './spec-host-recovery.js';
import { withPlanningSpec } from '../../src/infrastructure/prd-gen.js';
import { runHostedDefine, runSpecPlanning, type ClaudeModelDispatcher } from '../../src/planning.js';

function plugin() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-transport-')));
  const home = join(root, 'journal');
  const temporary = join(root, 'temporary');
  mkdirSync(home);
  mkdirSync(temporary);
  mkdirSync(join(root, 'mcp-server'));
  const bundle = join(root, 'mcp-server/index.js');
  copyFileSync(new URL('../fixtures/planning-server.cjs', import.meta.url), bundle);
  const account = (provider: string, model: string) => ({
    route: { provider, model },
    account: provider,
    quota: 1,
    billing: 'subscription',
  });
  const config = specPlanningConfig.parse({
    bundle_sha256: createHash('sha256').update(readFileSync(bundle)).digest('hex'),
    feature_description: 'Test a native planning turn',
    plan_step: 'delivery',
    drafter: account('openai', 'fixture-author'),
    reviewer: account('google', 'fixture-reviewer'),
  });
  return {
    root,
    home,
    temporary,
    bundle,
    config,
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

Then('the pinned planning server sees the intended request {string}', async (panel: string) => {
  const p = plugin();
  try {
    if (panel === 'with panel')
      p.config.panel_reviewer = {
        ...p.config.reviewer,
        route: { provider: 'anthropic', model: 'fixture-panel' },
      };
    await withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, async (call) => {
      for (const sequence of [1, 2]) {
        const args = { sequence };
        assert.deepEqual(JSON.parse(await call('inspect', args)), {
          client: { name: 'architect-os-planning', version: '0.1.0' },
          method: 'tools/call',
          name: 'inspect',
          args,
          cwd: p.home,
          home: p.home,
          profile: p.home,
          tmp: [p.temporary, p.temporary, p.temporary],
          skill: join(p.root, 'packages/skill/skill-config.json'),
          drafter: 'openai/fixture-author',
          reviewer: 'google/fixture-reviewer',
          verdict_cap: '9007199254740991',
          ...(panel === 'with panel' ? { panel: 'anthropic/fixture-panel' } : {}),
        });
      }
    });
    assert.equal(readFileSync(join(p.home, 'transport-closed'), 'utf8'), 'closed\n');
    assert.equal(existsSync(join(p.home, 'tools-listed')), false);
  } finally {
    p.dispose();
  }
});

Then(
  'the planning transport reads a response that repeats a text of {int} characters',
  async (characters: number) => {
    const p = plugin();
    try {
      const text = 'x'.repeat(characters);
      const answer = await withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
        call('inspect', { text }),
      );
      assert.ok((JSON.parse(answer) as { args: { text: string } }).args.text === text);
    } finally {
      p.dispose();
    }
  },
);

Then('the policy budget reply {string} leaves {string} on resume', async (kind: string, reason: string) => {
  const p = plugin();
  try {
    const { host, files } = fixture();
    const text = 'Use ISO dates.';
    const target = { target_sha256: '1'.repeat(64), commit: '2'.repeat(40) };
    const proof = {
      ...target,
      skills: [{ name: 'date', sha256: createHash('sha256').update(text).digest('hex') }],
    };
    if (kind !== 'ordinary request')
      p.config.policy_source = { path: join(p.root, 'target.json'), worktree: p.root, proof };
    host.readPolicy = () => ({ proof, snapshot: { ...target, skills: [{ name: 'date', text }] } });
    const message = 'Private producer detail.';
    const code = kind === 'other refusal' ? 'plan_models_unavailable' : 'plan_policy_too_large';
    const error = kind === 'missing message' ? { code } : { code, message };
    const body = kind === 'run allocated' ? { run_id: 'run_one', error } : { error };
    const part = { type: 'text', text: kind === 'plain text' ? code : JSON.stringify(body) };
    const response = {
      isError: kind !== 'non-error',
      content: kind === 'two parts' ? [part, part] : [part],
      ...(kind === 'structured' && { structuredContent: { run_id: 'run_one' } }),
    };
    const source = readFileSync(p.bundle, 'utf8')
      .replace('accepted_intent_v1:', "policy_skills: { type: 'object' }, accepted_intent_v1:")
      .replace('result = { content: [text] };', 'result = ' + JSON.stringify(response) + ';');
    writeFileSync(p.bundle, source);
    p.config.bundle_sha256 = createHash('sha256').update(source).digest('hex');
    const exact = 'SPEC_POLICY_TOO_LARGE: reduce the declared policy and start a new session';
    if (kind === 'other tool') {
      await assert.rejects(
        withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
          call('get_pipeline_state', {}),
        ),
        { message: 'SPEC_TOOL_REFUSED: get_pipeline_state' },
      );
      return;
    }
    const first =
      kind === 'exact'
        ? exact
        : kind === 'non-error'
          ? 'SPEC_POLICY_ACK_MISMATCH'
          : 'SPEC_TOOL_REFUSED: start_pipeline';
    await assert.rejects(
      withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call, checkStartup) =>
        driveSpec({ ...host, call, checkStartup }, p.config, false),
      ),
      { message: first },
    );
    const state = specHostJournal.parse(host.load());
    assert.equal(state.run_id, undefined);
    assert.deepEqual(state.history, []);
    assert.equal(state.start_refusal, kind === 'exact' ? code : undefined);
    assert.ok(!JSON.stringify(state).includes(message));
    assert.equal(readFileSync(join(p.home, 'spec-started'), 'utf8').trim().split('\n').length, 1);
    // Cold replay without the original transport. No authorization, model or second start is available.
    host.readPolicy = () => assert.fail('reopened the target on a terminal refusal');
    if (kind !== 'exact')
      host.readPolicy = () => ({ proof, snapshot: { ...target, skills: [{ name: 'date', text }] } });
    await assert.rejects(driveSpec(host, p.config, true), {
      message: reason === 'known' ? exact : 'SPEC_START_OUTCOME_UNKNOWN',
    });
    assert.equal(files.size, 0);
    if (kind === 'exact') {
      for (const patch of [
        { run_id: 'run_1' },
        { terminal: { define_sha256: 'a'.repeat(64), reviewed_plan_sha256: 'b'.repeat(64) } },
        { history: [{}] },
      ]) {
        await assert.rejects(
          driveSpec({ ...host, load: () => Object.assign({}, state, patch) }, p.config, true),
          { message: 'SPEC_POLICY_JOURNAL_MISMATCH' },
        );
      }
    }
    if (kind === 'ordinary request') {
      host.save({ ...state, start_refusal: 'plan_policy_too_large' });
      await assert.rejects(driveSpec(host, p.config, true), { message: 'SPEC_POLICY_JOURNAL_MISMATCH' });
    }
  } finally {
    p.dispose();
  }
});

Then('the planning transport refuses the {string} response', async (reply: string) => {
  const p = plugin();
  try {
    await assert.rejects(
      withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) => call(reply, {})),
      { message: 'SPEC_TOOL_REFUSED: ' + reply },
    );
    assert.equal(readFileSync(join(p.home, 'transport-closed'), 'utf8'), 'closed\n');
  } finally {
    p.dispose();
  }
});

Then('the planning transport refuses a {string} bundle before running it', async (bundle: string) => {
  const p = plugin();
  try {
    if (bundle === 'substituted') p.config.bundle_sha256 = '0'.repeat(64);
    else {
      renameSync(p.bundle, join(p.root, 'other.js'));
      symlinkSync(join(p.root, 'other.js'), p.bundle);
    }
    await assert.rejects(
      withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
        call('inspect', {}),
      ),
      { message: 'SPEC_BUNDLE_MISMATCH' },
    );
    assert.equal(
      await withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, async () => 'offline'),
      'offline',
    );
  } finally {
    p.dispose();
  }
});

Then(
  'native planning validates admission, routes the subscription turn and releases the session',
  async function () {
    const ctx = this.state['runtime fixture'] as { root: string; env: Record<string, string> };
    mkdirSync(join(ctx.root, 'state'), { mode: 0o700 });
    const prior = process.env;
    const p = plugin();
    const calls: string[] = [];
    const model: ClaudeModelDispatcher = {
      billing: 'subscription',
      async authorize(account) {
        assert.deepEqual(account, p.config.drafter);
        calls.push('authorize');
        return true;
      },
      async invoke(inv, account) {
        assert.deepEqual(account, p.config.drafter);
        assert.equal(inv.prompt, 'Write a proposal');
        calls.push('invoke');
        return {
          account: account.account,
          billing: account.billing,
          route: account.route,
          text: 'checked',
          session_id: 'session-1',
        };
      },
    };
    const session = 'A1_test-2';
    const run = (id: string, resume = false, answer?: unknown) =>
      runSpecPlanning(process.execPath, p.root, id, p.config, model, resume, answer);
    try {
      process.env = { ...prior, ...ctx.env, ARCHITECT_OS_ADMISSION_BINDING: '' };
      await assert.rejects(run(session), { message: 'RUNTIME_ENTRY_REQUIRED' });
      process.env = { ...prior, ...ctx.env };
      for (const id of ['!valid', 'valid!', '_initial', 'A/../B'])
        await assert.rejects(run(id), { message: 'SPEC_SESSION_INVALID' });
      await assert.rejects(run(session, false, null), { name: 'ZodError' });
      const directory = join(ctx.root, 'state/spec-planning', session);
      assert.equal(existsSync(directory), false);
      await assert.doesNotReject(async () => {
        assert.deepEqual(await run(session), {
          status: 'needs_attention',
          run_id: 'run_fixture_native',
          action: {
            kind: 'done',
            summary: '',
            outcome: { status: 'needs_attention', reasons: ['fixture complete'] },
          },
        });
      });
      assert.deepEqual(calls, ['authorize', 'invoke']);
      assert.equal(JSON.parse(readFileSync(join(directory, 'spec-started'), 'utf8')).cortex_enabled, false);
      const result = JSON.parse(readFileSync(join(directory, 'submitted.ndjson'), 'utf8'));
      assert.deepEqual(result.responses, [
        {
          invocation_id: 'first',
          raw_text: 'checked',
          model_receipt: { ...p.config.drafter.route, session_id: 'session-1' },
        },
      ]);
      assert.ok(existsSync(join(directory, '.lease-1.done')));
      await assert.rejects(run(session), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
      assert.ok(existsSync(join(directory, '.lease-2.done')));
    } finally {
      process.env = prior;
      p.dispose();
    }
  },
);

Then('the planning transport starts a pinned bundle that exits and reports no tool answer', async () => {
  const p = plugin();
  try {
    writeFileSync(
      p.bundle,
      `require('node:fs').writeFileSync(${JSON.stringify(join(p.root, 'started'))}, 'started\\n');\nprocess.exit(1);\n`,
    );
    p.config.bundle_sha256 = createHash('sha256').update(readFileSync(p.bundle)).digest('hex');
    await assert.rejects(
      withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
        call('inspect', {}),
      ),
      (error: unknown) => error instanceof Error && !error.message.startsWith('SPEC_'),
    );
    assert.equal(readFileSync(join(p.root, 'started'), 'utf8'), 'started\n');
  } finally {
    p.dispose();
  }
});

Then(
  'the planning transport refuses a producer missing {string} before starting its pipeline',
  async (projection: string) => {
    const p = plugin();
    try {
      const edited = readFileSync(p.bundle, 'utf8').replace(
        "'" + projection + "'",
        "'implementation_review_v1'",
      );
      writeFileSync(p.bundle, edited);
      p.config.bundle_sha256 = createHash('sha256').update(edited).digest('hex');
      await assert.rejects(
        withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
          call('start_pipeline', {}),
        ),
        { message: 'SPEC_REVIEWED_PROJECTION_UNAVAILABLE' },
      );
      assert.equal(existsSync(join(p.home, 'spec-started')), false);
    } finally {
      p.dispose();
    }
  },
);

Then('the planning transport refuses a producer that cannot disable Cortex', async () => {
  const p = plugin();
  try {
    const edited = readFileSync(p.bundle, 'utf8').replace('cortex_enabled:', 'unknown_field:');
    writeFileSync(p.bundle, edited);
    p.config.bundle_sha256 = createHash('sha256').update(edited).digest('hex');
    await assert.rejects(
      withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
        call('start_pipeline', { cortex_enabled: false }),
      ),
      { message: 'SPEC_OPTIONAL_CORTEX_UNAVAILABLE' },
    );
    assert.equal(existsSync(join(p.home, 'spec-started')), false);
  } finally {
    p.dispose();
  }
});

const badMetadata = {
  'absent projection tool': { search: "name: 'get_pipeline_state'", replacement: "name: 'other_state'" },
  'absent projection properties': { projection: {} },
  'absent format': { projection: { properties: {} } },
  'null format': { projection: { properties: { format: null } }, sdkField: 'format' },
  'scalar format': { projection: { properties: { format: 'string' } }, sdkField: 'format' },
  'format without enum': { projection: { properties: { format: {} } } },
  'scalar enum': { projection: { properties: { format: { enum: 'reviewed_plan_v1' } } } },
  'absent start tool': { search: "name: 'start_pipeline'", replacement: "name: 'other_start'", cortex: true },
  'absent start properties': { start: {}, cortex: true },
  'null Cortex schema': { start: { properties: { cortex_enabled: null } }, sdkField: 'cortex_enabled' },
  'scalar Cortex schema': {
    start: { properties: { cortex_enabled: 'boolean' } },
    sdkField: 'cortex_enabled',
  },
  'Cortex schema without type': { start: { properties: { cortex_enabled: {} } }, cortex: true },
  'wrong Cortex type': { start: { properties: { cortex_enabled: { type: 'string' } } }, cortex: true },
};

Then(
  'the planning transport refuses {string} without starting the producer pipeline',
  async (name: string) => {
    assert.ok(Object.hasOwn(badMetadata, name));
    const variant = badMetadata[name as keyof typeof badMetadata];
    const p = plugin();
    try {
      let source = readFileSync(p.bundle, 'utf8');
      if ('search' in variant) source = source.replace(variant.search, variant.replacement);
      else {
        const key = 'projection' in variant ? 'projection' : 'start';
        const value = 'projection' in variant ? variant.projection : variant.start;
        source = source.replace(
          `inputSchema: schemas.${key}`,
          'inputSchema: ' + JSON.stringify({ type: 'object', ...value }),
        );
      }
      writeFileSync(p.bundle, source);
      p.config.bundle_sha256 = createHash('sha256').update(source).digest('hex');
      await assert.rejects(
        withPlanningSpec(process.execPath, p.root, p.home, p.temporary, p.config, (call) =>
          call('start_pipeline', { cortex_enabled: false }),
        ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          if ('sdkField' in variant) {
            const [issue] = JSON.parse(error.message);
            assert.deepEqual(issue.path.slice(-3), ['inputSchema', 'properties', variant.sdkField]);
          } else
            assert.equal(
              error.message,
              'cortex' in variant
                ? 'SPEC_OPTIONAL_CORTEX_UNAVAILABLE'
                : 'SPEC_REVIEWED_PROJECTION_UNAVAILABLE',
            );
          return true;
        },
      );
      assert.equal(existsSync(join(p.home, 'tools-listed')), true);
      assert.equal(existsSync(join(p.home, 'spec-started')), false);
    } finally {
      p.dispose();
    }
  },
);

export type PlanningWorld = IWorld & { state: Record<string, unknown> };

export async function withStartupFixture(
  context: PlanningWorld,
  test: (
    fixture: ReturnType<typeof plugin>,
    sessionDirectory: string,
    run: (resume?: boolean) => Promise<unknown>,
    model: ClaudeModelDispatcher,
  ) => Promise<void>,
) {
  const ctx = context.state['runtime fixture'] as { root: string; env: Record<string, string> };
  mkdirSync(join(ctx.root, 'state'), { mode: 0o700 });
  const prior = process.env;
  const p = plugin();
  const session = 'startup-check';
  const dispatches: string[] = [];
  const model: ClaudeModelDispatcher = {
    billing: 'subscription',
    async authorize() {
      dispatches.push('authorize');
      return false;
    },
    async invoke() {
      dispatches.push('invoke');
      throw Error('UNEXPECTED_INVOKE');
    },
  };
  try {
    process.env = { ...prior, ...ctx.env };
    await test(
      p,
      join(ctx.root, 'state/spec-planning', session),
      (resume = false) => runSpecPlanning(process.execPath, p.root, session, p.config, model, resume),
      model,
    );
    assert.deepEqual(dispatches, []);
  } finally {
    process.env = prior;
    p.dispose();
  }
}

Then(
  'native planning saves the grant reservation before invoking its single-use turn',
  async function (this: PlanningWorld) {
    await withStartupFixture(this, async (p, directory, run, dispatcher) => {
      const account = 'openai-api-grant';
      const billing = 'api-grant' as const;
      p.config.drafter = { ...p.config.drafter, account, billing };
      p.config.reviewer = {
        ...p.config.reviewer,
        route: { provider: 'openai', model: 'judge' },
        account,
        billing,
      };
      Object.assign(dispatcher, { billing });
      dispatcher.authorize = async (found) => {
        assert.deepEqual(found, p.config.drafter);
        return true;
      };
      const calls: string[] = [];
      dispatcher.reserveBatch = async function (turns) {
        assert.equal(this, dispatcher);
        assert.equal(turns.length, 1);
        assert.deepEqual(turns[0]!.account, p.config.drafter);
        assert.equal(turns[0]!.invocation.prompt, 'Write a proposal');
        calls.push('reserve');
        return [
          async () => {
            calls.push('invoke');
            return {
              account,
              billing,
              route: p.config.drafter.route,
              text: 'observed',
              session_id: 'resp_author',
            };
          },
        ];
      };
      await run();
      assert.deepEqual(calls, ['reserve', 'invoke']);
      const result = JSON.parse(readFileSync(join(directory, 'submitted.ndjson'), 'utf8'));
      assert.deepEqual(result.responses, [
        {
          invocation_id: 'first',
          raw_text: 'observed',
          model_receipt: { ...p.config.drafter.route, session_id: 'resp_author' },
        },
      ]);
    });
  },
);

/** The hosted legacy Intent selects Anthropic; mixed-route fixtures remain local transport cases. */
export function withHostedStartupFixture(
  context: PlanningWorld,
  test: Parameters<typeof withStartupFixture>[1],
) {
  return withStartupFixture(context, async (p, directory, run, model) => {
    p.config.drafter = {
      ...p.config.drafter,
      account: 'anthropic',
      route: { ...p.config.drafter.route, provider: 'anthropic' },
    };
    p.config.reviewer = {
      ...p.config.reviewer,
      account: 'anthropic',
      route: { ...p.config.reviewer.route, provider: 'anthropic' },
    };
    await test(p, directory, run, model);
  });
}

export function replacePinnedFixture(fixture: ReturnType<typeof plugin>, source: string) {
  writeFileSync(fixture.bundle, source);
  fixture.config.bundle_sha256 = createHash('sha256').update(source).digest('hex');
}

async function exerciseHosted(context: PlanningWorld, change?: string, code?: string) {
  await withHostedStartupFixture(context, async (p, directory, _run, model) => {
    const feature =
      '# Intent: Read a file\n\nAuthor: Team\nStatus: ready\n\n## Problem\n\nUnclear.\n\n## Proposed outcome\n\nLire été.\n\n## Affected users and systems\n\nReaders.\n\n## Constraints\n\nLow.';
    const source = '<!-- note -->\n' + feature + '  \n';
    const digest = (text: string) => createHash('sha256').update(text).digest('hex');
    const accepted = { source_sha256: digest(source), feature_sha256: digest(feature) };
    const decision = { step: 'guide-reader', execution_sha: 'a'.repeat(40), accepted };
    let bytes: Buffer | undefined = Buffer.from(source);
    let fixture = readFileSync(p.bundle, 'utf8');
    if (change === 'unsafe step') decision.step = '../other';
    if (change === 'branch ref') decision.execution_sha = 'step/guide-reader';
    if (change === 'short commit') decision.execution_sha = 'a'.repeat(39);
    if (change === 'prefix before commit') decision.execution_sha = 'g' + decision.execution_sha;
    if (change === 'suffix after commit') decision.execution_sha += 'g';
    if (change === 'nonhex commit') decision.execution_sha = 'g'.repeat(40);
    if (change === 'missing blob') bytes = undefined;
    if (change === 'other blob above 64 KiB') bytes = Buffer.alloc(65_537);
    if (change === 'invalid UTF-8') bytes = Buffer.from([255]);
    if (change === 'changed comment') bytes = Buffer.from(source.replace('note', 'changed'));
    if (change === 'changed projection') accepted.feature_sha256 = digest(feature + '\n');
    if (change === 'wrong drafter billing') p.config.drafter.billing = 'api-key';
    if (change === 'wrong reviewer billing') p.config.reviewer.billing = 'api-key';
    if (change === 'wrong panel billing')
      p.config.panel_reviewer = {
        ...p.config.reviewer,
        route: { provider: 'anthropic', model: 'panel' },
        billing: 'api-key',
      };
    if (change === 'missing Define stage') fixture = fixture.replace('planning_stage:', 'other:');
    if (change === 'different stage') fixture = fixture.replace("const: 'define'", "const: 'plan'");
    if (change === 'no independent review') fixture = fixture.replace("'define_review_v1'", "'other'");
    if (!change) fixture = fixture.replace("'reviewed_plan_v1'", "'other'");
    replacePinnedFixture(p, fixture);
    p.config.prd_context = 'feature';
    const reads: unknown[] = [];
    const reader = {
      async file(...args: [string, string]) {
        reads.push(args);
        return bytes;
      },
    };
    const session = change === 'unsafe session' ? '../other' : 'startup-check';
    const run = () => runHostedDefine(process.execPath, p.root, session, decision, reader, p.config, model);
    if (code) {
      const observed = await run().catch((error: unknown) => error);
      assert.ok(observed instanceof Error);
      assert.equal(observed.message, code);
      assert.equal(existsSync(join(directory, 'spec-started')), false);
      assert.equal(existsSync(join(directory, '.host.json')), false);
      if (code === 'SPEC_INTENT_CHANGED') assert.equal(existsSync(join(directory, 'tools-listed')), false);
      if (code === 'SPEC_DECISION_INVALID') assert.deepEqual(reads, []);
      return;
    }
    const outcome = await run().catch((error: unknown) => error);
    assert.deepEqual(outcome, {
      status: 'needs_attention',
      activity: noBatch,
      run_id: 'run_fixture_native',
      action: {
        kind: 'done',
        summary: '',
        outcome: { status: 'needs_attention', reasons: ['fixture complete'] },
      },
    });
    assert.deepEqual(reads, [['a'.repeat(40), 'steps/_review/guide-reader/intent.md']]);
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'spec-started'), 'utf8')), {
      accepted_intent_v1: accepted,
      feature_description: feature,
      plan_step: 'guide-reader',
      planning_stage: 'define',
      prd_context: 'feature',
      cortex_enabled: false,
    });
    assert.equal(readFileSync(join(directory, '.merged-intent.md'), 'utf8'), source);
    assert.ok(existsSync(join(directory, '.lease-1.done')));
    await assert.rejects(run(), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
  });
}

Then<PlanningWorld>(
  'hosted planning reads the selected merge and stops at its independent review',
  async function () {
    await exerciseHosted(this);
  },
);
Then<PlanningWorld>(
  'hosted planning refuses {string} with {string} before starting Spec',
  async function (change: string, code: string) {
    await exerciseHosted(this, change, code);
  },
);

Then<PlanningWorld>(
  'native planning can retry the same fresh session after a startup preflight refusal',
  async function () {
    await withStartupFixture(this, async (p, directory, run) => {
      const fixture = readFileSync(p.bundle, 'utf8');
      replacePinnedFixture(p, fixture.replace("'reviewed_plan_v1'", "'implementation_review_v1'"));
      await assert.rejects(run(), { message: 'SPEC_REVIEWED_PROJECTION_UNAVAILABLE' });
      assert.equal(existsSync(join(directory, 'spec-started')), false);
      assert.equal(existsSync(join(directory, '.host.json')), false);
      assert.ok(existsSync(join(directory, '.lease-1.done')));

      // The repaired producer emits an immediate needs-attention outcome without a model turn.
      replacePinnedFixture(
        p,
        fixture.replace(
          "{ kind: 'spawn_subagents', purpose: 'draft', batch_id: 'batch', invocations: [invocation] }",
          "{ kind: 'done', summary: '', outcome: { status: 'needs_attention', reasons: ['fixture complete'] } }",
        ),
      );
      assert.deepEqual(await run(), {
        status: 'needs_attention',
        run_id: 'run_fixture_native',
        action: {
          kind: 'done',
          summary: '',
          outcome: { status: 'needs_attention', reasons: ['fixture complete'] },
        },
      });
      assert.equal(readFileSync(join(directory, 'tools-listed'), 'utf8'), 'listed\nlisted\n');
      assert.equal(JSON.parse(readFileSync(join(directory, 'spec-started'), 'utf8')).cortex_enabled, false);
    });
  },
);

Then<PlanningWorld>(
  'native planning records the start intent before sending the request and refuses to replay it',
  async function () {
    await withStartupFixture(this, async (p, directory, run) => {
      replacePinnedFixture(
        p,
        readFileSync(p.bundle, 'utf8').replace(
          '          body = { run_id };',
          "          appendFileSync('intent-at-start', require('node:fs').readFileSync('.host.json'));\n          process.exit(0);",
        ),
      );
      await assert.rejects(run(), /Connection closed/);
      const intent = readFileSync(join(directory, 'intent-at-start'), 'utf8');
      assert.equal(intent, readFileSync(join(directory, '.host.json'), 'utf8'));
      assert.equal(JSON.parse(intent).run_id, undefined);
      const start = readFileSync(join(directory, 'spec-started'), 'utf8');
      assert.equal(JSON.parse(start).cortex_enabled, false);

      await assert.rejects(run(true), { message: 'SPEC_START_OUTCOME_UNKNOWN' });
      await assert.rejects(run(), { message: 'SPEC_RUN_JOURNAL_MISMATCH' });
      assert.equal(readFileSync(join(directory, 'spec-started'), 'utf8'), start);
      assert.equal(readFileSync(join(directory, 'tools-listed'), 'utf8'), 'listed\n');
    });
  },
);
