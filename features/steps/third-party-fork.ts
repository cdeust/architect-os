import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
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
import { PassThrough } from 'node:stream';
import { Then, When } from '@cucumber/cucumber';
import type { DeliveryEntry } from '../../tools/deliver/src/domain/ports.js';
import type { ArchitectWorld } from '../support/world.js';
import {
  e2e,
  gitClean,
  hostDelivers,
  preparedTarget,
  sha256Text,
  TARGET_REPO,
  type E2EState,
} from './third-party-delivery.js';

// The third-party delivery whose pull request comes from a fork of the operator (docs/design/journal/506.md): the same
// Define, Plan, admission and Step as third-party-delivery.ts, then the publication of one commit on another remote.

const FORK_REPO = 'operator/example-third-party';
const BRANCH = 'aos/delivery';
const TITLE = 'Export the delivered flag';
const BODY = 'The helper was missing.\n\nWritten with the help of an AI, read and tested by me.\n';
/** The check of the Step, which the target declares whole: the host plays it again on the published commit. */
const CHECK = { name: 'test', command: ['node', '-e', 'process.exit(0)'], limitSeconds: 60 };

type Fixture = ReturnType<typeof preparedTarget>;
const forkOf = (root: string): string => join(root, 'fork.git');

When(
  /^the operator prepares the clone of a repository they do not own, whose (host|maintainer) wrote its ledger, and a target that names their fork$/,
  function (this: ArchitectWorld, ledger: 'host' | 'maintainer') {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-e2e-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const fixture: Fixture = preparedTarget(root, ledger);
    mkdirSync(forkOf(root));
    gitClean(forkOf(root), ['init', '--quiet', '--bare']);
    gitClean(fixture.worktree, ['remote', 'add', 'fork', `https://github.com/${FORK_REPO}.git`]);
    const target = JSON.parse(readFileSync(fixture.targetPath, 'utf8')) as {
      requires: { step: { checks: unknown } };
      publication?: unknown;
    };
    target.requires.step.checks = [CHECK];
    target.publication = {
      repository: FORK_REPO,
      remote: 'fork',
      author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
      content: 'change',
    };
    const text = JSON.stringify(target);
    writeFileSync(fixture.targetPath, text);
    fixture.targetSha256 = sha256Text(text);
    this.state['policyFixture'] = fixture;
  },
);

/** The commit the fork holds for the branch of the step: the scripted forge sees what the scenario pushed. */
function answersOf(commit: string): Record<string, unknown> {
  const json = (value: unknown) => ({ stdout: JSON.stringify(value) });
  const pull = {
    number: 7,
    html_url: `https://github.com/${TARGET_REPO}/pull/7`,
    state: 'open',
    title: TITLE,
    body: '@fixture:posted-body@',
    draft: false,
    head: { ref: BRANCH, sha: commit, repo: { full_name: FORK_REPO } },
    base: { ref: 'main' },
    user: { login: 'operator' },
  };
  return {
    [`repos/${TARGET_REPO}`]: json({ full_name: TARGET_REPO }),
    [`repos/${FORK_REPO}`]: json({
      full_name: FORK_REPO,
      parent: { full_name: TARGET_REPO },
      permissions: { push: true },
    }),
    [`repos/${FORK_REPO}/git/matching-refs/heads/${BRANCH}`]: json([
      { ref: `refs/heads/${BRANCH}`, object: { sha: commit } },
    ]),
    [`repos/${TARGET_REPO}/pulls`]: json([]),
    [`--method POST repos/${TARGET_REPO}/pulls`]: {
      ...json(pull),
      then: { [`repos/${TARGET_REPO}/pulls/7`]: json(pull) },
    },
  };
}

/** The operator writes the text, types the word, and the check of the target runs for real on the published commit. */
async function publish(s: E2EState): Promise<string[]> {
  const text = join(s.root, 'for-the-maintainer.md');
  writeFileSync(text, `${TITLE}\n\n${BODY}`);
  const played: string[] = [];
  const stdin = Object.assign(new PassThrough(), { isTTY: true });
  stdin.end('publish\n');
  await hostDelivers(s, {
    argv: ['delivery', '--text', text],
    remotes: { [TARGET_REPO]: s.bare, [FORK_REPO]: forkOf(s.root) },
    answers: answersOf('unknown'),
    env: {},
    stdin,
    terminal: true,
    player:
      (worktree) =>
      async ({ name, command }) => {
        const commit = gitClean(worktree, ['rev-parse', 'HEAD']).trim();
        played.push(`${name} ${commit} ${existsSync(join(worktree, 'steps')) ? 'with' : 'without'} steps`);
        writeFileSync(s.ghAnswersFile, JSON.stringify(answersOf(commit)));
        const { status } = spawnSync(command[0]!, command.slice(1), { cwd: worktree });
        return {
          name,
          command,
          durationSeconds: 1,
          exitCode: status,
          stopped: false,
          cut: false,
          output: '',
          passed: status === 0,
        };
      },
  });
  return played;
}

When('the operator publishes the reviewed step from the fork', async function (this: ArchitectWorld) {
  const s = e2e(this);
  this.state['maintainerRefs'] = gitClean(s.bare, ['for-each-ref']);
  this.state['played'] = await publish(s);
});

const refs = (bare: string): string =>
  gitClean(bare, ['for-each-ref', '--format=%(refname) %(objectname)']).trim();

Then(
  "the fork receives one commit on the maintainer's, by the operator, that holds the reviewed change and nothing of the host",
  function (this: ArchitectWorld) {
    const s = e2e(this);
    assert.equal(s.deliverExit, 0, s.deliverStderr);
    const fork = forkOf(s.root);
    const commit = refs(fork).split(' ')[1]!;
    assert.equal(refs(fork), `refs/heads/${BRANCH} ${commit}`);
    assert.deepEqual(this.state['played'], [`test ${commit} without steps`]);
    assert.equal(
      gitClean(fork, ['log', '--format=%an <%ae>|%cn <%ce>|%s|%P', `${s.baseCommit}..${commit}`]),
      `Ada Lovelace <ada@example.invalid>|Ada Lovelace <ada@example.invalid>|${TITLE}|${s.baseCommit}\n`,
    );
    // The published tree is the reviewed one without our folders, entry by entry.
    const kept = gitClean(s.worktree, ['ls-tree', '-r', s.passCommit])
      .split('\n')
      .filter((entry) => !/\t(steps|reflection)\//.test(entry));
    assert.deepEqual(gitClean(fork, ['ls-tree', '-r', commit]).split('\n'), kept);
    // Not one object of the host reached the fork.
    const held = new Set(
      gitClean(fork, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']).split('\n'),
    );
    const hidden = gitClean(s.worktree, [
      'ls-tree',
      '-r',
      '--object-only',
      s.passCommit,
      'steps/',
      'reflection/',
    ]);
    const secret = [s.passCommit, ...hidden.trim().split('\n')];
    assert.ok(secret.length > 3);
    assert.deepEqual(
      secret.filter((object) => held.has(object)),
      [],
    );
  },
);

Then(
  'the repository of the maintainer received nothing but one pull request, whose text is the one of the operator',
  function (this: ArchitectWorld) {
    const s = e2e(this);
    assert.equal(gitClean(s.bare, ['for-each-ref']), this.state['maintainerRefs']);
    const posts = readFileSync(`${s.ghAnswersFile}.argv`, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[])
      .filter((argv) => argv.includes('POST'));
    assert.deepEqual(posts, [
      [
        'api',
        '--method',
        'POST',
        `repos/${TARGET_REPO}/pulls`,
        '-f',
        `head=operator:${BRANCH}`,
        '-f',
        'base=main',
        '-f',
        `title=${TITLE}`,
        '-f',
        `body=${BODY}`,
        '-F',
        'draft=false',
      ],
    ]);
  },
);

Then(
  'the delivery says which published commit answers to which reviewed one',
  function (this: ArchitectWorld) {
    const s = e2e(this);
    const entry = JSON.parse(s.deliverStdout.trim()) as DeliveryEntry;
    assert.equal(entry.outcome, 'delivered');
    assert.equal(entry.hash, s.passCommit);
    assert.equal(entry.publication!.commit, refs(forkOf(s.root)).split(' ')[1]);
    assert.equal(entry.publication!.base, s.baseCommit);
    assert.equal(entry.pullRequest!.url, `https://github.com/${TARGET_REPO}/pull/7`);
  },
);

When('the fork already holds other work under the branch of the step', function (this: ArchitectWorld) {
  const s = e2e(this);
  gitClean(s.worktree, ['push', '--quiet', forkOf(s.root), `${s.baseCommit}:refs/heads/${BRANCH}`]);
  this.state['forkRefs'] = refs(forkOf(s.root));
});

Then(
  'the publication is refused before any push as {string}',
  function (this: ArchitectWorld, reason: string) {
    const s = e2e(this);
    assert.equal(s.deliverExit, 1, s.deliverStderr);
    assert.deepEqual(JSON.parse(s.deliverStdout), { outcome: 'stopped', phase: 'préalables', reason });
    assert.equal(refs(forkOf(s.root)), this.state['forkRefs'] ?? '');
    assert.equal(gitClean(s.bare, ['for-each-ref']), this.state['maintainerRefs']);
    assert.deepEqual(this.state['played'], []);
    assert.ok(!readFileSync(`${s.ghAnswersFile}.argv`, 'utf8').includes('POST'));
  },
);
