// Only the trusted host writes this private bare repository. The models see neither its directory nor a
// Git index. As with the planning journal, another process with the host's own privileges is trusted.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { findWrittenCredential } from './credential-shapes.js';
import { machineIndependentGitEnvironment } from './git-closed.js';
import { PASS_IDENTITY } from './pass-commit.js';
import { ownedPrivately } from './private-text.js';
import { hostGit } from './tree-fingerprint.js';

const stages = ['intent', 'spec', 'plan'] as const;
export type LocalStage = (typeof stages)[number];
/** Host-only port. The reviewer must verify a human decision on the exact proposal or reject. */
export type LocalReview = (
  stage: LocalStage,
  page: string,
  commit: string,
  originalPage?: string,
  requireExistingPull?: boolean,
) => Promise<void>;
type Files = Readonly<Record<string, string>>;
const artifacts: Record<LocalStage, string[]> = {
  intent: ['intent.md'],
  spec: ['spec.md', 'define.json', 'define-review.json'],
  plan: ['plan.md', 'reviewed-plan.json', 'grounded-policy.json'],
};
const tip = 'refs/heads/stages';
const proposed = (stage: LocalStage) => `refs/proposed/${stage}`;
const approved = (stage: LocalStage) => `refs/approved/${stage}`;
const refusal = 'LOCAL_STAGE_INVALID';

function check(condition: unknown): asserts condition {
  if (!condition) throw Error(refusal);
}

function privateDirectory(path: string) {
  const stat = lstatSync(path);
  check(stat.isDirectory() && ownedPrivately(process.getuid!())(stat) && realpathSync(path) === path);
}

function checkStorage(directory: string) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const stat = lstatSync(path);
    check(stat.uid === process.getuid!() && (stat.mode & 0o022) === 0);
    if (stat.isDirectory()) checkStorage(path);
    else check(stat.isFile() && stat.nlink === 1);
  }
}

type Git = (args: string[], input?: string) => string;

function privateOperation<T>(action: () => T): T {
  try {
    return action();
  } catch {
    // Neither private paths nor diagnostics containing rejected text may cross the command boundary.
    throw Error(refusal);
  }
}

function archive<T>(home: string, create: boolean, action: (git: Git) => T): T {
  return privateOperation(() => {
    privateDirectory(home);
    const root = join(home, '.stages.git');
    if (create) mkdirSync(root, { mode: 0o700 });
    privateDirectory(root);
    checkStorage(root);
    const env = machineIndependentGitEnvironment({
      GIT_DIR: '.',
      GIT_NO_LAZY_FETCH: '1',
      GIT_AUTHOR_NAME: PASS_IDENTITY.name,
      GIT_AUTHOR_EMAIL: PASS_IDENTITY.email,
      GIT_COMMITTER_NAME: PASS_IDENTITY.name,
      GIT_COMMITTER_EMAIL: PASS_IDENTITY.email,
    });
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const git: Git = (args, input) =>
      decoder.decode(
        hostGit(refusal, root, args, env, 60_000, input === undefined ? undefined : Buffer.from(input)),
      );
    if (create) git(['init', '--bare', '--template=', '--initial-branch=stages', '--object-format=sha1']);
    else git(['fsck', '--strict', '--no-dangling']);
    return action(git);
  });
}

interface Revision {
  stage: LocalStage;
  commit: string;
  parent: string | null;
  accepted: boolean;
  entries: string[];
}

/** Reconstruct the one allowed history. Every parent must retain its own approval and all its blobs. */
function history(git: Git): Revision[] {
  const refs = git(['for-each-ref', '--format=%(refname) %(objectname) %(symref)']).split('\n');
  const expected: string[] = [];
  const revisions: Revision[] = [];
  const names: string[] = [];
  for (const line of git(['rev-list', '--reverse', '--parents', tip]).trim().split('\n')) {
    const stage = stages[revisions.length];
    const previous = revisions.at(-1);
    const parent = previous?.commit ?? null;
    const [commit] = line.split(' ');
    check(stage && commit && line === (parent ? `${commit} ${parent}` : commit));
    check(!previous || previous.accepted);
    expected.push(`${proposed(stage)} ${commit} `);
    const approval = `${approved(stage)} ${commit} `;
    const accepted = refs.includes(approval);
    if (accepted) expected.push(approval);
    const entries = git(['ls-tree', commit]).split('\n');
    check(entries.pop() === '');
    names.push(...artifacts[stage]);
    names.sort();
    check(entries.length === names.length);
    entries.forEach((entry, index) => {
      check(/^100644 blob [0-9a-f]{40}\t/.test(entry) && entry.split('\t')[1] === names[index]);
    });
    check(previous?.entries.every((entry) => entries.includes(entry)) ?? true);
    revisions.push({ stage, commit, parent, accepted, entries });
  }
  expected.push(`${tip} ${revisions.at(-1)!.commit} `, '');
  check(expected.sort().join('\n') === refs.sort().join('\n'));
  return revisions;
}

function revision(git: Git, stage: LocalStage) {
  const found = history(git).find((record) => record.stage === stage);
  check(found);
  return found;
}

function checkedFiles(stage: LocalStage, files: Files) {
  const names = artifacts[stage];
  check(Object.keys(files).length === names.length);
  return names.map((name) => {
    const text = files[name];
    check(Object.hasOwn(files, name) && typeof text === 'string' && Buffer.from(text).toString() === text);
    check(!findWrittenCredential(text));
    return { name, text };
  });
}

export function recordLocalStage(home: string, stage: LocalStage, files: Files, parent: string | null) {
  // Reject invalid input before creating a repository that would block the corrected proposal.
  const pages = privateOperation(() => checkedFiles(stage, files));
  if (stage !== 'intent') return commitStage(home, stage, files, parent, pages);
  check(parent === null);
  return privateOperation(() => {
    privateDirectory(home);
    const target = join(home, '.stages.git');
    // Keep an interrupted init or ref transaction outside the name read by the next launcher.
    const staged = mkdtempSync(join(home, '.intent-'));
    try {
      const commit = commitStage(staged, stage, files, parent, pages);
      // The planning lease excludes other writers. Refuse even a dangling link or empty directory.
      check(!lstatSync(target, { throwIfNoEntry: false }));
      renameSync(join(staged, '.stages.git'), target);
      return commit;
    } finally {
      rmSync(staged, { recursive: true });
    }
  });
}

function commitStage(
  home: string,
  stage: LocalStage,
  files: Files,
  parent: string | null,
  pages: ReturnType<typeof checkedFiles>,
) {
  return archive(home, stage === 'intent', (git) => {
    const past = stage === 'intent' ? [] : history(git);
    const prior = past.at(-1);
    check(stage === stages[past.length] && (prior?.commit ?? null) === parent && (!prior || prior.accepted));
    const entries = pages.map(({ name, text }) => {
      const blob = git(['hash-object', '-w', '--no-filters', '--stdin'], text).trim();
      return `100644 blob ${blob}\t${name}`;
    });
    const all = [...(prior?.entries ?? []), ...entries];
    const tree = git(['mktree'], all.join('\n') + '\n').trim();
    // A second session proposing identical bytes in the same second must still need its own decision.
    const commit = git([
      'commit-tree',
      '--no-gpg-sign',
      tree,
      ...(parent ? ['-p', parent] : []),
      '-m',
      `Propose ${stage} (${randomUUID()})`,
    ]).trim();
    const commands = [`create ${proposed(stage)} ${commit}`];
    if (prior) {
      commands.push(
        `verify ${approved(prior.stage)} ${prior.commit}`,
        `update ${tip} ${commit} ${prior.commit}`,
      );
    } else commands.push(`create ${tip} ${commit}`);
    git(['update-ref', '--no-deref', '--stdin'], commands.join('\n') + '\n');
    verifyLocalStage(home, stage, files, parent, commit);
    return commit;
  });
}

export function verifyLocalStage(
  home: string,
  stage: LocalStage,
  files: Files,
  parent: string | null,
  commit: string,
): void {
  archive(home, false, (git) => {
    const record = revision(git, stage);
    check(record.commit === commit && record.parent === parent);
    for (const { name, text } of checkedFiles(stage, files)) {
      check(git(['cat-file', 'blob', `${commit}:${name}`]) === text);
    }
  });
}

export function localStageCommit(home: string, stage: LocalStage): string {
  return archive(home, false, (git) => revision(git, stage)).commit;
}

/** Under the planning lease, reopen only the original Intent before Define started.
 * The caller must recheck the same pull even if its approval reached Git before interruption. */
export function interruptedIntentCommit(home: string, page: string): string | undefined {
  const stored = privateOperation(() => lstatSync(join(home, '.stages.git'), { throwIfNoEntry: false }));
  if (!stored) return;
  return archive(home, false, (git) => {
    const past = history(git);
    check(past.length === 1);
    const commit = past[0]!.commit;
    check(git(['cat-file', 'blob', commit + ':intent.md']) === page);
    return commit;
  });
}

/** Reopen review only for a proposed Plan with both parents accepted and no Plan decision. */
export function pendingPlanCommit(home: string): string {
  return archive(home, false, (git) => {
    const record = revision(git, 'plan');
    check(!record.accepted);
    return record.commit;
  });
}

export function readLocalIntent(home: string): string {
  return archive(home, false, (git) =>
    git(['cat-file', 'blob', revision(git, 'intent').commit + ':intent.md']),
  );
}

/** One history traversal per check. The tip must still carry the exact blobs of both approved parents. */
export function verifiedPlanRevision(home: string, featureDigest: string, spec: Files, plan: Files) {
  return archive(home, false, (git) => {
    const record = revision(git, 'plan');
    const read = (file: string) => git(['cat-file', 'blob', record.commit + ':' + file]);
    check(createHash('sha256').update(read('intent.md')).digest('hex') === featureDigest);
    for (const { name, text } of [...checkedFiles('spec', spec), ...checkedFiles('plan', plan)])
      check(read(name) === text);
    return record.commit;
  });
}

/** Called only after a verified decision. Repeating the same decision can never move the ref. */
export function acceptLocalStage(home: string, stage: LocalStage, commit: string): void {
  archive(home, false, (git) => {
    const record = revision(git, stage);
    check(record.commit === commit);
    if (record.accepted) return;
    git(
      ['update-ref', '--no-deref', '--create-reflog', '--stdin'],
      `verify ${tip} ${commit}\nverify ${proposed(stage)} ${commit}\ncreate ${approved(stage)} ${commit}\n`,
    );
  });
}

export function requireLocalAcceptance(home: string, stage: LocalStage, commit: string): void {
  archive(home, false, (git) => {
    const record = revision(git, stage);
    check(record.commit === commit && record.accepted);
  });
}
