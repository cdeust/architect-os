// A fresh child contains the mocked Git view, the transport and the recording issuer.
import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { mock } from 'node:test';
import { canonicalIntent, parseIntent, reviewFolder } from '@architect-os/contracts';
import { loadIntentForm, loadPlanForm } from '@architect-os/sandbox';
import { startAuthProxy } from '../../packages/sandbox/dist/src/auth-proxy.js';
import { packSpecStage } from '../../tools/plan/dist/src/application/spec-stage.js';
import { packPlanStage } from '../../tools/plan/dist/src/application/plan-stage.js';
import { readStepInputs } from '../../tools/plan/dist/src/infrastructure/step-inputs.js';
import { productionIssuers } from '../../tools/plan/dist/src/infrastructure/admission.js';
import { settingsForLauncher } from '../../scripts/planning-launcher.mjs';

const trial = process.argv[2];
const step = 'clsx-set';
const branch = 'step/' + step;
const root = process.cwd();
const worktree = join(root, '.claude/worktrees', step);
// The runtime may already have taken a top-level name matching the Step.
mkdirSync(join(process.env.RUNNER_TEMP, step));
const inputs = () => readdirSync(process.env.RUNNER_TEMP).filter((name) => name.startsWith('build-input-'));
let folder;
const repository = 'cdeust/architect-os';
const operator = JSON.parse(readFileSync('tools/deliver/targets/architect-os.json', 'utf8')).operators[0];
const { settings, policy } = await settingsForLauncher();
const drafter = settings.drafter.route;
const reviewer = settings.reviewer.route;
const page = reviewFolder(step) + '/';
const source =
  '# Intent: Extend clsx\nAuthor: Team\nStatus: ready\n\n## Problem\nSets are ignored.\n\n## Proposed outcome\nSupport Sets.\n\n## Affected users and systems\nDevelopers.\n\n## Constraints\nPreserve size.\n';
const intentForm = loadIntentForm();
const accepted_intent_v1 = {
  source_sha256: hash('sha256', source),
  feature_sha256: hash('sha256', canonicalIntent(intentForm, parseIntent(intentForm, source)).trim()),
};

// Repack the versioned example with the routes and policy that the launcher actually selects.
const example = (name) => readFileSync(join('tools/plan/features/fixtures', step, name), 'utf8');
const { define_review, reviewed_plan } = JSON.parse(example('reviewed-plan.json'));
for (const review of [define_review, reviewed_plan]) Object.assign(review, { drafter, reviewer });
const { run_id } = reviewed_plan;
const json = (value) => JSON.stringify(value) + '\n';
const form = loadPlanForm();
const define_grounding_sha256 = trial === 'legacy review' ? undefined : hash('sha256', 'observations');
const expected = { step, accepted_intent_v1, drafter, reviewer, define_grounding_sha256 };
const spec = packSpecStage(
  expected,
  {
    status: 'define_reviewed',
    step,
    run_id,
    define: example('define.json'),
    review: json({ step, run_id, accepted_intent_v1, define_review, define_grounding_sha256 }),
  },
  form,
);
const plan = packPlanStage(
  { ...expected, spec, policy, readStepInputs },
  {
    status: 'plan_reviewed',
    step,
    run_id,
    transport_run_id: 'run_fresh_transport',
    reviewed_plan: json({ define_review, reviewed_plan }),
  },
  form,
);
const intent = { [page + 'intent.md']: Buffer.from(source) };
const files = { ...intent, ...spec, ...plan };
if (trial === 'changed Plan') files[page + 'plan.md'] = Buffer.from('different page\n');

if (trial === 'changed policy') files[page + 'policy.json'] = Buffer.concat([policy, Buffer.from('\n')]);

const base = 'a'.repeat(40);
const execution = 'd'.repeat(40);
const main = trial === 'destination not integrated' ? 'e'.repeat(40) : base;
const event = join(process.env.RUNNER_TEMP, 'event.json');
writeFileSync(
  event,
  json({
    workflow_run: {
      event: 'push',
      path: '.github/workflows/loop-entry.yml',
      conclusion: 'success',
      head_branch: branch,
      head_sha: execution,
      head_repository: { full_name: repository },
    },
  }),
);
Object.assign(process.env, {
  GITHUB_EVENT_NAME: 'workflow_run',
  GITHUB_EVENT_PATH: event,
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REPOSITORY: repository,
  GITHUB_WORKFLOW_REF: repository + '/.github/workflows/loop-stage.yml@refs/heads/main',
  GITHUB_API_URL: 'https://api.github.com',
  GITHUB_WORKSPACE: root,
  GITHUB_SHA: trial === 'another launcher' ? execution : main,
  STEP: step,
  EXECUTION_SHA: execution,
  BASE_SHA: base,
  DEFINE_GROUNDING_SHA256:
    trial === 'changed grounding'
      ? hash('sha256', 'other')
      : trial === 'missing grounding'
        ? ''
        : trial === 'legacy claim'
          ? 'legacy'
          : (define_grounding_sha256 ?? 'legacy'),
  INTENT_SOURCE_SHA256: accepted_intent_v1.source_sha256,
  INTENT_FEATURE_SHA256: accepted_intent_v1.feature_sha256,
});

// A squash per artifact. Proposal heads differ from their merge commits.
const replies = new Map();
const pulls = [];
const activity = [];
const revisions = [base, 'b'.repeat(40), 'c'.repeat(40), execution];
for (const [index, group] of [intent, spec, plan].entries()) {
  const number = index + 1,
    sha = revisions[number],
    before = revisions[index],
    head = String(number).repeat(40);
  replies.set('commits/' + sha, {
    sha,
    parents: [{ sha: before }],
    files: Object.keys(group).map((filename) => ({ filename })),
  });
  replies.set('pulls/' + number, { merged_by: { id: operator } });
  replies.set('pulls/' + number + '/reviews', [
    { user: { id: operator }, state: 'APPROVED', commit_id: head },
  ]);
  const timestamp = new Date(number).toISOString();
  pulls.push({
    number,
    state: 'closed',
    merged_at: timestamp,
    merge_commit_sha: sha,
    head: { ref: 'proposal-' + number, sha: head, repo: { full_name: repository } },
  });
  activity.unshift({
    timestamp,
    activity_type: 'pr_merge',
    ref: 'refs/heads/' + branch,
    before,
    after: sha,
    actor: { id: operator },
  });
}
// The pull request a delivery of this Build already opened, on the commit it delivers.
const built = '9'.repeat(40);
const opened = [
  'delivery started again',
  'Build started again',
  'delivery of another commit',
  'pull request moved on',
].includes(trial);
const delivery = { ref: 'deliver/' + step, sha: built, repo: { full_name: repository } };
const outputs = opened
  ? [{ number: 4, state: 'open', merged_at: null, merge_commit_sha: null, head: delivery }]
  : [];
replies.set('compare/' + execution + '...' + built, { status: 'ahead' });
replies.set('compare/' + execution + '...' + '8'.repeat(40), { status: 'ahead' });
for (const sha of revisions)
  replies.set('compare/' + sha + '...' + main, {
    status: sha === main ? 'identical' : sha === base ? 'ahead' : 'diverged',
  });
replies.set('git/ref/heads/main', { object: { sha: main } });
replies.set('git/ref/heads/' + branch, { object: { sha: execution } });
replies.set('activity', activity);
replies.set('git/trees/' + base, { truncated: false, tree: [] });
const tree = Object.entries(files).map(([path, bytes]) => {
  const size = bytes.length;
  const sha = hash('sha1', Buffer.concat([Buffer.from('blob ' + size + '\0'), bytes]));
  replies.set('git/blobs/' + sha, { sha, size, encoding: 'base64', content: bytes.toString('base64') });
  return { path, type: 'blob', mode: '100644', size, sha };
});
replies.set('git/trees/' + execution, { truncated: false, tree });
const blobs = new Set();
let planReviews = 0;
const network = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const prefix = 'https://api.github.com/repos/' + repository + '/';
  assert.ok(url.startsWith(prefix));
  assert.equal(options.method, 'GET');
  assert.equal(options.headers.authorization, 'Bearer fixture-only');
  const path = url.slice(prefix.length).split('?')[0];
  if (path === 'pulls')
    return Response.json(new URL(url).searchParams.get('base') === branch ? pulls : outputs);
  if (path.startsWith('git/blobs/')) blobs.add(path);
  if (path === 'pulls/3/reviews') {
    planReviews++;
    if (planReviews === 2) {
      assert.equal(blobs.size, 7);
      assert.equal(inputs().length, 1);
      folder = join(process.env.RUNNER_TEMP, inputs()[0], step);
      assert.ok(existsSync(join(folder, 'step.json')));
      if (trial === 'approval withdrawn') return Response.json([]);
      if (trial === 'pull request moved on') delivery.sha = '8'.repeat(40);
      if (trial === 'destination advanced')
        replies.set('git/ref/heads/main', { object: { sha: 'f'.repeat(40) } });
    }
    if (trial === 'approval on another commit')
      return Response.json([{ user: { id: operator }, state: 'APPROVED', commit_id: execution }]);
  }
  assert.ok(replies.has(path), path);
  return Response.json(replies.get(path));
};

mock.module('../../packages/sandbox/dist/src/worktree.js', {
  exports: { resolveWorktree: () => ({ repo: root, worktree }) },
});
const checkout = [];
const fingerprint = '../../packages/sandbox/dist/src/tree-fingerprint.js';
mock.module(fingerprint, {
  exports: {
    ...(await import(fingerprint)),
    hostGit: (_, cwd, args, env) => {
      assert.equal(env.GITHUB_TOKEN, undefined);
      if (args[0] === 'fetch') {
        assert.equal(cwd, root);
        assert.equal(blobs.size, 7);
        assert.deepEqual(args.slice(-2), ['https://github.com/' + repository, execution]);
        assert.ok(
          Object.values(env).includes(
            'Authorization: Basic ' + Buffer.from('x-access-token:fixture-only').toString('base64'),
          ),
        );
        checkout.push('fetch');
        if (trial === 'missing revision') throw Error('fetch failed');
        return Buffer.alloc(0);
      }
      assert.equal(env.GIT_CONFIG_COUNT, undefined);
      if (args[0] === 'update-ref') {
        assert.equal(cwd, root);
        assert.deepEqual(args, ['update-ref', '--no-deref', 'refs/remotes/origin/main', main]);
        checkout.push('destination');
        if (trial === 'missing destination') throw Error('ref unavailable');
        return Buffer.alloc(0);
      }
      if (args[0] === 'worktree') {
        assert.equal(cwd, root);
        assert.deepEqual(args, ['worktree', 'add', '-q', '-b', branch, worktree, execution]);
        checkout.push('add');
        if (trial === 'occupied branch') throw Error('occupied');
        return Buffer.alloc(0);
      }
      assert.deepEqual(args, cwd === root ? ['rev-parse', 'HEAD'] : ['symbolic-ref', 'HEAD']);
      if (cwd === root) return Buffer.from(main);
      assert.equal(cwd, worktree);
      return Buffer.from(trial === 'another branch' ? 'refs/heads/step/other' : 'refs/heads/' + branch);
    },
    fingerprintTree: () => ({
      clean: trial !== 'dirty worktree',
      commit: trial === 'another local commit' ? main : execution,
    }),
  },
});
const calls = [];
const issued = { path: join(process.env.RUNNER_TEMP, 'receipt'), approved_sha256: hash('sha256', 'receipt') };
const specimens = { fixture: true };
const approval = mock.method(productionIssuers, 'approve', (decision) => {
  calls.push('approve');
  assert.equal(planReviews, 2);
  assert.equal(decision.version, 2);
  assert.equal(decision.decision, 'approve');
  assert.equal(decision.document_sha256, hash('sha256', plan[page + 'plan.md']));
});
const proof = mock.method(productionIssuers, 'proof', (request) => {
  calls.push('proof');
  assert.deepEqual(request.plan.approval, approval.mock.calls[0].arguments[0]);
  assert.equal(request.plan.approval.approval_sha256, hash('sha256', JSON.stringify(request.plan.manifest)));
  for (const [name, digest] of Object.entries(request.plan.manifest.files_sha256))
    assert.equal(hash('sha256', readFileSync(join(folder, name))), digest);
  assert.equal(request.folder, folder);
  assert.equal(request.worktree, worktree);
  assert.equal(request.target, settings.policy_source.path);
  return specimens;
});
mock.method(productionIssuers, 'step', (request) => {
  calls.push('step');
  assert.deepEqual(request, { ...proof.mock.calls[0].arguments[0], specimens });
  return issued;
});
const { admitHostedBuild } = await import('../../scripts/hosted-build.mjs');
const admitted = () => ({
  step,
  base: step,
  pass: 1,
  parent: execution,
  worktree,
  folder,
  ...issued,
});
const runner = [
  'runner handoff',
  'install failed',
  'compilation failed',
  'replayed job',
  'wrong stage',
  'lost output',
  'verified candidate',
  'invalid record',
].includes(trial);
const output = join(process.env.RUNNER_TEMP, 'github-output');
const commit = 'e'.repeat(40);
const sha256 = 'f'.repeat(64);
const transfer = [];
const preparation = [];
if (runner) {
  const { hasAdmittedRun } = await import('@architect-os/sandbox/runtime-context');
  Object.assign(process.env, {
    STAGE: trial === 'wrong stage' ? 'plan' : 'build',
    STAGE_ATTEMPT: '1',
    GITHUB_OUTPUT: trial === 'lost output' ? '' : output,
    GITHUB_RUN_ATTEMPT: trial === 'replayed job' ? '2' : '1',
    CLAUDE_CODE_OAUTH_TOKEN: 'fixture-subscription',
    UNSAFE_EXTRA: 'no ambient authority',
  });
  const host = '../../tools/deliver/dist/src/infrastructure/host-process.js';
  mock.module(host, {
    exports: {
      ...(await import(host)),
      runToFile: async (program, args, cwd, log, env) => {
        assert.deepEqual(calls, ['approve', 'proof', 'step']);
        assert.equal(cwd, worktree);
        assert.equal(program, 'npm');
        assert.ok(hasAdmittedRun(env));
        for (const key of [
          'GITHUB_TOKEN',
          'CLAUDE_CODE_OAUTH_TOKEN',
          'UNSAFE_EXTRA',
          'ARCHITECT_OS_STEP_EVIDENCE',
        ])
          assert.ok(!Object.hasOwn(env, key));
        preparation.push(args);
        return trial === (args[0] === 'ci' ? 'install failed' : 'compilation failed') ? 1 : 0;
      },
    },
  });
  const real = await import('@architect-os/sandbox/step-tool');
  // A provider that refuses for lack of quota and quotes private data. The real session tool and proxy read it.
  const refuse = async (proc, credential) => {
    const upstream = createServer((request, response) => {
      assert.equal(request.headers.authorization, 'Bearer fixture-subscription');
      request.resume();
      response.writeHead(429, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          type: 'error',
          error: { type: 'rate_limit_error', message: 'fixture-private-message' },
          request_id: 'req_fixture-private-id',
        }),
      );
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const runtimeRoot = join(process.env.RUNNER_TEMP, 'session-runtime');
    mkdirSync(join(runtimeRoot, 'state'), { recursive: true, mode: 0o700 });
    const session = real.codeToolSession((tool) => ({
      ...real.toolDependencies(proc, credential)(tool),
      runtimeRoot,
      startProxy: (options) =>
        startAuthProxy({ ...options, upstream: 'http://127.0.0.1:' + upstream.address().port }),
      runner: ({ authProxyPort, sessionToken }) => ({
        start: async () => {
          const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()];
          const exited = (async () => {
            const answer = await network('http://127.0.0.1:' + authProxyPort + '/v1/messages', {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-api-key': sessionToken },
              body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 4, messages: [] }),
            });
            assert.equal(answer.status, 429);
            stdout.end();
            // A session can write what it wants on its errors, a refusal in the shape of those of Step included.
            stderr.end('architect-os step: STEP_REVIEW_ACCEPTED_BY_A_SESSION\n');
            return { code: 1, signal: null };
          })();
          return { stdin, stdout, stderr, exited, stop: () => exited };
        },
      }),
    }));
    assert.equal((await session('code.json', [], 'fixture-brief', 60, () => {})).exitCode, 1);
    upstream.close();
  };
  mock.module('@architect-os/sandbox/step-tool', {
    exports: {
      stepDependencies: (proc, subscription, credential) => ({
        proc,
        subscription,
        credential,
        stderr: proc.stderr,
      }),
      runStep: async ({ proc, subscription, credential, stderr }) => {
        assert.deepEqual(preparation, [
          ['ci', '--ignore-scripts'],
          ['run', 'typecheck'],
        ]);
        preparation.push('step');
        assert.deepEqual(calls, ['approve', 'proof', 'step']);
        assert.equal(proc.cwd(), worktree);
        assert.deepEqual(proc.argv, [process.execPath, 'step', folder]);
        assert.equal(proc.env.INIT_CWD, worktree);
        const native = '@anthropic-ai/claude-agent-sdk-' + process.platform + '-' + process.arch;
        assert.equal(proc.env.PATH.split(':')[0], join(root, 'node_modules', native));
        assert.equal(proc.env.ARCHITECT_OS_STEP_EVIDENCE, issued.path);
        assert.ok(hasAdmittedRun(proc.env));
        for (const key of ['GITHUB_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'UNSAFE_EXTRA'])
          assert.ok(!Object.hasOwn(proc.env, key));
        await assert.rejects(subscription(), { message: 'BUILD_SUBSCRIPTION_UNAVAILABLE' });
        assert.deepEqual(await credential(), { accessToken: 'fixture-subscription' });
        // The launcher gave it to the proxy alone: a program it starts next cannot inherit it.
        assert.ok(!Object.hasOwn(process.env, 'CLAUDE_CODE_OAUTH_TOKEN'));
        if (trial !== 'runner handoff') return 0;
        await refuse(proc, credential);
        stderr.write('architect-os step: PASS_CREDENTIAL: fixture-private.txt contient la forme fixture\n');
        return 2;
      },
    },
  });
  mock.module('../../scripts/hosted-build-result.mjs', {
    exports: {
      verifyHostedCommit: (admission, outcome) => {
        transfer.push('verified');
        assert.deepEqual(admission, admitted());
        assert.equal(outcome, 'passed');
        if (trial === 'invalid record') throw Error('BUILD_RESULT_INVALID');
        const record = { outcome, sessions: [], checks: [], reviews: [] };
        return { step, parent: execution, commit, kept: undefined, record };
      },
    },
  });
  const bundles = '../../scripts/build-bundle.mjs';
  mock.module(bundles, {
    exports: {
      ...(await import(bundles)),
      packBuild: async (cwd, dir, candidate) => {
        transfer.push('packed');
        assert.equal(cwd, worktree);
        assert.equal(dir, join(process.env.RUNNER_TEMP, 'candidate'));
        assert.deepEqual(candidate, { step, parent: execution, commit });
        return { ...candidate, sha256 };
      },
    },
  });
}
const publicLog = mock.method(console, 'error', () => {});
let result;
try {
  if (runner) {
    const { runHostedBuild } = await import('../../scripts/run-hosted-build.mjs');
    const status = await runHostedBuild();
    assert.equal(status, trial === 'runner handoff' ? 2 : 0);
    result = status === 2 ? 'refused by Step' : 'transferred';
  } else {
    const delivered = {
      'delivery started again': built,
      'pull request moved on': built,
      'delivery of another commit': commit,
    }[trial];
    assert.deepEqual(await admitHostedBuild(...(delivered ? [delivered] : [])), admitted());
    result = 'issued';
  }
} catch (error) {
  result = error.message;
}
// What a public log keeps of a refused Build: no message, request, file name or word of the session.
assert.deepEqual(
  publicLog.mock.calls.map(({ arguments: [line] }) => JSON.parse(line)),
  trial === 'runner handoff'
    ? [{ message_refusal: { status: 429, type: 'rate_limit_error' } }, { step_refusal: 'PASS_CREDENTIAL' }]
    : trial === 'verified candidate'
      ? [{ build_pass: step, outcome: 'passed', failed_checks: [], reviews: [] }]
      : [],
);
publicLog.mock.restore();
if (trial === 'install failed') assert.deepEqual(preparation, [['ci', '--ignore-scripts']]);
if (trial === 'compilation failed')
  assert.deepEqual(preparation, [
    ['ci', '--ignore-scripts'],
    ['run', 'typecheck'],
  ]);
if (trial === 'verified candidate') {
  assert.deepEqual(transfer, ['verified', 'packed']);
  assert.equal(readFileSync(output, 'utf8'), 'build_sha=' + commit + '\nbundle_sha256=' + sha256 + '\n');
} else {
  assert.deepEqual(transfer, trial === 'invalid record' ? ['verified'] : []);
  assert.ok(!existsSync(output));
}
if (
  [
    'current review',
    'delivery started again',
    'pull request moved on',
    'legacy review',
    'approval withdrawn',
    'destination advanced',
    'runner handoff',
    'install failed',
    'compilation failed',
    'verified candidate',
    'invalid record',
  ].includes(trial)
) {
  assert.deepEqual(checkout, ['fetch', 'destination', 'add']);
  assert.equal(planReviews, 2);
  assert.equal(blobs.size, 7);
  assert.deepEqual(readdirSync(folder).sort(), ['brief.md', 'plan.md', 'spec.md', 'step.json']);
  for (const name of ['plan.md', 'spec.md'])
    assert.deepEqual(readFileSync(join(folder, name)), files[page + name]);
} else assert.deepEqual(inputs(), []);
if (trial === 'missing revision') assert.deepEqual(checkout, ['fetch']);
if (trial === 'missing destination') assert.deepEqual(checkout, ['fetch', 'destination']);
if (trial === 'occupied branch') assert.deepEqual(checkout, ['fetch', 'destination', 'add']);
if (
  [
    'changed Plan',
    'changed grounding',
    'missing grounding',
    'legacy claim',
    'changed policy',
    'destination not integrated',
    'Build started again',
    'delivery of another commit',
    'approval on another commit',
    'another launcher',
    'replayed job',
    'wrong stage',
  ].includes(trial)
)
  assert.deepEqual(checkout, []);
console.log(JSON.stringify({ result, calls }));
