import assert from 'node:assert/strict';
import { proposeIntent } from '../../src/application/propose-intent.js';
import type { IntentForge } from '../../src/domain/ports.js';
import type { Target } from '../../src/domain/target.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { chmodSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deliverDependencies, runDeliver, type DeliverDependencies } from '../../src/main.js';
import { gitFixture } from './git-fixture.js';
import { ghForge, pullText, REPO, type GhForgeFixture } from './gh-fixture.js';
import { temporaryDirectory } from './fixtures.js';
import { Given, Then, When, type DeliverWorld } from './support.js';
import { COMMITTED_TARGET } from './target.js';

const BASE = 'a'.repeat(40);
const TREE = 'b'.repeat(40);
const UPDATED = 'c'.repeat(40);
const TIP = 'd'.repeat(40);
const STEP = 'step/demo';
const HEAD = 'intent/demo';
const TEXT = `# Intent: Démo
Author: Team
Status: ready

## Problem
Publishing a proposal by hand loses its provenance.
## Proposed outcome
Open a PR on the step.
## Affected users and systems
The originator.
## Constraints
Leave the destination untouched.
`;
interface Attempt {
  gh: GhForgeFixture;
  deps: DeliverDependencies;
  stdout: string;
  stderr: string;
  code?: number;
}
const attempt = (w: DeliverWorld) => w.state['proposal'] as Attempt;
const ref = (name: string, sha: string) => ({ ref: 'refs/heads/' + name, object: { sha } });
const reply = (value: unknown) => ({ stdout: JSON.stringify(value) });

function intentTarget(condition: string): Target {
  const target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')) as Target;
  if (condition === 'committed App') return target;
  target.requires.identity = 'operator';
  // A proposal authored by the operator needs a second declared reviewer in this fixture.
  if (condition !== 'only operator') target.operators = [3167767, 7];
  return target;
}

Given('the launcher and the forge for a {string} intent', function (condition: string) {
  const git = gitFixture(this);
  const target = 'tools/deliver/targets/architect-os.json';
  git.commitFile('root', undefined, target, JSON.stringify(intentTarget(condition)));
  git.checkout('root');
  const gh = ghForge(this);
  const file = join(realpathSync(temporaryDirectory(this)), 'intent.md');
  if (condition !== 'missing')
    writeFileSync(file, condition === 'draft' ? TEXT.replace('ready', 'draft') : TEXT);
  const argv = ['--intent', condition === 'bad name' ? '../demo' : 'demo', file];
  if (condition === 'extra') argv.push('unused');
  if (condition === 'no file') argv.pop();
  if (condition === 'relative') argv[2] = 'relative.md';
  if (condition === 'no name') argv.splice(1);
  if (condition === 'checkout') {
    chmodSync(git.work, 0o700);
    writeFileSync(join(git.work, 'draft.md'), TEXT);
    argv[2] = join(git.work, 'draft.md');
  }
  if (condition === 'moved target') writeFileSync(join(git.work, target), '{}');
  const a: Attempt = {
    gh,
    stdout: '',
    stderr: '',
    deps: {
      ...deliverDependencies(process),
      argv,
      launcher: { root: git.work, target },
      gh: { program: gh.program, prefix: gh.prefix },
      stdout: { write: (text: string) => (a.stdout += text) },
      stderr: { write: (text: string) => (a.stderr += text) },
    },
  };
  if (condition === 'bad config') a.deps = { ...a.deps, config: file };
  if (condition === 'bad environment')
    a.deps = { ...a.deps, env: { ARCHITECT_OS_HOST_XDG_CONFIG_HOME: 'invalid' } };
  this.state['proposal'] = a;
  const prefix = 'repos/' + REPO + '/';
  const pr = {
    ...pullText(7, HEAD, TIP),
    base: { ref: STEP },
    body: 'Review steps/_review/demo/intent.md. A different declared developer must approve this revision before merge.',
  };
  const answers = gh.prefix[1]!;
  const api = JSON.parse(readFileSync(answers, 'utf8'));
  const refs = prefix + 'git/matching-refs/heads/';
  const post = '--method POST ' + prefix;
  Object.assign(api, {
    user: reply({ id: 3167767, login: 'cdeust' }),
    [refs + 'main']: reply([ref('main', BASE)]),
    [refs + STEP]: reply([]),
    [refs + HEAD]: reply([]),
    [prefix + 'git/commits/' + BASE]: reply({ sha: BASE, tree: { sha: TREE } }),
    [prefix + 'git/trees/' + TREE + '?recursive=1']: reply({
      sha: TREE,
      truncated: false,
      tree: [
        { path: 'steps', type: 'tree', sha: TIP },
        { path: 'steps/demo-extra/plan.md', type: 'blob', sha: TIP },
      ],
    }),
    [post + 'git/trees']: reply({ sha: UPDATED }),
    [post + 'git/commits']: reply({ sha: TIP }),
    [post + 'git/refs']: {
      ...reply(ref(STEP, BASE)),
      then: {
        [refs + STEP]: reply([ref(STEP, BASE)]),
        [post + 'git/refs']: { ...reply(ref(HEAD, TIP)), then: { [refs + HEAD]: reply([ref(HEAD, TIP)]) } },
      },
    },
    [prefix + 'pulls?head=cdeust%3Aintent%2Fdemo&base=step%2Fdemo&state=open&per_page=100']: reply([]),
    [post + 'pulls']: reply(pr),
  });
  if (['resume', 'changed', 'unrelated retry'].includes(condition)) {
    api[refs + STEP] = reply([ref(STEP, BASE)]);
    api[refs + HEAD] = reply([ref(HEAD, TIP)]);
    api[prefix + 'git/commits/' + TIP] = reply({
      sha: condition === 'unrelated retry' ? BASE : TIP,
      tree: { sha: condition === 'changed' ? TREE : UPDATED },
      parents: [{ sha: BASE }],
    });
    api[prefix + 'pulls?head=cdeust%3Aintent%2Fdemo&base=step%2Fdemo&state=open&per_page=100'] = reply([pr]);
  }
  if (condition === 'failed write') api[post + 'git/trees'] = { ...reply({ sha: UPDATED }), exit: 1 };
  if (condition === 'prefixed id') api[post + 'git/commits'] = reply({ sha: 'x' + TIP });
  if (condition === 'suffixed id') api[post + 'git/commits'] = reply({ sha: TIP + 'x' });
  if (condition === 'occupied directory')
    api[prefix + 'git/trees/' + TREE + '?recursive=1'] = reply({
      sha: TREE,
      truncated: false,
      tree: [{ path: 'steps/demo/README.md', type: 'blob', sha: TIP }],
    });
  if (condition === 'unrelated tree')
    api[prefix + 'git/trees/' + TREE + '?recursive=1'] = reply({ sha: BASE, truncated: false, tree: [] });
  if (condition === 'unrelated commit')
    api[prefix + 'git/commits/' + BASE] = reply({ sha: TIP, tree: { sha: TREE } });
  if (condition === 'truncated' || condition.startsWith('cut tree')) {
    // GitHub cuts the whole tree, then the folder `steps` with everything below it: each folder is then read alone.
    const [folder, deep] = ['7'.repeat(40), '8'.repeat(40)];
    const tree = (sha: string, below: string, truncated: boolean, rows: [string, string, string][]) => {
      api[prefix + 'git/trees/' + sha + below] = reply({
        sha,
        truncated,
        tree: rows.map(([path, type, id]) => ({ path, type, sha: id })),
      });
    };
    tree(TREE, '?recursive=1', true, [['README.md', 'blob', TIP]]);
    tree(TREE, '', condition === 'truncated', [
      ['README.md', 'blob', TIP],
      ['steps', 'tree', folder],
    ]);
    tree(folder, '?recursive=1', true, []);
    tree(folder, '', false, [['demo' + condition.slice('cut tree'.length), 'tree', deep]]);
    tree(deep, '?recursive=1', false, [
      ['docs', 'tree', TIP],
      ['docs/plan.md', 'blob', TIP],
    ]);
  }
  if (condition === 'invalid operator') api.user = reply({ id: 0, login: 'private-response' });
  if (condition === 'different actor') api.user = reply({ id: 42, login: 'other' });
  if (condition === 'prefix only') api[refs + 'main'] = reply([ref('main2', BASE)]);
  if (condition === 'step moved') api[refs + STEP] = reply([ref(STEP, TIP)]);
  if (condition === 'malformed') api[post + 'git/commits'] = reply({ sha: 'not-a-sha' });
  if (condition === 'wrong parent' || condition === 'extra parent') {
    api[refs + HEAD] = reply([ref(HEAD, TIP)]);
    api[prefix + 'git/commits/' + TIP] = reply({
      sha: TIP,
      tree: { sha: UPDATED },
      parents: condition === 'wrong parent' ? [{ sha: TIP }] : [{ sha: BASE }, { sha: TIP }],
    });
  }
  if (condition === 'other author') api[post + 'pulls'] = reply({ ...pr, user: { login: 'other' } });
  if (condition === 'wrong ref') api[post + 'git/refs'] = reply(ref('main', BASE));
  if (condition === 'wrong sha') api[post + 'git/refs'] = reply(ref(STEP, TIP));
  if (condition === 'unknown repository')
    api[prefix.slice(0, -1)] = reply({ full_name: 'another/repository' });
  writeFileSync(answers, JSON.stringify(api));
});
Then('the paths of the base are {string}', function (paths: string) {
  assert.deepEqual(attempt(this).gh.forge.snapshot(BASE), { tree: TREE, paths: paths.split(', ') });
});
Then('the intent adapter refuses the {string} read with {string}', function (read: string, message: string) {
  const { forge } = attempt(this).gh;
  const reads = new Map<string, () => unknown>([
    ['operator', () => forge.operator()],
    ['snapshot', () => forge.snapshot(BASE)],
    ['retry', () => forge.matchesCommit(TIP, BASE, UPDATED)],
  ]);
  const call = reads.get(read);
  assert.ok(call);
  assert.throws(call, { message });
});
When('the host proposes the intent', async function () {
  const a = attempt(this);
  a.code = await runDeliver(a.deps);
});
Then('the intent stops before publication with {string}', function (reason: string) {
  const a = attempt(this);
  assert.equal(a.stderr, 'architect-os deliver: ' + reason + '\n');
  assert.equal(a.stdout, '');
  assert.equal(a.code, 2);
  assert.deepEqual(a.gh.asked(), []);
});
Then('the only publication is a request to merge the exact intent into the new step', function () {
  const a = attempt(this);
  assert.equal(a.stderr, '');
  assert.equal(a.code, 0);
  assert.equal(
    a.stdout,
    JSON.stringify({
      branch: STEP,
      base: BASE,
      head: TIP,
      url: 'https://github.com/cdeust/architect-os/pull/7',
      created: true,
    }) + '\n',
  );
  const calls = a.gh.asked();
  assert.equal(
    calls.some((c) => c.includes('Démo')),
    false,
  );
  assert.deepEqual(
    readFileSync(a.gh.prefix[1] + '.stdin', 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [
      {
        base_tree: TREE,
        tree: [{ path: 'steps/_review/demo/intent.md', mode: '100644', type: 'blob', content: TEXT }],
      },
      { message: 'Propose the intent for demo', parents: [BASE], tree: UPDATED },
      { ref: 'refs/heads/step/demo', sha: BASE },
      { ref: 'refs/heads/intent/demo', sha: TIP },
    ],
  );
  assert.equal(calls.filter((c) => c.includes('--method POST')).length, 5);
  assert.deepEqual(a.gh.createdArguments(), [
    'api',
    '--method',
    'POST',
    'repos/' + REPO + '/pulls',
    '-f',
    'head=intent/demo',
    '-f',
    'base=step/demo',
    '-f',
    'title=Propose the intent for demo',
    '-f',
    'body=Review steps/_review/demo/intent.md. A different declared developer must approve this revision before merge.',
    '-F',
    'draft=false',
  ]);
});

Then('the intent request is reused without writing a commit, a branch or a pull request', function () {
  const a = attempt(this);
  assert.equal(a.stderr, '');
  assert.equal(a.code, 0);
  assert.deepEqual(JSON.parse(a.stdout), {
    branch: STEP,
    base: BASE,
    head: TIP,
    url: 'https://github.com/cdeust/architect-os/pull/7',
    created: false,
  });
  assert.deepEqual(
    a.gh.asked().filter((c) => c.includes('--method POST')),
    ['api --method POST repos/' + REPO + '/git/trees --input -'],
  );
});
Then(
  'the intent exits {int} with {string} after {int} branch and {int} PR attempts',
  function (code: number, reason: string, branches: number, pulls: number) {
    const a = attempt(this);
    assert.equal(a.stderr, 'architect-os deliver: ' + reason + '\n');
    assert.equal(a.stdout, '');
    assert.equal(a.code, code);
    assert.equal(
      a.gh.asked().filter((c) => c.includes('--method POST repos/' + REPO + '/git/refs')).length,
      branches,
    );
    assert.equal(a.gh.created().length, pulls);
  },
);

// A second adapter on the existing in-memory pull request implementation. Its two objects are fixed by
// this scenario's one repository, one destination and one file. Every write is checked independently.
function memory(condition: string) {
  const target = intentTarget(condition);
  const client = new InMemoryForge(new Journal(), REPO);
  client.acting = 'cdeust';
  client.remote.set('main', BASE);
  const paths = ['steps/other/file'];
  const branches: string[] = [];
  if (condition === 'missing operators') delete target.operators;
  if (condition === 'no operators') target.operators = 'none';
  if (condition === 'application') target.requires.identity = { app: 'robot' };
  if (condition === 'parent') paths.push('steps');
  if (condition === 'review root') paths.push('steps/_review');
  if (condition === 'review folder') paths.push('steps/_review/demo');
  if (condition === 'review alias') paths.push('steps/_REVIEW/demo/plan.md');
  if (condition === 'execution') paths.push('steps/demo/step.json');
  if (condition === 'folder') paths.push('steps/demo');
  if (condition === 'document') paths.push('steps/_review/demo/intent.md');
  if (condition === 'alias') paths.push('Steps/DEMO/README.md');
  if (condition === 'refused') client.refusing = 'refused';
  const forge: IntentForge = {
    canonicalName: () => client.canonicalName(),
    operator: () => ({ id: 3167767, login: 'cdeust' }),
    branchHead: (branch) => client.remote.get(branch),
    snapshot: (base) => {
      assert.equal(base, BASE);
      return { tree: TREE, paths };
    },
    addDocument: (tree, path, content) => {
      assert.deepEqual([tree, path, content], [TREE, 'steps/_review/demo/intent.md', TEXT]);
      return UPDATED;
    },
    commitDocument: (base, tree, message) => {
      assert.deepEqual([base, tree, message], [BASE, UPDATED, 'Propose the intent for demo']);
      return TIP;
    },
    matchesCommit: (tip, base, tree) => tip === TIP && base === BASE && tree === UPDATED,
    createBranch: (name, hash) => {
      assert.equal(client.remote.has(name), false);
      branches.push(name);
      client.remote.set(name, hash);
      if (condition === 'move' && name === HEAD) client.remote.set(STEP, TIP);
    },
    openPullRequest: (request) => client.openPullRequest(request),
  };
  return { client, branches, submit: () => proposeIntent(forge, target, 'demo', TEXT) };
}
Then('the intent in memory refuses {string} with {string}', function (condition: string, reason: string) {
  const seen = memory(condition);
  assert.equal(seen.submit(), reason);
  if (!['move', 'refused'].includes(condition)) assert.deepEqual(seen.branches, []);
  if (condition !== 'refused') assert.deepEqual(seen.client.requests, []);
});
Then('the intent can resume across each publication boundary in memory', function () {
  const { client, submit, branches } = memory('ready');
  client.interrupting = 'before';
  assert.throws(submit, /interrupted/);
  assert.deepEqual(
    [...client.remote],
    [
      ['main', BASE],
      [STEP, BASE],
      [HEAD, TIP],
    ],
  );
  assert.deepEqual(client.pulls, []);
  const result = {
    branch: STEP,
    base: BASE,
    head: TIP,
    url: 'https://github.com/cdeust/architect-os/pull/1',
  };
  assert.deepEqual(submit(), { ...result, created: true });
  assert.deepEqual(submit(), { ...result, created: false });
  assert.deepEqual(branches, [STEP, HEAD]);
  assert.equal(client.pulls.length, 1);
  assert.deepEqual(client.requests[0], {
    head: HEAD,
    base: STEP,
    hash: TIP,
    title: 'Propose the intent for demo',
    body: 'Review steps/_review/demo/intent.md. A different declared developer must approve this revision before merge.',
  });
});
