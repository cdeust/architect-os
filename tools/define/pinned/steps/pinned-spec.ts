// The owner's scenarios of the gates against the pinned Spec bundle (spec-gates.feature, journal §333). The host is the
// real one, from the entry of `npm run plan:spec` down to Spec's stdio transport and the gate adapter of the work
// branch; only the model turns are canned, answered from the description Spec gives each request (`cannedReply`).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { mock } from 'node:test';
import { Given, Then, When, type DataTable, type IWorld } from '@cucumber/cucumber';
import type { SpecAccount, SpecInvocation } from '@architect-os/contracts';
import { runPlanSpec } from '../../src/plan-spec.js';
import { planningDirectory } from '../../src/planning.js';
import { gitInFixture } from '../../../../packages/sandbox/features/git-fixture.js';
import { recordedUsage } from '../../src/infrastructure/in-memory-usage-meter.js';
import { recordedCosts } from '../../src/infrastructure/in-memory-cost-ledger.js';
import { loadPricing } from '../../src/infrastructure/pricing.js';
import { planningStageGate } from '../../src/infrastructure/stage-gates.js';

type World = IWorld & { state: Record<string, unknown>; cleanups: Array<() => void> };
interface Run {
  code: number;
  stdout: string;
  stderr: string;
  session: string;
}

const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
/** Git on the scenario's repository, its output as written; `line` drops the line feed that ends it. */
const gitRaw = (cwd: string, ...args: string[]) =>
  gitInFixture(cwd, ['-c', 'user.name=Owner', '-c', 'user.email=owner@example.invalid', ...args]);
const git = (cwd: string, ...args: string[]) => gitRaw(cwd, ...args).trimEnd();

const SECTIONS: Record<string, string> = {
  Overview:
    'The page heading is hard to tell apart from the body text. Readers need the main heading to stand out. ' +
    'Success: the h1 element of the page renders in bold.',
  Requirements:
    '- FR-001: The h1 element of the page renders with font-weight bold. Source: user-request, clarification:1:1.\n\n' +
    'Other heading elements keep their current weight.',
  'Acceptance Criteria':
    '- AC-001: Given the page is rendered, when the h1 element is inspected, then its computed font-weight is 700 (FR-001).',
  'Testing Strategy':
    '| Test name | Tests AC-XXX or FR-XXX | Type (unit/integration/e2e) | Status |\n| --- | --- | --- | --- |\n' +
    '| h1 renders bold | AC-001, FR-001 | integration | planned |',
};

/** The canned answer of a model turn of Spec, chosen by the description Spec gives the request. */
function cannedReply({ description, prompt }: SpecInvocation): string {
  const json = (value: unknown) => JSON.stringify(value);
  if (description.startsWith('Preflight')) return 'ready';
  if (description.startsWith('Compose clarification question'))
    return json({
      question: 'Which element holds the heading?',
      options: ['The h1 element', 'Any heading element'],
      rationale: 'It fixes the scope of the change.',
    });
  const section = /^Draft section: (.+)$/.exec(description)?.[1];
  if (section !== undefined && SECTIONS[section] !== undefined)
    return `## ${section}\n\n${SECTIONS[section]}\n`;
  if (description.startsWith('Generate JIRA tickets'))
    return json({
      tickets: [
        {
          id: 'TICKET-001',
          title: 'Render the h1 in bold',
          description: 'Set the font weight of the h1 element to bold.',
          acceptance_ids: ['AC-001'],
          story_points: 2,
          depends_on: [],
          source: 'FR-001',
          phase: 1,
          epic: 'Delivery',
        },
      ],
    });
  if (prompt.includes('Return one JSON object with keys scope_creep and missing_edge_case'))
    return json({
      scope_creep: { status: 'clear', citations: [] },
      missing_edge_case: { status: 'clear', citations: [] },
    });
  const judged = /^Judge ((?:FR|AC)-\d{3}) /.exec(description)?.[1];
  if (judged !== undefined)
    return json([
      {
        claim_id: judged,
        verdict: 'PASS',
        rationale: `${judged} is traced to the operator's answer on the h1 element and is checked by inspection.`,
        caveats: [],
        confidence: 0.8,
      },
    ]);
  if (description === 'Draft the implementation plan')
    return json({
      step: 'heading',
      objective: 'Render the h1 element of the page in bold.',
      verification:
        'AC-001: render the page and check that the computed font-weight of the h1 element is 700.',
      acceptance_ids: ['AC-001'],
      files: ['src/page.css'],
      risks: ['Another rule of the stylesheet could override the weight of the h1 element.'],
    });
  if (description === 'Review the drafted implementation plan')
    return json({
      plan_sha256: /"plan_sha256":"([0-9a-f]{64})"/.exec(prompt)![1],
      status: 'clear',
      findings: [],
    });
  throw Error(`no canned reply for the request "${description}"`);
}

/** The home of the scenario: the host authority, where the issuer seals the receipts of the gates, lives under it. */
function scenarioHome(world: World): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'aos-pinned-home-')));
  const user = os.userInfo();
  const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: home }));
  syncBuiltinESMExports();
  world.cleanups.push(() => {
    info.mock.restore();
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}

Given(
  'the staged Spec root of ARCHITECT_OS_SPEC_ROOT, whose server has the SHA-256 {string}',
  function (this: World, pinned: string) {
    const root = process.env.ARCHITECT_OS_SPEC_ROOT;
    assert.ok(root, 'ARCHITECT_OS_SPEC_ROOT names the root staged by docs/define.md (Pin the Spec producer)');
    assert.equal(sha256(readFileSync(join(root, 'mcp-server/index.js'))), pinned);
    this.state['spec root'] = root;
    this.state['bundle'] = pinned;
  },
);

Given(
  'a new repository whose worktree is on the work branch {string}',
  function (this: World, branch: string) {
    const top = realpathSync(mkdtempSync(join(tmpdir(), 'aos-pinned-repo-')));
    this.cleanups.push(() => rmSync(top, { recursive: true, force: true }));
    git(top, 'init', '-q');
    git(top, 'commit', '-q', '--allow-empty', '-m', 'Base');
    const worktree = join(top, '.claude/worktrees/w');
    git(top, 'worktree', 'add', '-q', '-b', branch, worktree);
    this.state['worktree'] = worktree;
    this.state['base'] = git(worktree, 'rev-parse', 'HEAD');
    this.state['home'] = scenarioHome(this);
  },
);

/**
 * A terminal on both ends that types each line once the host has asked, and keeps what it shows, echo included. Asked
 * once no line is left, the operator closes the input; `redirected` is an input and an error output that are no terminal.
 */
function scriptedTerminal(lines: string[], redirected = false) {
  const stdin = Object.assign(new PassThrough(), { isTTY: !redirected });
  const left = [...lines];
  let written = '';
  const stderr = {
    isTTY: !redirected,
    write(text: string) {
      written += text;
      if (!/:\s*$/.test(text)) return true;
      const next = left.shift();
      // A terminal echoes the line typed, so what follows the prompt starts on its own line.
      setImmediate(() => {
        if (next === undefined) return void stdin.end();
        written += next + '\n';
        stdin.write(next + '\n');
      });
      return true;
    },
  };
  return { stdin, stderr, written: () => written, left };
}

/** The scripted dispatcher: each answer recorded as the proxy of `spec.json` would append it to the usage journal. */
function cannedDispatcher(usage: ReturnType<typeof recordedUsage>) {
  return {
    billing: 'subscription' as const,
    authorize: async (account: SpecAccount) => account.route.provider === 'anthropic',
    async invoke(invocation: SpecInvocation, account: SpecAccount) {
      const text = cannedReply(invocation);
      usage.append(json200(invocation.model));
      return {
        text,
        route: invocation.model_route,
        account: account.account,
        billing: 'subscription' as const,
        session_id: randomBytes(4).toString('hex'),
      };
    },
  };
}
const json200 = (model: string) =>
  JSON.stringify({ status: 200, model, input_tokens: 1000, output_tokens: 200 });

/** The request of the scenario, private, and the session it is planned in. */
function planningRequest(world: World, feature: string): void {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-pinned-request-')));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const account = (model: string) => ({
    route: { provider: 'anthropic', model },
    account: 'anthropic',
    quota: 40,
    billing: 'subscription',
  });
  const request = join(folder, 'request.json');
  writeFileSync(
    request,
    JSON.stringify({
      bundle_sha256: world.state['bundle'],
      feature_description: feature,
      plan_step: 'heading',
      request_size: 'tiny',
      session_limit_seconds: 600,
      verdict_cap: 30,
      drafter: account('claude-fable-5-2'),
      reviewer: account('claude-opus-5-5'),
      panel_reviewer: account('claude-sonnet-5-5'),
    }),
    { mode: 0o600 },
  );
  const session = 'pinned-' + randomBytes(4).toString('hex');
  world.cleanups.push(() => rmSync(planningDirectory(session), { recursive: true, force: true }));
  world.state['request'] = { folder, request, session };
}

/** `plan:spec <mode>` of the scenario's session, from its worktree, at `terminal`. */
async function planSpec(
  world: World,
  mode: 'start' | 'resume',
  terminal: ReturnType<typeof scriptedTerminal>,
) {
  const { folder, request, session } = world.state['request'] as Record<string, string>;
  const worktree = world.state['worktree'] as string;
  const usage = recordedUsage();
  let stdout = '';
  const code = await runPlanSpec(
    {
      argv: [process.execPath, 'plan-spec', mode, session!, world.state['spec root'] as string, request!],
      execPath: process.execPath,
      stdin: terminal.stdin,
      stderr: terminal.stderr,
      stdout: { write: (text: string) => (stdout += text) },
    },
    {
      dispatcher: () => cannedDispatcher(usage),
      meter: usage,
      pricing: loadPricing(),
      ledger: () => recordedCosts(),
      stages: () => planningStageGate({ INIT_CWD: worktree }, folder!),
    },
  );
  assert.deepEqual(terminal.left, [], 'every typed line was asked for');
  world.state['run'] = { code, stdout, stderr: terminal.written(), session: session! } satisfies Run;
}

When(
  'the operator starts plan:spec for {string} from that worktree, typing at each prompt:',
  async function (this: World, feature: string, prompts: DataTable) {
    planningRequest(this, feature);
    await planSpec(this, 'start', scriptedTerminal(prompts.hashes().map(({ line }) => line!)));
  },
);

When(
  'the operator starts plan:spec for {string} from that worktree, typing at each prompt, then closes the input at the next:',
  async function (this: World, feature: string, prompts: DataTable) {
    planningRequest(this, feature);
    await planSpec(this, 'start', scriptedTerminal(prompts.hashes().map(({ line }) => line!)));
    this.state['history'] = journal(this).history;
  },
);

Then('the start refuses with {string} and exit 2', function (this: World, code: string) {
  assert.equal(run(this).code, 2, run(this).stderr);
  assert.equal(run(this).stdout, '');
  assert.ok(run(this).stderr.includes(code), run(this).stderr);
});

When('the operator resumes that session with no terminal', async function (this: World) {
  await planSpec(this, 'resume', scriptedTerminal([], true));
});

Then(
  'the resume refuses with {string} and exit 2, and the journal of the session is as the start left it',
  function (this: World, code: string) {
    assert.equal(run(this).code, 2, run(this).stderr);
    assert.equal(run(this).stdout, '');
    assert.ok(run(this).stderr.includes(code), run(this).stderr);
    assert.deepEqual(journal(this).history, this.state['history']);
  },
);

const run = (world: World) => world.state['run'] as Run;
const outcome = (world: World) => JSON.parse(run(world).stdout.trim().split('\n').at(-1)!);
const journal = (world: World) =>
  JSON.parse(readFileSync(join(planningDirectory(run(world).session), '.host.json'), 'utf8'));

Then(
  'the pinned run exits with {int} and prints the {string} outcome',
  function (this: World, code: number, status: string) {
    assert.equal(run(this).code, code, run(this).stderr);
    assert.equal(outcome(this).status, status);
  },
);

Then(
  'the pinned run exits with {int} and prints the {string} outcome {string}',
  function (this: World, code: number, status: string, reason: string) {
    assert.equal(run(this).code, code, run(this).stderr);
    assert.equal(outcome(this).status, status);
    assert.equal(outcome(this).action.reason, reason);
  },
);

Then('the terminal showed the specification before asking {string}', function (this: World, prompt: string) {
  const shown = run(this).stderr;
  const at = shown.indexOf(prompt);
  assert.ok(at > 0, shown);
  const page = shown.slice(shown.lastIndexOf('# Specification: `heading`', at), at);
  assert.match(page, /^# Specification: `heading`/);
  for (const text of ['`FR-001`', '`AC-001` (proves `FR-001`)', '`TICKET-001`'])
    assert.ok(page.includes(text), text);
});

Then(
  'Spec was answered {string} to its question {string}',
  function (this: World, answer: string, question: string) {
    const answered = (journal(this).history as { result?: { question_id?: string; selected?: string[] } }[])
      .map(({ result }) => result)
      .filter((result) => result?.question_id === question);
    assert.deepEqual(
      answered.map((result) => result!.selected),
      [[answer]],
    );
  },
);

Then('the work branch holds after its base the commits {string}', function (this: World, subjects: string) {
  assertCommits(this, [subjects]);
});
Then(
  'the work branch holds after its base the commits {string}, {string}',
  function (this: World, first: string, second: string) {
    assertCommits(this, [first, second]);
  },
);
function assertCommits(world: World, subjects: string[]) {
  const worktree = world.state['worktree'] as string;
  const log = git(worktree, 'log', '--reverse', '--format=%s', `${world.state['base'] as string}..HEAD`);
  assert.deepEqual(log.split('\n'), subjects);
}

Then(
  'each commit of a gate has its receipt in the host authority, with the digest of the file it commits',
  function (this: World) {
    const worktree = this.state['worktree'] as string;
    const authority = join(this.state['home'] as string, '.config/architect-os/step-admission');
    const commits = git(worktree, 'rev-list', '--reverse', `${this.state['base'] as string}..HEAD`).split(
      '\n',
    );
    assert.deepEqual(readdirSync(authority).sort(), commits.map((commit) => `stage.${commit}.json`).sort());
    for (const [at, commit] of commits.entries()) {
      const stage = (['intent', 'spec'] as const)[at]!;
      const file = `steps/heading/${stage}.md`;
      assert.equal(git(worktree, 'show', '--format=', '--name-only', commit), file);
      assert.deepEqual(JSON.parse(readFileSync(join(authority, `stage.${commit}.json`), 'utf8')), {
        version: 1,
        series: 'heading',
        stage,
        sha256: sha256(gitRaw(worktree, 'show', `${commit}:${file}`)),
        commit,
      });
    }
  },
);

Then(
  'the journal keeps the answer {string} with the digest of the Define read during the pause, which define.json and the reviewed Plan carry, and that of the specification committed',
  function (this: World, answer: string) {
    const directory = planningDirectory(run(this).session);
    const define = sha256(readFileSync(join(directory, 'define.json')));
    const reviewed = JSON.parse(readFileSync(join(directory, 'reviewed-plan.json'), 'utf8'));
    const worktree = this.state['worktree'] as string;
    const spec = sha256(gitRaw(worktree, 'show', 'HEAD:steps/heading/spec.md'));
    assert.deepEqual(journal(this).define_acceptance, { answer, define_sha256: define, spec_sha256: spec });
    assert.equal(reviewed.reviewed_plan.define_sha256, define);
  },
);

Then('the standard error ends with the cost of {int} answers', function (this: World, answers: number) {
  const last = run(this).stderr.trimEnd().split('\n').at(-1)!;
  assert.match(
    last,
    new RegExp(
      `^architect-os plan:spec: estimated cost at the public API price .*this command [0-9.]+ USD over ${answers} answers; the planning so far [0-9.]+ USD over ${answers} answers;`,
    ),
  );
});
