import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalIntent, parseIntent, reviewFolder } from '@architect-os/contracts';
import { loadIntentForm } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../../packages/sandbox/src/tree-fingerprint.js';
import { Then } from './helpers.js';

const adapter = () => import(new URL('../../scripts/hosted-grounding.mjs', import.meta.url).href);
const step = 'demo';
const prefix = reviewFolder(step) + '/';
const intent = prefix + 'intent.md';
const sha = (text: string) => hash('sha256', text);

Then('Define observes the committed intent and cleans its copy on success and refusal', async () => {
  const { observe } = await adapter();
  const repo = mkdtempSync(join(tmpdir(), 'grounding-'));
  const git = (...args: string[]) =>
    hostGit('test', repo, args, machineIndependentGitEnvironment(), 60_000).toString().trim();
  const commit = () => {
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    mkdirSync(join(repo, prefix), { recursive: true });
    const text =
      '# Intent: Extend clsx\nAuthor: Team\nStatus: ready\n\n## Problem\nSets are ignored.\n\n## Proposed outcome\nSupport Sets.\n\n## Affected users and systems\nDevelopers.\n\n## Constraints\nPreserve size.\n';
    const form = loadIntentForm();
    const feature = canonicalIntent(form, parseIntent(form, text)).trim();
    const accepted = { source_sha256: sha(text), feature_sha256: sha(feature) };
    writeFileSync(join(repo, intent), text);
    writeFileSync(join(repo, '.gitattributes'), 'other export-ignore\n');
    writeFileSync(join(repo, 'other'), Buffer.from([0, 255]));
    const execution_sha = commit();
    const tree = git('rev-parse', 'HEAD^{tree}');
    writeFileSync(join(repo, intent), 'another revision');
    symlinkSync('other', join(repo, 'link'));
    const unsafe = commit();
    const decision = { step, execution_sha, accepted };
    const folders: string[] = [];
    const graph = {
      async grounding(dir: string, snapshot: object, description: string) {
        folders.push(dir);
        assert.deepEqual(snapshot, { commit: execution_sha, tree });
        assert.deepEqual(readFileSync(join(dir, 'other')), Buffer.from([0, 255]));
        assert.equal(readFileSync(join(dir, intent), 'utf8'), text);
        assert.equal(existsSync(join(dir, '.git')), false);
        assert.equal(description, feature);
        if (folders.length > 1) throw Error('reader refused');
        return 'observed';
      },
    };
    const before = readdirSync(repo);
    assert.equal(await observe(repo, repo, decision, graph), 'observed');
    await assert.rejects(observe(repo, repo, decision, graph), /reader refused/);
    await assert.rejects(
      observe(repo, repo, { ...decision, execution_sha: unsafe }, graph),
      /SPEC_GROUNDING_INVALID/,
    );
    await assert.rejects(
      observe(repo, repo, { ...decision, accepted: { ...accepted, feature_sha256: sha('other') } }, graph),
      /SPEC_INTENT_CHANGED/,
    );
    assert.equal(folders.length, 2);
    assert.deepEqual(readdirSync(repo), before);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

Then('Plan and Build recover the original Spec reservation across pushes and reverts', async () => {
  const { specBase } = await adapter();
  const spec = ['spec.md', 'define.json', 'define-review.json'].map((name) => prefix + name);
  const plan = ['plan.md', 'reviewed-plan.json', 'policy.json'].map((name) => prefix + name);
  const history = [[intent], ['readme'], spec, plan, plan, spec, spec, plan];
  const id = (index: number) => index.toString().repeat(40);
  const commit = async (value: string) => ({
    sha: value,
    paths: history[Number(value[0])],
    parents: [id(Number(value[0]) - 1), id(9)],
  });
  for (const index of [2, 3, 4, 6, 7])
    assert.equal(await specBase({ commit }, step, id(index)), id(index >= 6 ? 5 : 0));
  for (const change of [
    { paths: 'truncated' },
    { sha: id(9) },
    { paths: spec.slice(1) },
    { parents: [id(2)] },
    { parents: [] },
  ])
    await assert.rejects(
      specBase({ commit: async (value: string) => ({ ...(await commit(value)), ...change }) }, step, id(2)),
      /SPEC_GROUNDING_INVALID/,
    );
});

Then('the loop accepts only the unique matching Spec reservation from GitHub Actions', async () => {
  const { reservedDigest } = await adapter();
  const { assertFreshSpecAttempt } = await import(
    new URL('../../scripts/spec-attempt.mjs', import.meta.url).href
  );
  const base = 'a'.repeat(40);
  const feature = sha('feature');
  const digest = sha('graph');
  let check: Record<string, unknown> = {};
  await assertFreshSpecAttempt(
    {
      STAGE: 'spec',
      STEP: step,
      GITHUB_REPOSITORY: 'cdeust/architect-os',
      GITHUB_TOKEN: 'fixture',
      EXECUTION_SHA: base,
      GITHUB_RUN_ID: '123',
      GITHUB_RUN_ATTEMPT: '2',
      DEFINE_GROUNDING_SHA256: digest,
      INTENT_FEATURE_SHA256: feature,
    },
    async (_url: string, init: RequestInit) => {
      if (init.method === 'GET') return Response.json({ total_count: 0, check_runs: [] });
      check = { ...JSON.parse(String(init.body)), app: { id: 15368, slug: 'github-actions' }, id: 1 };
      return Response.json(check, { status: 201 });
    },
  );
  const read = (change: object = {}, count = 1, paged = false) =>
    reservedDigest({ token: 'fixture' }, base, step, feature, async (url: string, init: RequestInit) => {
      assert.match(
        url,
        new RegExp('/commits/' + base + '/check-runs[?]check_name=loop[+]%2F[+]Spec[+]attempt&filter=all'),
      );
      assert.equal(init.redirect, 'error');
      return Response.json(
        { total_count: count, check_runs: [{ ...check, ...change }] },
        paged ? { headers: { link: 'more' } } : {},
      );
    });
  assert.equal(await read(), digest);
  assert.equal(await read({ external_id: '123:2' }), 'legacy');
  for (const change of [
    { app: { id: 1, slug: 'github-actions' } },
    { app: { id: 15368, slug: 'other' } },
    { name: 'loop / Plan attempt' },
    { head_sha: 'b'.repeat(40) },
    { status: 'queued' },
    { conclusion: 'failure' },
    { external_id: '123:2:' },
    { external_id: '123:2:demo:' + feature + ':legacy' },
    { external_id: '123:2:other:' + feature + ':' + digest },
    { external_id: '123:2:demo:' + sha('other') + ':' + digest },
  ])
    await assert.rejects(read(change), /SPEC_GROUNDING_INVALID/);
  for (const count of [0, 2]) await assert.rejects(read({}, count), /SPEC_GROUNDING_INVALID/);
  await assert.rejects(read({}, 1, true), /SPEC_GROUNDING_INVALID/);
});
