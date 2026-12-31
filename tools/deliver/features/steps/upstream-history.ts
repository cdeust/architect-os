import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Assembly, TargetRemote, UpstreamRemote } from '../../src/domain/upstream-ports.js';
import { GitAssembly } from '../../src/infrastructure/git-assembly.js';
import { GitRepository } from '../../src/infrastructure/git-repository.js';
import { GitUpstream } from '../../src/infrastructure/git-upstream.js';
import { runToEndBytes } from '../../src/infrastructure/host-process.js';
import { InMemoryAssembly } from '../../src/infrastructure/in-memory-assembly.js';
import { Journal } from '../../src/infrastructure/in-memory-journal.js';
import { InMemoryRepository } from '../../src/infrastructure/in-memory-repository.js';
import { InMemoryUpstream } from '../../src/infrastructure/in-memory-upstream.js';
import { hostOf, temporaryDirectory } from './fixtures.js';
import type { DeliverWorld } from './support.js';

// The two repositories of a proposed branch, the target and the maintainer's, for each adapter: throwaway repositories of
// git, or their doubles.

export const list = (text: string): string[] => (text === '' ? [] : text.split(', '));
export const UNKNOWN_COMMIT = '1'.repeat(40);
export const UPSTREAM_BRANCH = 'master';

/** `<path>` writes a file whose text names the commit, `-<path>` removes it. */
type Edits = readonly string[];

/** What a commit holds at a path, its bytes a character each; `undefined` removes it. */
export type Content =
  string | { readonly text: string; readonly executable: true } | { readonly link: string };
export type Contents = Readonly<Record<string, Content | undefined>>;

/** Commits are named by the scenario; their hashes are the adapter's. */
export interface History {
  readonly assembly: Assembly;
  readonly target: TargetRemote;
  readonly upstream: UpstreamRemote;
  readonly journal: Journal;
  /** A commit of the target over `parents`, with the files of the first one and `edits`. */
  commit(label: string, parents: readonly string[], edits: Edits): void;
  /** The same, with the contents themselves. */
  put(label: string, parents: readonly string[], contents: Contents): void;
  hashOf(label: string): string;
  /** The branch of the maintainer is at the commit. */
  setUpstream(label: string): void;
  /** The target holds the branch at the commit, and the checkout has seen it. */
  setBranch(branch: string, hash: string): void;
  branchAt(branch: string): string | undefined;
  /** A new checkout of the target: it sees every branch as it is. */
  see(): void;
}

/** What only the real adapter has. */
export interface GitHistory extends History {
  /** Where every commit is written, so that the checkout holds only what it fetched. */
  readonly writer: string;
  /** The checkout of the target. */
  readonly work: string;
  readonly remote: string;
  readonly maintainer: string;
  git(cwd: string, ...args: string[]): string;
  /** Commits what `writer` holds, and gives it to the target unless the maintainer alone has it. */
  record(label: string, alone?: 'alone'): void;
  /** The commit bears the label, and the target holds it unless the maintainer alone has it. */
  share(label: string, hash: string, alone?: 'alone'): void;
}

const contentsOf = (label: string, edits: Edits): Contents =>
  Object.fromEntries(
    edits.map((edit) => (edit.startsWith('-') ? [edit.slice(1), undefined] : [edit, `${label} ${edit}\n`])),
  );

function writeContent(path: string, content: Content | undefined): void {
  rmSync(path, { recursive: true, force: true });
  if (content === undefined) return;
  mkdirSync(dirname(path), { recursive: true });
  if (typeof content === 'object' && 'link' in content) return symlinkSync(content.link, path);
  writeFileSync(path, typeof content === 'string' ? content : content.text, 'latin1');
  if (typeof content === 'object') chmodSync(path, 0o755);
}

/** The git of the fixture: no configuration of the machine, and never the time of the scenario. */
function fixtureGit(clock: () => number) {
  return (cwd: string, ...args: string[]): string => {
    const finished = runToEndBytes('git', args, cwd, {
      PATH: process.env['PATH'] ?? '',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: 'fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      GIT_AUTHOR_DATE: `${clock()} +0130`,
      GIT_COMMITTER_DATE: `${clock() + 7} +0130`,
    });
    assert.ok(finished?.status === 0, `git ${args[0]} did not succeed in the fixture`);
    return finished.out.toString();
  };
}

function gitHistory(world: DeliverWorld): GitHistory {
  const root = temporaryDirectory(world);
  const at = (name: string): string => join(root, name);
  const [writer, work, remote, maintainer] = [
    at('writer'),
    at('work'),
    at('target.git'),
    at('maintainer.git'),
  ];
  let clock = 1_700_000_000;
  const git = fixtureGit(() => clock);
  for (const directory of [writer, work, remote, maintainer]) mkdirSync(directory);
  // The default branch of the maintainer is not the one the target follows.
  for (const bare of [remote, maintainer]) git(bare, 'init', '--quiet', '--bare', '--initial-branch=trunk');
  for (const checkout of [writer, work]) git(checkout, 'init', '--quiet', '--initial-branch=start');
  git(work, 'remote', 'add', 'target', remote);
  const hashes = new Map<string, string>();
  const hashOf = (label: string): string => hashes.get(label)!;
  const give = (to: string, branch: string, hash: string): void =>
    void git(writer, 'push', '--quiet', '--force', to, `${hash}:refs/heads/${branch}`);
  const see = (): void => void git(work, 'fetch', '--quiet', 'target');
  const share: GitHistory['share'] = (label, hash, alone) => {
    hashes.set(label, hash);
    if (alone) return;
    give(remote, `commit-${label}`, hash);
    see();
  };
  const record: GitHistory['record'] = (label, alone) => {
    clock += 60;
    git(writer, 'add', '--all');
    git(writer, 'commit', '--quiet', '--allow-empty', '--message', label);
    share(label, git(writer, 'rev-parse', 'HEAD').trim(), alone);
  };
  const put: History['put'] = (label, [parent, ...others], contents) => {
    if (parent !== undefined) git(writer, 'checkout', '--quiet', '--detach', hashOf(parent));
    const merged = others.map(hashOf);
    if (merged.length > 0)
      git(writer, 'merge', '--quiet', '--no-commit', '--no-ff', '--strategy=ours', ...merged);
    // What goes first: a folder can take the name of a file.
    const ordered = Object.entries(contents).sort(
      ([, one], [, other]) => Number(one !== undefined) - Number(other !== undefined),
    );
    for (const [path, content] of ordered) writeContent(join(writer, path), content);
    record(label);
  };
  const host = hostOf(world);
  return {
    assembly: new GitAssembly(work, 'git'),
    target: new GitRepository(work, 'target', 'git', host),
    upstream: new GitUpstream(work, maintainer, UPSTREAM_BRANCH, 'git', host),
    journal: new Journal(),
    writer,
    work,
    remote,
    maintainer,
    git,
    record,
    share,
    commit: (label, parents, edits) => put(label, parents, contentsOf(label, edits)),
    put,
    hashOf,
    see,
    setUpstream: (label) => give(maintainer, UPSTREAM_BRANCH, hashOf(label)),
    setBranch(branch, hash) {
      git(work, 'push', '--quiet', '--force', 'target', `${hash}:refs/heads/${branch}`);
      see();
    },
    branchAt: (branch) =>
      git(remote, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`).trim() || undefined,
  };
}

/** What the double keeps of a history: its repository is where a scenario puts a fault. */
export interface InMemoryHistory extends History {
  readonly assembly: InMemoryAssembly;
  readonly target: InMemoryRepository;
}

function inMemoryHistory(): InMemoryHistory {
  const journal = new Journal();
  const target = new InMemoryRepository(journal, UNKNOWN_COMMIT);
  const upstream = new InMemoryUpstream(UNKNOWN_COMMIT);
  const hashOf = (label: string): string => createHash('sha1').update(label).digest('hex');
  const put: History['put'] = (label, parents, contents) => {
    const hash = hashOf(label);
    for (const parent of parents) target.link(hashOf(parent), hash);
    const first = parents[0] === undefined ? '-' : `${hashOf(parents[0])} `;
    for (const [key, bytes] of [...target.files])
      if (key.startsWith(first)) target.files.set(`${hash} ${key.slice(first.length)}`, bytes);
    for (const [path, content] of Object.entries(contents))
      if (content === undefined) target.files.delete(`${hash} ${path}`);
      // The double holds regular files alone.
      else target.files.set(`${hash} ${path}`, Buffer.from(content as string, 'latin1'));
  };
  return {
    assembly: new InMemoryAssembly(journal, target),
    target,
    upstream,
    journal,
    commit: (label, parents, edits) => put(label, parents, contentsOf(label, edits)),
    put,
    hashOf,
    see: () => void target.fetch(),
    setUpstream: (label) => void (upstream.at = hashOf(label)),
    setBranch(branch, hash) {
      target.remotes.set(branch, hash);
      target.fetch();
    },
    branchAt: (branch) => target.remotes.get(branch),
  };
}

export const history = (world: DeliverWorld): History => world.state['history'] as History;
export const real = (world: DeliverWorld): GitHistory => world.state['history'] as GitHistory;
export const double = (world: DeliverWorld): InMemoryHistory => world.state['history'] as InMemoryHistory;
export const startHistory = (world: DeliverWorld, adapter: string): void => {
  world.state['history'] = adapter === 'git' ? gitHistory(world) : inMemoryHistory();
};

/**
 * A commit over `parent` whose tree holds these entries too, as `ls-tree -z` writes them, a character a byte. The objects
 * of git take what the file system of the writer refuses, and a submodule nobody cloned.
 */
export function shareEntries(
  { git, writer, hashOf, share }: GitHistory,
  label: string,
  parent: string,
  entries: string,
  alone?: 'alone',
): void {
  const file = join(writer, '.git', 'entries');
  writeFileSync(file, git(writer, 'ls-tree', '-z', hashOf(parent)) + entries, 'latin1');
  const written = runToEndBytes('sh', ['-c', `git mktree -z --missing < '${file}'`], writer, {
    PATH: process.env['PATH'] ?? '',
  });
  const tree = written!.out.toString().trim();
  share(label, git(writer, 'commit-tree', '-p', hashOf(parent), '-m', label, tree).trim(), alone);
}

/** An executable file, in the worktree of the writer. */
export function writeExecutable(path: string): void {
  writeFileSync(path, '#!/bin/sh\n');
  chmodSync(path, 0o755);
}
