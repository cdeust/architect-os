import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { acceptLocalStage, recordLocalStage, type LocalReview } from '@architect-os/sandbox';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { openPlanningJournal } from '../../tools/define/src/infrastructure/planning-journal.js';
import { ROOT, Then } from './helpers.js';

function groundingRefusal(session: string, ...flags: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'scripts/plan-grounded.mjs',
      session,
      '/spec',
      '/request.json',
      '/codebase',
      '/policy.json',
      ...flags,
    ],
    { cwd: ROOT, env: { ...process.env, INIT_CWD: ROOT }, encoding: 'utf8' },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, '');
  return result.stderr;
}

Then(
  'the grounded planning command refuses a standalone resume and shows the review options in order',
  function () {
    const error = groundingRefusal('session', '--resume-reviewed');
    assert.ok(
      error.includes(
        'usage: plan:grounded <session> <spec-root> <request.json> <codebase-binary> <policy.json> [--review-pulls [--resume-reviewed]]',
      ),
      error,
    );
  },
);

Then('the grounded review command reports an invalid session once and publishes no Plan', function () {
  const error = groundingRefusal('../private', '--review-pulls', '--resume-reviewed');
  assert.equal(error, 'architect-os plan:spec: SPEC_SESSION_INVALID\n');
});

Then(
  'the Plan review reports a busy journal and an invalid revision without exposing private state',
  async function () {
    const { planWithPulls } = await import(new URL('../../scripts/plan-grounded.mjs', import.meta.url).href);
    const parent = privateStateDirectory(process.env.ARCHITECT_OS_RUNTIME_ROOT!, ['spec-planning']);
    const home = mkdtempSync(join(parent, 'review-'));
    this.cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const execute = async (_proc: unknown, bind: (config: object) => unknown) => {
      bind({ plan_step: 'audit', drafter: { route: { provider: 'openai' } } });
      return 0;
    };
    const expectRefusal = async (reason: string, command = 'plan:spec') => {
      let output = '';
      let error = '';
      const proc = {
        argv: ['node', 'plan', 'start', basename(home)],
        execPath: process.execPath,
        stdout: { write: (text: string) => (output += text) },
        stderr: { write: (text: string) => (error += text) },
      };
      const ground = () => ({ policy: {} });
      const factory = () => async () => assert.fail('invalid Plan reached review');
      assert.equal(await planWithPulls(proc, ground, factory, 'fixture', execute), 2);
      assert.equal(output, '');
      assert.equal(error, 'architect-os ' + command + ': ' + reason + '\n');
    };
    const journal = openPlanningJournal(home);
    try {
      await expectRefusal('SPEC_JOURNAL_IN_USE');
    } finally {
      journal.release();
    }
    await expectRefusal('SPEC_LOCAL_STAGE_INVALID');
    // After the lease and the pending revision are verified, the real Plan command
    // still has to read its three source files. No such files exist in this session.
    const intent = recordLocalStage(home, 'intent', { 'intent.md': 'Change' }, null);
    acceptLocalStage(home, 'intent', intent);
    const spec = recordLocalStage(
      home,
      'spec',
      {
        'spec.md': 'Spec',
        'define.json': '{}',
        'define-review.json': '{}',
      },
      intent,
    );
    acceptLocalStage(home, 'spec', spec);
    recordLocalStage(
      home,
      'plan',
      {
        'plan.md': 'Plan',
        'reviewed-plan.json': '{}',
        'grounded-policy.json': '{}',
      },
      spec,
    );
    await expectRefusal('PLAN_INPUT_INVALID', 'plan');
  },
);

Then(
  'the planning handoff reports only a controlled diagnostic for each failed operation',
  async function () {
    const { planWithPulls } = await import(new URL('../../scripts/plan-grounded.mjs', import.meta.url).href);
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-errors-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'state'), { mode: 0o700 });
    const saved = process.env;
    let output = '';
    let error = '';
    const proc = {
      argv: ['node', 'plan', 'start', 'session'],
      execPath: process.execPath,
      stdout: { write: (text: string) => (output += text) },
      stderr: { write: (text: string) => (error += text) },
    };
    const ground = () => ({ policy: {} });
    const factory = () => async () => assert.fail('unexpected review');
    const execute = async (_proc: unknown, bind: (config: object) => unknown) => {
      bind({ plan_step: 'audit', drafter: { route: { provider: 'openai' } } });
      return 0;
    };
    const refused = async (result: Promise<number>, code: number, message: string) => {
      assert.equal(await result, code);
      assert.equal(output, '');
      assert.equal(error, 'architect-os plan:spec: ' + message + '\n');
      error = '';
    };
    try {
      process.env = { ...saved, ARCHITECT_OS_RUNTIME_ROOT: root };
      await refused(
        planWithPulls(proc, ground, factory, 'fixture', async () => 0),
        2,
        'SPEC_REVIEW_PULL_REFUSED',
      );
      const failed = async () => {
        throw Error('SPEC_JOURNAL_IN_USE\n' + root);
      };
      await refused(planWithPulls(proc, ground, factory, 'fixture', failed), 3, 'SPEC_PLANNING_FAILED');
      for (const reason of [
        'RUNTIME_ENTRY_REQUIRED',
        'SPEC_SESSION_INVALID',
        'SPEC_JOURNAL_LEASE_INVALID',
        'SPEC_JOURNAL_FILE_UNSAFE',
        'SPEC_JOURNAL_DIRECTORY_UNSAFE',
        'SPEC_JOURNAL_INSIDE_CHECKOUT',
        'SPEC_JOURNAL_PLATFORM_UNSUPPORTED',
      ]) {
        const unavailable = Promise.reject(Error(reason));
        await refused(planWithPulls(proc, ground, unavailable, 'fixture', execute), 2, reason);
      }
      for (const thrown of [Error('SPEC_PRIVATE_TEXT'), Error('private file ' + root), { message: root }])
        await refused(
          planWithPulls(proc, ground, factory, 'fixture', execute, async () => {
            throw thrown;
          }),
          3,
          'SPEC_PLANNING_FAILED',
        );
      const decline = async (command: Pick<typeof proc, 'stderr'>) => {
        command.stderr.write('architect-os plan: PLAN_REVIEW_NOT_APPROVED\n');
        return 2;
      };
      assert.equal(await planWithPulls(proc, ground, factory, 'fixture', execute, decline), 2);
      assert.equal(output, '');
      assert.equal(error, 'architect-os plan: PLAN_REVIEW_NOT_APPROVED\n');
    } finally {
      process.env = saved;
    }
  },
);

Then(
  'the noninteractive launcher binds the reviewed planning sources to the same review session',
  async function () {
    const { planWithPulls } = await import(new URL('../../scripts/plan-grounded.mjs', import.meta.url).href);
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'planning-pulls-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'state'), { mode: 0o700 });
    const saved = process.env;
    const home = join(root, 'state', 'spec-planning', 'session');
    const files = ['define.json', 'reviewed-plan.json', 'grounded-policy.json'].map((name) =>
      join(home, name),
    );
    const config = { plan_step: 'audit', drafter: { route: { provider: 'openai' } } };
    const pulls: string[] = [];
    const review: LocalReview = async (stage) => {
      pulls.push(stage);
    };
    const factory = () => review;
    const ground = () => ({ policy: {} });
    let output = '';
    const proc = {
      argv: ['node', 'plan', 'start', 'session'],
      execPath: process.execPath,
      stdout: {
        write(s: string) {
          output += s;
        },
      },
    };
    const execute = async (
      p: { stdin?: unknown },
      bind: (request: object) => { reviewPull: LocalReview },
    ) => {
      assert.equal(p.stdin, undefined);
      const port = bind(config).reviewPull;
      await port('intent', 'first', '1'.repeat(40));
      await port('spec', 'second', '2'.repeat(40));
      return 0;
    };
    const approve = async (p: { argv: string[]; reviewPull: LocalReview }) => {
      assert.deepEqual(p.argv.slice(2), ['approve', ...files]);
      assert.equal(p.reviewPull, review);
      await p.reviewPull('plan', 'third', '3'.repeat(40));
      return 0;
    };
    try {
      process.env = { ...saved, ARCHITECT_OS_RUNTIME_ROOT: root };
      assert.equal(await planWithPulls(proc, ground, factory, 'fixture', async () => 2, approve), 2);
      assert.equal(output, '');
      assert.deepEqual(pulls, []);
      assert.equal(await planWithPulls(proc, ground, factory, 'fixture', execute, approve), 0);
      assert.deepEqual(pulls, ['intent', 'spec', 'plan']);
      assert.deepEqual(JSON.parse(output), {
        status: 'approved',
        step: 'audit',
        define: files[0],
        reviewed_plan: files[1],
        policy: files[2],
      });
    } finally {
      process.env = saved;
    }
  },
);

Then(
  'the launcher needs no separate review repository and blocks disclosure of its private paths',
  async function () {
    const { workstationReviews } = await import(
      new URL('../../scripts/local-review-pulls.mjs', import.meta.url).href
    );
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'target-pulls-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'state'), { mode: 0o700 });
    const path = realpathSync(join(import.meta.dirname, '../../tools/deliver/targets/architect-os.json'));
    const proof = { target_sha256: hash('sha256', readFileSync(path)) };
    const config = {
      plan_step: 'audit',
      drafter: { route: { provider: 'openai' } },
      policy_source: { path, proof, worktree: '/private/checkout' },
      intent_source: { path: '/private/intent.md' },
    };
    const calls: string[] = [];
    const send = async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url === 'https://api.github.com/graphql')
        return Response.json({ data: { viewer: { login: 'aos-livraison-cdeust[bot]' } } });
      const repo = 'https://api.github.com/repos/cdeust/architect-os';
      const sha = '1'.repeat(40);
      if (url === repo)
        return Response.json({
          id: 1221289132,
          full_name: 'cdeust/architect-os',
          private: false,
          default_branch: 'main',
          archived: false,
        });
      if (url === repo + '/git/ref/heads/main')
        return Response.json({ ref: 'refs/heads/main', object: { type: 'commit', sha } });
      if (url === repo + '/git/commits/' + sha) return Response.json({ sha, tree: { sha } });
      if (url === repo + '/git/trees') calls.push(String(init.body));
      throw Error('end of fixture');
    };
    const bind = () => workstationReviews(config, 'test-host-only', root, send);
    const review = bind();
    const refused = { message: 'SPEC_REVIEW_PULL_REFUSED' };
    const resume = workstationReviews(config, 'test-host-only', root, send, true);
    await assert.rejects(resume('intent', 'Canonical feature', '2'.repeat(40)), refused);
    assert.equal(calls.length, 0);
    for (const page of [root, path, config.policy_source.worktree, config.intent_source.path]) {
      await assert.rejects(review('intent', page, '2'.repeat(40)), refused);
      assert.ok(!calls.some((call) => call.endsWith('/git/trees')));
    }
    await assert.rejects(review('intent', 'Canonical feature', '2'.repeat(40)), refused);
    assert.equal(calls.at(-2), 'https://api.github.com/repos/cdeust/architect-os/git/trees');
    assert.match(calls.at(-1)!, /Canonical feature/);
    assert.doesNotMatch(calls.at(-1)!, /private|test-host-only|target_sha256/);
    proof.target_sha256 = '0'.repeat(64);
    assert.throws(bind, refused);
  },
);

Then('the delivery repository handles {string} without interactive input', async function (kind: string) {
  const { reviewPulls, reviewDocument, checkReviewTree } = await import(
    new URL('../../scripts/local-review-pulls.mjs', import.meta.url).href
  );
  const repo = {
    id: 42,
    full_name: 'owner/code',
    private: kind === 'private repository',
    default_branch: 'main',
    archived: false,
  };
  const credential = 'ghp_' + 'a'.repeat(20);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const base = git('rev-parse', 'HEAD').trim();
  const entries = git('ls-tree', '-r', '-z', base)
    .split('\0')
    .filter(Boolean)
    .map((row) => {
      const [info, path] = row.split('\t');
      const [mode, type, sha] = info!.split(' ');
      return { mode, type, sha, path };
    });
  let pagePath = '';
  let publications = 0;
  const original = '2'.repeat(40);
  const tree = '3'.repeat(40);
  const head = '4'.repeat(40);
  const user = { id: 71, type: 'User' };
  const { unscanned } = JSON.parse(readFileSync(join(ROOT, 'tools/watch/scans.json'), 'utf8'));
  const revision = [
    'revised plan',
    'resumed revision',
    'destination advanced',
    'destination moved',
    'approved plan',
    'missing proposal',
    'old plan approval',
    'wrong original',
    'wrong old tree',
    'wrong predecessor',
    'second revision',
    'undeclared revision',
  ].includes(kind);
  const existingPage = kind === 'existing page' || kind === 'refused Intent pull';
  const recovery = revision || existingPage || ['moved page', 'changed page', 'wrong parent'].includes(kind);
  const stages = ['intent', 'spec', 'plan'];
  const target = { repository: repo.full_name, destination: 'main', operators: [user.id] };
  const page = (stage: string) =>
    'Page ' + stage + '\u202e' + (kind === 'script in prose' ? ' Quote change-check.mjs' : '');
  const initial = 'Earlier Plan naming change-check.mjs';
  const initialText = reviewDocument({
    stage: 'plan',
    page: initial,
    commit: '7'.repeat(40),
    step: 'audit',
    target,
    previous: '6'.repeat(40),
  });
  const oldTree = '8'.repeat(40);
  const oldPath = 'tasks/reviews/' + '7'.repeat(40) + '/plan.txt';
  const blobOf = (text: string) => {
    const bytes = Buffer.from(text);
    return hash('sha1', Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes]));
  };
  const prior = (commit: string) => {
    if (!recovery) return;
    const index = Number(commit[0]) - 5;
    const stage = stages[index]!;
    const currentText = reviewDocument({
      stage,
      page: page(stage),
      commit,
      step: 'audit',
      target,
      previous: index ? String(index + 4).repeat(40) : undefined,
    });
    const current = hash('sha256', currentText);
    const entry = {
      repository: repo.full_name,
      id: repo.id,
      number: index + 1,
      commit,
      stage,
      base,
      state: 'proposed',
      head: original,
      document: current,
    };
    const file = 'reviews/' + commit + '/' + stage + '.txt';
    if (existingPage) return { ...entry, path: 'docs/' + file, head };
    if (!revision) return entry;
    if (stage !== 'plan')
      return { ...entry, state: 'approved', head, relocatedFrom: original, path: 'tasks/' + file };
    if (kind === 'missing proposal') return;
    const document = hash('sha256', initialText);
    if (['resumed revision', 'destination advanced', 'destination moved', 'second revision'].includes(kind))
      return {
        ...entry,
        path: 'docs/' + file,
        head: kind === 'second revision' ? base : head,
        revisedFrom: { head: original, document },
      };
    return { ...entry, document, path: oldPath, state: kind === 'approved plan' ? 'approved' : 'proposed' };
  };
  let gateReads = 0;
  let gateJobs = 0;
  let branch = '';
  let reads = 0,
    waits = 0;
  let pull: Record<string, unknown> = {};
  const pages: string[] = [];
  const announced: string[] = [];
  const diagnostics: string[] = [];
  const pendingGate = kind === 'gate absent' || kind === 'gate still running';
  const pendingOwner = ['three approvals', 'moved page', 'approval after green'].includes(kind);
  const history: {
    state: string;
    commit: string;
    gate?: { attempt: number; run: number };
    revisedFrom?: object;
  }[] = [];
  const approvals = { state: 'APPROVED', commit_id: head, user };
  const send = async (url: string, init: RequestInit) => {
    if (url === 'https://api.github.com/graphql') {
      assert.equal(init.redirect, 'error');
      assert.equal(JSON.parse(String(init.body)).query, 'query { viewer { login } }');
      return Response.json({ data: { viewer: { login: kind === 'personal token' ? 'owner' : 'app[bot]' } } });
    }
    const prefix = 'https://api.github.com/repos/owner/code';
    assert.ok(url.startsWith(prefix));
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-host-only');
    const path = url.slice(prefix.length);
    const data = init.body && JSON.parse(String(init.body));
    const reply = (v: unknown) => Response.json(v, { status: data ? 201 : 200 });
    if (path === '') {
      if (kind === 'unavailable') throw Error('private upstream text');
      return reply({
        ...repo,
        ...(kind === 'archived' && { archived: true }),
        ...(kind === 'missing visibility' && { private: undefined }),
        ...(kind === 'changed visibility' && pages.length && { private: true }),
        ...(kind === 'wrong destination' && { default_branch: 'other' }),
        ...(kind === 'wrong owner' && { full_name: 'other/code' }),
        ...(kind === 'renamed repository' && { full_name: 'owner/renamed' }),
        ...(kind === 'transferred name' && { id: 43 }),
      });
    }
    if (path === '/git/ref/heads/main') {
      // Only the delivery destination moves. Both private refs and the saved review remain intact.
      const advanced =
        kind === 'destination advanced' ||
        (kind === 'destination moved' && pages.length === 3 && gateReads >= 2) ||
        (kind === 'between stages' && history.some((event) => event.state === 'approved'));
      return reply({
        ref: kind === 'wrong ref' ? 'refs/heads/other' : 'refs/heads/main',
        object: { type: 'commit', sha: advanced ? '9'.repeat(40) : base },
      });
    }
    if (path === '/git/commits/' + base) return reply({ sha: base, tree: { sha: original } });
    if (path === '/git/commits/' + original)
      return reply({ sha: original, tree: { sha: oldTree }, parents: [{ sha: base }] });
    if (path === '/git/trees/' + oldTree + '?recursive=1')
      return reply({
        sha: oldTree,
        truncated: false,
        tree: [
          ...entries,
          {
            mode: '100644',
            type: 'blob',
            sha: kind === 'wrong old tree' ? original : blobOf(initialText),
            path: oldPath,
          },
        ],
      });
    if (path === '/git/commits/' + head)
      return reply({
        sha: head,
        tree: { sha: kind === 'changed page' ? original : tree },
        parents: [
          {
            sha:
              existingPage || kind === 'wrong parent' || (kind === 'wrong predecessor' && pages.length === 3)
                ? base
                : original,
          },
        ],
      });
    if (path === '/git/trees') {
      assert.equal(data.base_tree, original);
      assert.equal(data.tree.length, 1);
      const [file] = data.tree;
      assert.equal(file.mode, '100644');
      const stage = ['intent', 'spec', 'plan'][pages.length];
      const commit = String(pages.length + 5).repeat(40);
      const location = revision && stage !== 'plan' ? 'tasks' : 'docs';
      assert.equal(file.path, location + '/reviews/' + commit + '/' + stage + '.txt');
      assert.match(file.path, new RegExp(unscanned));
      pagePath = file.path;
      branch = 'aos-local/' + commit + '/review';
      gateReads = 0;
      reads = 0;
      pages.push(file.content);
      if (recovery)
        pull = {
          user: { type: 'Bot', login: 'app[bot]' },
          number: pages.length,
          state: 'open',
          draft: false,
          head: { ref: branch, repo, sha: head },
          base: { ref: 'aos-local/' + commit + '/base', repo, sha: base },
        };
      return reply({ sha: tree });
    }
    if (path === '/git/trees/' + tree + '?recursive=1') {
      const blob = blobOf(pages.at(-1)!);
      if (kind === 'script in prose') {
        const path = pagePath.replace(/^docs\//, 'tasks/');
        assert.match(path, new RegExp(unscanned));
        const priorTree = {
          truncated: false,
          tree: [...entries, { mode: '100644', type: 'blob', sha: blob, path }],
        };
        assert.throws(() => checkReviewTree(ROOT, base, priorTree, path, pages.at(-1)!), {
          message: 'SPEC_REVIEW_PULL_REFUSED',
        });
      }
      return reply({
        sha: tree,
        truncated: kind === 'truncated tree',
        tree: [
          ...entries.slice(kind === 'missing file' ? 1 : 0),
          { mode: '100644', type: 'blob', sha: kind === 'wrong document' ? original : blob, path: pagePath },
          ...(kind === 'extra file'
            ? [{ mode: '100644', type: 'blob', sha: original, path: 'tasks/other.txt' }]
            : []),
        ],
      });
    }
    if (data) publications++;
    if (recovery && data) throw Error('recovery cannot create a PR or commit');
    if (
      path ===
      '/actions/workflows/gate.yml/runs?event=pull_request&head_sha=' + head + '&per_page=100&page=1'
    ) {
      gateReads++;
      if (kind === 'gate absent' && gateReads === 1) return reply({ total_count: 0, workflow_runs: [] });
      const running = kind === 'gate still running' && gateReads === 1;
      const replaced =
        (kind === 'red on recheck' && gateReads === 2) || (kind === 'red after green' && gateReads === 3);
      const run = {
        id: replaced ? 26 : 25,
        html_url: 'https://other.invalid/private',
        name: 'gate',
        path: kind === 'other workflow' ? '.github/workflows/other.yml' : '.github/workflows/gate.yml',
        run_attempt: kind === 'changed attempt' && gateReads > 1 ? 3 : 2,
        head_sha: kind === 'other head' ? base : head,
        head_branch: branch,
        event: 'pull_request',
        repository: repo,
        head_repository: repo,
        status: running ? 'in_progress' : 'completed',
        conclusion: running ? null : 'success',
        pull_requests: [
          {
            number: kind === 'other pull' ? 100 : pages.length,
            head: { sha: head, ref: branch },
            base: { sha: base, ref: branch.replace(/review$/, 'base') },
          },
        ],
      };
      if (kind === 'old run green' || replaced) run.conclusion = 'failure';
      if (kind === 'gate cancelled') run.conclusion = 'cancelled';
      if (kind === 'unknown conclusion') run.conclusion = 'private upstream text\nhttps://other.invalid';
      const runs = kind === 'old run green' ? [{ ...run, id: 24, conclusion: 'success' }, run] : [run];
      return reply({ total_count: runs.length, workflow_runs: runs });
    }
    if (path === '/actions/runs/25/jobs?filter=all&per_page=100&page=1') {
      gateJobs++;
      const job = { run_id: 25, head_sha: head, status: 'completed', conclusion: 'success', run_attempt: 1 };
      const jobs = [
        { ...job, name: 'gate-linux', id: 101, conclusion: kind === 'failed Linux' ? 'failure' : 'success' },
        ...(kind === 'missing macOS'
          ? []
          : [
              {
                ...job,
                name: 'gate-macos',
                id: 102,
                conclusion: kind === 'skipped macOS' ? 'skipped' : 'success',
              },
            ]),
        ...(kind === 'red rerun'
          ? [{ ...job, name: 'gate-linux', id: 103, run_attempt: 2, conclusion: 'failure' }]
          : []),
      ];
      return reply({ total_count: jobs.length, jobs });
    }
    if (path === '/git/commits')
      return reply({
        sha: head,
        tree: { sha: data.tree },
        parents: data.parents.map((sha: string) => ({ sha })),
      });
    if (path === '/git/refs') {
      assert.ok(data.ref.startsWith('refs/heads/aos-local/'));
      return reply({ ref: data.ref, object: { sha: data.sha } });
    }
    if (path === '/pulls') {
      reads = 0;
      pull = {
        user: { type: 'Bot', login: kind === 'wrong App' ? 'other[bot]' : 'app[bot]' },
        number: pages.length,
        state: 'open',
        draft: false,
        head: { ref: data.head, repo, sha: head },
        base: { ref: data.base, repo, sha: base },
      };
      return reply(pull);
    }
    if (path === '/pulls/' + pages.length) {
      if (kind === 'closed') return reply({ ...pull, state: 'closed' });
      if (kind === 'fork')
        return reply({ ...pull, head: { ...(pull.head as object), repo: { ...repo, id: 43 } } });
      if (kind === 'foreign base')
        return reply({
          ...pull,
          base: { ...(pull.base as object), repo: { ...repo, full_name: 'owner/reviews' } },
        });
      if (kind === 'head changed') return reply({ ...pull, head: { ...(pull.head as object), sha: base } });
      if (kind === 'base changed') return reply({ ...pull, base: { ...(pull.base as object), sha: head } });
      return reply(pull);
    }
    assert.ok(path.startsWith('/pulls/' + pages.length + '/reviews?per_page=30&page='));
    reads++;
    if (kind === 'approval on page two' && reads === 1)
      return reply(Array(30).fill({ ...approvals, state: 'COMMENTED' }));
    if (kind === 'three approvals' && reads === 1) return reply([]);
    if (kind === 'red after green') return reply([]);
    if (kind === 'approval after green' && announced.length < pages.length) return reply([]);
    if (kind === 'moved page' && reads === 1) return reply([{ ...approvals, commit_id: original }]);
    if (kind === 'old plan approval' && pages.length === 3)
      return reply([{ ...approvals, commit_id: original }, approvals]);
    if (kind === 'approval withdrawn' && reads > 1)
      return reply([{ ...approvals, state: 'CHANGES_REQUESTED' }]);
    if (kind === 'undeclared reviewer') return reply([{ ...approvals, user: { ...user, id: 77 } }]);
    if (kind === 'comment') return reply([{ ...approvals, state: 'COMMENTED', body: 'approve' }]);
    if (kind === 'stale approval') return reply([{ ...approvals, commit_id: original }]);
    if (kind === 'bot') return reply([{ ...approvals, user: { ...user, type: 'Bot' } }]);
    if (kind === 'dismissed') return reply([approvals, { ...approvals, state: 'DISMISSED' }]);
    if (kind === 'changes requested' || kind === 'refused Intent pull')
      return reply([approvals, { ...approvals, state: 'CHANGES_REQUESTED' }]);
    return reply([approvals]);
  };
  const flow = async () => {
    const review = reviewPulls(
      {
        id: repo.id,
        step: kind === 'credential in title' ? credential : 'audit',
        app: 'app',
        token: 'test-host-only',
        worktree: ROOT,
        target,
        prior,
        resumeReviewed: revision,
        record: (entry: (typeof history)[number]) => history.push(entry),
        diagnose: (message: string) => diagnostics.push(message),
        announce: (url: string) => {
          assert.ok(gateReads >= 2);
          assert.ok(gateJobs >= pages.length);
          announced.push(url);
        },
      },
      send,
      async () => {
        waits++;
        if (kind === 'red after green' && waits === 1) return;
        if (pendingGate) assert.equal(announced.length, pages.length - 1);
        if ((!pendingGate && !pendingOwner) || waits > 3) throw Error('end of fixture');
      },
    );
    for (const [index, stage] of (kind === 'unexpected order' ? ['plan'] : stages).entries()) {
      const commit = String(index + 5).repeat(40);
      const originalPage =
        revision && stage === 'plan' && kind !== 'undeclared revision'
          ? kind === 'wrong original'
            ? 'not the original'
            : initial
          : undefined;
      const requireExisting = stage === 'intent' && (existingPage || kind === 'missing Intent pull');
      await review(
        stage,
        kind === 'credential in page' ? credential : page(stage),
        commit,
        originalPage,
        requireExisting,
      );
      assert.ok(pages[index]!.includes(commit));
      assert.ok(pages[index]!.includes('Page ' + stage + '\\u{202e}'));
      assert.equal(announced[index], 'https://github.com/owner/code/pull/' + (index + 1));
      assert.equal(history.at(-1)?.commit, commit);
    }
  };
  if (
    [
      'three approvals',
      'approval on page two',
      'private repository',
      'gate absent',
      'gate still running',
      'moved page',
      'existing page',
      'revised plan',
      'resumed revision',
      'script in prose',
      'approval after green',
    ].includes(kind)
  ) {
    await flow();
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(
      history.map((entry) => entry.state),
      revision
        ? ['approved', 'approved', 'proposed', 'approved']
        : Array(3).fill(['proposed', 'approved']).flat(),
    );
    if (revision)
      assert.deepEqual(history.at(-1)?.revisedFrom, {
        head: original,
        document: hash('sha256', initialText),
      });
    if (kind === 'script in prose') for (const text of pages) assert.match(text, /Quote change-check\.mjs/);
    assert.equal(waits, pendingGate || pendingOwner ? 3 : 0);
    assert.equal(gateJobs, pendingOwner ? 6 : 3);
    for (const entry of history.filter((x) => x.state === 'approved'))
      assert.deepEqual(entry.gate, { run: 25, attempt: 2 });
    assert.ok(pages[2]!.includes('draft pull request only'));
  } else {
    await assert.rejects(flow(), { message: 'SPEC_REVIEW_PULL_REFUSED' });
    if (kind === 'missing Intent pull' || kind === 'refused Intent pull') {
      assert.equal(publications, 0);
      assert.equal(reads, kind === 'missing Intent pull' ? 0 : 1);
      assert.equal(pages.length, reads);
      assert.deepEqual(announced, []);
    }
    const stopped = new Map([
      ['old run green', { conclusion: 'failure', run: 25, reads: 1 }],
      ['gate cancelled', { conclusion: 'cancelled', run: 25, reads: 1 }],
      ['unknown conclusion', { conclusion: 'unknown', run: 25, reads: 1 }],
      ['red on recheck', { conclusion: 'failure', run: 26, reads: 2 }],
      ['red after green', { conclusion: 'failure', run: 26, reads: 3 }],
    ]).get(kind);
    if (stopped) {
      const afterNotice = kind === 'red after green';
      assert.deepEqual(diagnostics, [
        `Review of PR #1 stopped. Gate result ${stopped.conclusion}. https://github.com/owner/code/actions/runs/${stopped.run}`,
      ]);
      assert.deepEqual(announced, afterNotice ? ['https://github.com/owner/code/pull/1'] : []);
      assert.deepEqual(
        history.map((entry) => entry.state),
        ['proposed'],
      );
      assert.equal(waits, afterNotice ? 1 : 0);
      assert.equal(gateReads, stopped.reads);
      assert.equal(gateJobs, stopped.reads > 1 ? 1 : 0);
    }
    if (['truncated tree', 'extra file', 'wrong document', 'missing file'].includes(kind)) {
      assert.equal(pages.length, 1);
      assert.equal(publications, 0);
    }
    if (
      [
        'failed Linux',
        'skipped macOS',
        'missing macOS',
        'red rerun',
        'changed attempt',
        'truncated tree',
        'extra file',
        'wrong document',
        'missing file',
      ].includes(kind)
    )
      assert.deepEqual(announced, []);
    if (['destination advanced', 'destination moved', 'between stages'].includes(kind)) {
      assert.deepEqual(diagnostics, [
        'SPEC_REVIEW_TARGET_CHANGED — revalidate the delivery inputs on the current destination before Build.',
      ]);
      const before = kind === 'destination advanced';
      const between = kind === 'between stages';
      assert.equal(pages.length, before ? 0 : between ? 1 : 3);
      assert.equal(announced.length, pages.length);
      assert.equal(waits, 0);
      if (!between) assert.equal(publications, 0);
      assert.deepEqual(
        history.map((entry) => entry.state),
        before ? [] : between ? ['proposed', 'approved'] : ['approved', 'approved', 'proposed'],
      );
    } else if (revision) {
      assert.deepEqual(
        history.map((entry) => entry.state),
        ['approved', 'approved'],
      );
      assert.equal(announced.length, 2);
      if (kind === 'missing proposal' || kind === 'approved plan') assert.equal(pages.length, 2);
      assert.equal(publications, 0);
    } else if (kind === 'changed visibility') {
      assert.equal(pages.length, 1);
      assert.deepEqual(
        history.map((entry) => entry.state),
        ['proposed', 'approved'],
      );
    } else assert.ok(!history.some((entry) => entry.state === 'approved'));
    if (
      [
        'wrong owner',
        'personal token',
        'archived',
        'missing visibility',
        'wrong destination',
        'wrong ref',
        'credential in page',
        'credential in title',
        'renamed repository',
        'transferred name',
        'unexpected order',
      ].includes(kind)
    )
      assert.deepEqual(pages, []);
    if (['comment', 'undeclared reviewer'].includes(kind)) assert.equal(waits, 1);
    if (['base changed', 'head changed'].includes(kind)) assert.deepEqual(diagnostics, []);
  }
  assert.doesNotMatch(JSON.stringify(history), /Page |test-host-only|private upstream/);
});
