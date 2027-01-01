import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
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

Then('the private review forge handles {string} without interactive input', async function (kind: string) {
  const { reviewPulls } = await import(new URL('../../scripts/local-review-pulls.mjs', import.meta.url).href);
  const repo = { id: 42, full_name: 'owner/reviews', private: true, default_branch: 'main', archived: false };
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
    const prefix = 'https://api.github.com/repos/owner/reviews';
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
        private: kind !== 'public repository',
        ...(kind === 'renamed repository' && { full_name: 'owner/renamed' }),
        ...(kind === 'transferred name' && { id: 43 }),
      });
    }
    if (path === '/git/ref/heads/main') return reply({ object: { type: 'commit', sha: base } });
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
        repository: kind === 'wrong owner' ? 'other/reviews' : repo.full_name,
        id: repo.id,
        step: 'audit',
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
      await review(stage, 'Page ' + stage + '\u202e', commit);
      assert.ok(pages[index]!.includes(commit));
      assert.ok(pages[index]!.includes('Page ' + stage + '\\u{202e}'));
      assert.equal(announced[index], 'https://github.com/owner/reviews/pull/' + (index + 1));
      assert.equal(history.at(-1)?.commit, commit);
    }
  };
  if (kind === 'three approvals' || kind === 'approval on page two') {
    await flow();
    assert.deepEqual(
      history.map((entry) => entry.state),
      Array(3).fill(['proposed', 'approved']).flat(),
    );
    assert.equal(waits, kind === 'three approvals' ? 3 : 0);
    assert.ok(pages[2]!.includes('draft pull request only'));
  } else {
    await assert.rejects(flow(), { message: 'SPEC_REVIEW_PULL_REFUSED' });
    assert.ok(!history.some((entry) => entry.state === 'approved'));
    if (
      [
        'wrong owner',
        'personal token',
        'public repository',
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
