// A work branch whose gates the host committed (journal §333), for the scenarios that read it through git: built once
// per process for each shape, then copied for each scenario. Committing a gate again costs a fingerprint of the tree,
// some hundreds of milliseconds; copying the small repository costs a few. Each copy is its own: its own folder, its
// linked worktree pointed at it, and the receipts of its gates, which the scenario records in its own authority through
// the writer of the host.
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { AfterAll } from '@cucumber/cucumber';
import type { StageAuthority, StageReceipt } from '../src/stage-commit.js';

/** A repository whose linked worktree holds a work branch with its gates, and the receipts of those gates. */
export interface GatedRepository {
  /** The folder of the repository, removed with the scenario. */
  readonly root: string;
  /** The root of the linked worktree, under `root`. */
  readonly worktree: string;
  /** The receipt of each gate, as the issuer recorded it when the template was built. */
  readonly receipts: readonly StageReceipt[];
}

const templates = new Map<string, GatedRepository>();

AfterAll(function () {
  for (const template of templates.values()) rmSync(template.root, { recursive: true, force: true });
  templates.clear();
});

/** An authority that holds what the gates of a template record, in the order they record it. */
function recordingAuthority(): { authority: StageAuthority; receipts: StageReceipt[] } {
  const receipts: StageReceipt[] = [];
  return {
    receipts,
    authority: {
      read: (commit) => receipts.find((receipt) => receipt.commit === commit),
      record: (receipt) => void receipts.push(receipt),
    },
  };
}

/**
 * The linked worktree of a copy pointed at the copy: Git writes the two links between a repository and its linked
 * worktree as absolute paths, the `.git` file of the worktree and the `gitdir` file of the repository.
 */
function relink(from: string, to: string, worktree: string): void {
  const moved = (text: string) => text.split(from).join(to);
  const link = join(worktree, '.git');
  const pointer = moved(readFileSync(link, 'utf8'));
  writeFileSync(link, pointer);
  const back = join(resolve(worktree, /^gitdir: (.+)\n$/.exec(pointer)![1]!), 'gitdir');
  writeFileSync(back, moved(readFileSync(back, 'utf8')));
}

/**
 * A copy, under a fresh folder named from `prefix`, of the work branch of shape `key`, which `build` makes once in the
 * folder it is given: it returns the root of the linked worktree and commits the gates with `authority` as the writer
 * of their receipts. `key` names everything `build` depends on.
 */
export function gatedRepository(
  key: string,
  prefix: string,
  build: (root: string, authority: StageAuthority) => string,
): GatedRepository {
  let template = templates.get(key);
  if (template === undefined) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-gated-')));
    const { authority, receipts } = recordingAuthority();
    template = { root, worktree: build(root, authority), receipts };
    templates.set(key, template);
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cpSync(template.root, root, { recursive: true, verbatimSymlinks: true });
  const worktree = join(root, relative(template.root, template.worktree));
  relink(template.root, root, worktree);
  return { root, worktree, receipts: template.receipts };
}

/** The receipts of `gated` recorded in `authority`, as the issuer recorded them for the template. */
export function recordReceipts(gated: GatedRepository, authority: StageAuthority): void {
  for (const receipt of gated.receipts) authority.record(receipt);
}
