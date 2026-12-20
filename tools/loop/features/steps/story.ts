// A history of a repository on the forge, written by a scenario (docs/design/journal/336.md): `main`, the branch
// `step/demo` cut from it, and what the operator and others do on it. The same data feeds the forge in memory and the
// loopback server that answers as the REST API of GitHub does, so that the contract and the decisions play on both.
import { createHash } from 'node:crypto';
import type { ForgeActivity, ForgeReview, LoopDocument } from '../../src/domain/ports.js';
import type { ForgeHistory, HistoryCommit, HistoryPull } from '../../src/infrastructure/in-memory-forge.js';

export const REPOSITORY = 'cdeust/architect-os';
export const NAME = 'demo';
export const BRANCH = `step/${NAME}`;
/** The numeric identifier of the account of the operator, as the target declares it. */
export const OPERATOR = 3167767;
/** A second operator the target declares. */
export const SECOND_OPERATOR = 5151;
/** An account the target does not declare. */
export const STRANGER = 4242;
/** The account of `github-actions[bot]`, which a resolver merges under. */
export const RESOLVER = 41898282;

export const documentPath = (document: string): string => `steps/${NAME}/${document}.md`;

/** The commit before a branch exists, as the forge writes it in the record of its creation. */
const NO_COMMIT = '0'.repeat(40);
/** Commits a branch of a head held before its head, which the decision reads only as the forge records them. */
const FIRST = 'f'.repeat(40);
const OTHER = 'e'.repeat(40);

/** How a pull request of an artifact is written, merged and reviewed; each key left out is the regular one. */
export interface PullShape {
  readonly paths: readonly string[];
  readonly remove?: boolean;
  readonly by?: number;
  /** `head`: an approval of the operator on the merged head; `earlier`: on a commit before it; `none`. */
  readonly approval?:
    'head' | 'earlier' | 'none' | 'withdrawn' | 'stranger' | 'commented' | 'dismissed' | 'contested';
  readonly base?: string;
  readonly headRepository?: string | null;
  /** Merged by a squash: one commit on the branch, no second parent. */
  readonly squash?: boolean;
  /** Merged by a rebase: the paths of each commit of the pull request, each replayed on the branch, in order. */
  readonly rebase?: readonly (readonly string[])[];
  /**
   * Who pushed the head of the pull request on its branch; `unrecorded` when the forge holds no record of it, `twice`
   * when an undeclared account pushed it, then the operator pushed it again; `under` when an undeclared account
   * created the branch on a first commit and the operator pushed the head on top; `cut` when the forge records the
   * operator's push of the head and nothing of the commit under it; `gap` when it records the creation of the branch
   * on another commit than the one the push of the head started from; `after` when an undeclared account pushed on
   * the branch after the merge; `reused` when an undeclared account created and deleted a branch of the same name
   * before the operator created this one.
   */
  readonly pusher?:
    | number
    | null
    | 'unrecorded'
    | 'twice'
    | 'under'
    | 'cut'
    | 'gap'
    | 'after'
    | 'reused'
    | 'later'
    | 'same'
    | 'two'
    | 'invalidCreation'
    | 'missingHead'
    | 'deleted'
    | 'badOrigin';
  /**
   * What the forge records of the merge: its base, another commit as its base, nothing, two merges of it on two bases,
   * or a push of it and no merge.
   */
  readonly recorded?: 'base' | 'elsewhere' | 'nothing' | 'twice' | 'push';
}

export class Story {
  readonly refs: Record<string, string> = {};
  readonly commits: Record<string, HistoryCommit> = {};
  readonly pulls: HistoryPull[] = [];
  readonly reviews: Record<number, ForgeReview[]> = {};
  readonly pullFiles: Record<number, readonly string[] | 'truncated'> = {};
  readonly activity: Record<string, ForgeActivity[]> = {};
  /** The commit that last changed a document of the step on the branch: the state of its chain. */
  lastDocument: string | undefined;
  private made = 0;
  private clock = Date.parse('2026-12-19T10:00:00Z');

  constructor() {
    const root = this.write([], ['README.md'], ['README.md']);
    this.refs['main'] = root;
    this.refs[BRANCH] = root;
  }

  history(): ForgeHistory {
    const { refs, commits, pulls, reviews, pullFiles, activity } = this;
    return structuredClone({ refs, commits, pulls, reviews, pullFiles, activity });
  }

  /** A commit written as data: its sha is the count of commits before it, hashed. */
  write(parents: readonly string[], paths: HistoryCommit['paths'], tree: HistoryCommit['tree']): string {
    const sha = createHash('sha1').update(`loop:${this.made++}`).digest('hex');
    this.commits[sha] = { parents: [...parents], paths, tree };
    return sha;
  }

  treeOf(sha: string): string[] {
    const tree = this.commits[sha]!.tree;
    return tree === 'truncated' ? [] : [...tree];
  }

  /** A commit on top of `from` that adds or removes `paths`. */
  change(from: string, paths: readonly string[], remove = false): string {
    const kept = this.treeOf(from).filter((path) => !paths.includes(path));
    const tree = remove ? kept : [...kept, ...paths].sort();
    return this.write([from], [...paths], tree);
  }

  /** A change of a branch the forge records, the newest first. */
  record(branch: string, type: string, before: string, after: string, actor: number | null): void {
    (this.activity[branch] ??= []).unshift({ type, before, after, actor, at: ++this.clock });
  }

  /** Notes the commit as the state of the chain when one of `paths` is a document of the step. */
  private noteDocument(branch: string, sha: string, paths: readonly string[]): void {
    if (branch === BRANCH && paths.some((path) => /^steps\/demo\/(intent|spec|plan)\.md$/.test(path)))
      this.lastDocument = sha;
  }

  /** A commit pushed on a branch, as git pushes it: no pull request. */
  push(branch: string, paths: readonly string[], remove = false): string {
    const before = this.refs[branch]!;
    const sha = this.change(before, paths, remove);
    this.refs[branch] = sha;
    this.record(branch, 'push', before, sha, OPERATOR);
    this.noteDocument(branch, sha, paths);
    return sha;
  }

  /** Commits on top of `from`, one per list of paths, in order; the last. */
  private replay(from: string, commits: readonly (readonly string[])[]): string {
    return commits.reduce((at, paths) => this.change(at, paths), from);
  }

  /** A pull request into a branch, opened from a branch of `head`, merged as `shape` says; its merge commit. */
  merge(branch: string, shape: PullShape): string {
    const tip = this.refs[branch]!;
    const earlier = this.change(tip, ['draft.md']);
    const head = shape.rebase ? this.replay(tip, shape.rebase) : this.change(tip, shape.paths, shape.remove);
    const merged = shape.rebase
      ? this.replay(tip, shape.rebase)
      : shape.squash
        ? this.change(tip, shape.paths, shape.remove)
        : this.mergeCommit(tip, head, shape);
    this.refs[branch] = merged;
    const number = this.addPull(shape, head, { open: false, mergeCommit: merged, branch });
    const recorded = shape.recorded ?? 'base';
    const by = shape.by ?? OPERATOR;
    if (recorded === 'twice') this.record(branch, 'pr_merge', earlier, merged, by);
    if (recorded !== 'nothing')
      this.record(
        branch,
        recorded === 'push' || shape.base !== undefined ? 'push' : 'pr_merge',
        recorded === 'elsewhere' ? earlier : tip,
        merged,
        by,
      );
    this.noteDocument(branch, merged, shape.paths);
    const ref = this.pulls[number - 1]!.headRef;
    if (shape.pusher === 'after') this.record(ref, 'push', head, FIRST, STRANGER);
    if (shape.pusher === 'later') this.record(ref, 'branch_creation', NO_COMMIT, head, OPERATOR);
    if (shape.pusher === 'same' || shape.pusher === 'deleted') {
      if (shape.pusher === 'deleted') this.record(ref, 'branch_deletion', head, NO_COMMIT, OPERATOR);
      const changes = this.activity[ref]!;
      changes[0] = { ...changes[0]!, at: this.activity[branch]![0]!.at };
    }
    this.reviews[number] = reviewsOf(shape.approval ?? 'head', head, earlier);
    return merged;
  }

  private mergeCommit(tip: string, head: string, shape: PullShape): string {
    return this.write([tip, head], [...shape.paths], this.treeOf(head));
  }

  /** A pull request that stays open, from a head cut at `from`. */
  open(base: string, from: string, shape: PullShape & { readonly headRef?: string }): number {
    const head = this.change(from, shape.paths, shape.remove);
    return this.addPull(shape, head, { open: true, mergeCommit: null, branch: base, headRef: shape.headRef });
  }

  private addPull(
    shape: PullShape,
    head: string,
    state: { open: boolean; mergeCommit: string | null; branch: string; headRef?: string | undefined },
  ): number {
    const number = this.pulls.length + 1;
    const headRef = state.headRef ?? `artifact-${number}`;
    this.pulls.push({
      number,
      baseRef: shape.base ?? state.branch,
      headRef,
      headRepository: shape.headRepository === undefined ? REPOSITORY : shape.headRepository,
      headSha: head,
      open: state.open,
      mergeCommit: state.mergeCommit,
      mergedBy: state.mergeCommit === null ? null : (shape.by ?? OPERATOR),
    });
    this.pullFiles[number] = [...new Set([...shape.paths, ...(shape.rebase ?? []).flat()])];
    this.recordHead(headRef, head, shape.pusher === undefined ? OPERATOR : shape.pusher);
    return number;
  }

  /** What the forge records of the branch of the head of a pull request, as `pusher` says. */
  private recordHead(headRef: string, head: string, pusher: NonNullable<PullShape['pusher']> | null): void {
    const stories: Record<Extract<typeof pusher, string>, () => void> = {
      unrecorded: () => undefined,
      twice: () => {
        this.record(headRef, 'branch_creation', NO_COMMIT, head, STRANGER);
        this.record(headRef, 'force_push', head, head, OPERATOR);
      },
      under: () => {
        this.record(headRef, 'branch_creation', NO_COMMIT, FIRST, STRANGER);
        this.record(headRef, 'push', FIRST, head, OPERATOR);
      },
      cut: () => this.record(headRef, 'push', FIRST, head, OPERATOR),
      gap: () => {
        this.record(headRef, 'branch_creation', NO_COMMIT, OTHER, OPERATOR);
        this.record(headRef, 'push', FIRST, head, OPERATOR);
      },
      after: () => this.record(headRef, 'branch_creation', NO_COMMIT, head, OPERATOR),
      later: () => this.record(headRef, 'branch_creation', NO_COMMIT, head, STRANGER),
      same: () => this.record(headRef, 'branch_creation', NO_COMMIT, head, OPERATOR),
      deleted: () => this.record(headRef, 'branch_creation', NO_COMMIT, head, OPERATOR),
      badOrigin: () => this.record(headRef, 'branch_creation', FIRST, head, OPERATOR),
      invalidCreation: () => this.record(headRef, 'push', NO_COMMIT, head, OPERATOR),
      missingHead: () => this.record(headRef, 'branch_creation', NO_COMMIT, FIRST, OPERATOR),
      two: () => {
        this.record(headRef, 'branch_creation', NO_COMMIT, FIRST, OPERATOR);
        this.record(headRef, 'push', FIRST, head, SECOND_OPERATOR);
      },
      reused: () => {
        this.record(headRef, 'branch_creation', NO_COMMIT, FIRST, STRANGER);
        this.record(headRef, 'branch_deletion', FIRST, NO_COMMIT, STRANGER);
        this.record(headRef, 'branch_creation', NO_COMMIT, head, OPERATOR);
      },
    };
    if (typeof pusher === 'string') return stories[pusher]();
    this.record(headRef, 'branch_creation', NO_COMMIT, head, pusher);
  }

  /** The pull request of a document, merged by the operator, approved on its head. */
  artifact(document: LoopDocument, shape: Partial<PullShape> = {}): string {
    return this.merge(BRANCH, { paths: [documentPath(document)], ...shape });
  }
}

function reviewsOf(
  approval: NonNullable<PullShape['approval']>,
  head: string,
  earlier: string,
): ForgeReview[] {
  if (approval === 'none') return [];
  if (approval === 'stranger') return [{ reviewer: STRANGER, state: 'APPROVED', commit: head }];
  if (approval === 'earlier') return [{ reviewer: OPERATOR, state: 'APPROVED', commit: earlier }];
  const approved = { reviewer: OPERATOR, state: 'APPROVED', commit: head };
  if (approval === 'withdrawn')
    return [approved, { reviewer: OPERATOR, state: 'CHANGES_REQUESTED', commit: head }];
  if (approval === 'commented') return [approved, { reviewer: OPERATOR, state: 'COMMENTED', commit: head }];
  // GitHub gives a dismissed review the state DISMISSED in place of the one it had.
  if (approval === 'dismissed') return [approved, { reviewer: OPERATOR, state: 'DISMISSED', commit: head }];
  if (approval === 'contested')
    return [approved, { reviewer: SECOND_OPERATOR, state: 'CHANGES_REQUESTED', commit: head }];
  return [{ reviewer: STRANGER, state: 'COMMENTED', commit: head }, approved];
}
