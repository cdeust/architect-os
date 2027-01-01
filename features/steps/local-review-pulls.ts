import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LocalReview } from '@architect-os/sandbox';
import { Then } from './helpers.js';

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
  const { reviewPulls } = await import(new URL('../../scripts/local-review-pulls.mjs', import.meta.url).href);
  const repo = {
    id: 42,
    full_name: 'owner/code',
    private: kind === 'private repository',
    default_branch: 'main',
    archived: false,
  };
  const credential = 'ghp_' + 'a'.repeat(20);
  const base = '1'.repeat(40);
  const original = '2'.repeat(40);
  const tree = '3'.repeat(40);
  const head = '4'.repeat(40);
  const user = { id: 71, type: 'User' };
  let reads = 0,
    waits = 0;
  let pull: Record<string, unknown> = {};
  const pages: string[] = [];
  const announced: string[] = [];
  const history: { state: string; commit: string }[] = [];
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
    if (path === '/git/ref/heads/main')
      return reply({
        ref: kind === 'wrong ref' ? 'refs/heads/other' : 'refs/heads/main',
        object: { type: 'commit', sha: base },
      });
    if (path === '/git/commits/' + base) return reply({ sha: base, tree: { sha: original } });
    if (path === '/git/trees') {
      assert.equal(data.base_tree, original);
      assert.equal(data.tree.length, 1);
      const [file] = data.tree;
      assert.equal(file.mode, '100644');
      assert.ok(file.path.endsWith('.txt'));
      pages.push(file.content);
      return reply({ sha: tree });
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
    if (kind === 'undeclared reviewer') return reply([{ ...approvals, user: { ...user, id: 77 } }]);
    if (kind === 'comment') return reply([{ ...approvals, state: 'COMMENTED', body: 'approve' }]);
    if (kind === 'stale approval') return reply([{ ...approvals, commit_id: original }]);
    if (kind === 'bot') return reply([{ ...approvals, user: { ...user, type: 'Bot' } }]);
    if (kind === 'dismissed') return reply([approvals, { ...approvals, state: 'DISMISSED' }]);
    if (kind === 'changes requested') return reply([approvals, { ...approvals, state: 'CHANGES_REQUESTED' }]);
    return reply([approvals]);
  };
  const flow = async () => {
    const review = reviewPulls(
      {
        id: repo.id,
        step: kind === 'credential in title' ? credential : 'audit',
        app: 'app',
        token: 'test-host-only',
        target: { repository: 'owner/code', destination: 'main', operators: [user.id] },
        record: (entry: (typeof history)[number]) => history.push(entry),
        announce: (url: string) => announced.push(url),
      },
      send,
      async () => {
        waits++;
        if (kind !== 'three approvals' || waits > 3) throw Error('end of fixture');
      },
    );
    const stages = kind === 'unexpected order' ? ['plan'] : ['intent', 'spec', 'plan'];
    for (const [index, stage] of stages.entries()) {
      const commit = String(index + 5).repeat(40);
      await review(stage, kind === 'credential in page' ? credential : 'Page ' + stage + '\u202e', commit);
      assert.ok(pages[index]!.includes(commit));
      assert.ok(pages[index]!.includes('Page ' + stage + '\\u{202e}'));
      assert.equal(announced[index], 'https://github.com/owner/code/pull/' + (index + 1));
      assert.equal(history.at(-1)?.commit, commit);
    }
  };
  if (['three approvals', 'approval on page two', 'private repository'].includes(kind)) {
    await flow();
    assert.deepEqual(
      history.map((entry) => entry.state),
      Array(3).fill(['proposed', 'approved']).flat(),
    );
    assert.equal(waits, kind === 'three approvals' ? 3 : 0);
    assert.ok(pages[2]!.includes('draft pull request only'));
  } else {
    await assert.rejects(flow(), { message: 'SPEC_REVIEW_PULL_REFUSED' });
    if (kind === 'changed visibility') {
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
  }
  assert.doesNotMatch(JSON.stringify(history), /Page |test-host-only|private upstream/);
});
