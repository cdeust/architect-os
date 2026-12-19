// A history of a repository on the forge, written by a scenario (docs/design/journal/336.md): `main`, the branch
// `step/demo` cut from it, and what the operator and others do on it. The same data feeds the forge in memory and the
// loopback server that answers as the REST API of GitHub does, so that the contract and the decisions play on both.
import { createHash } from 'node:crypto';
import type { ForgeReview, LoopDocument } from '../../src/domain/ports.js';
import type { ForgeHistory, HistoryCommit, HistoryPull } from '../../src/infrastructure/in-memory-forge.js';

export const REPOSITORY = 'cdeust/architect-os';
export const NAME = 'demo';
export const BRANCH = `step/${NAME}`;
/** The numeric identifier of the account of the operator, as the target declares it. */
export const OPERATOR = 3167767;
/** An account the target does not declare. */
export const STRANGER = 4242;
/** The account of `github-actions[bot]`, which a resolver merges under. */
export const RESOLVER = 41898282;

export const documentPath = (document: string): string => `steps/${NAME}/${document}.md`;

/** How a pull request of an artifact is written, merged and reviewed; each key left out is the regular one. */
export interface PullShape {
  readonly paths: readonly string[];
  readonly remove?: boolean;
  readonly by?: number;
  /** `head`: an approval of the operator on the merged head; `earlier`: on a commit before it; `none`. */
  readonly approval?: 'head' | 'earlier' | 'none' | 'withdrawn' | 'stranger' | 'commented';
  readonly base?: string;
  readonly headRepository?: string | null;
  /** Merged by a squash: one commit on the branch, no second parent. */
  readonly squash?: boolean;
}

export class Story {
  readonly refs: Record<string, string> = {};
  readonly commits: Record<string, HistoryCommit> = {};
  readonly pulls: HistoryPull[] = [];
  readonly reviews: Record<number, ForgeReview[]> = {};
  readonly pullFiles: Record<number, readonly string[] | 'truncated'> = {};
  private made = 0;

  constructor() {
    const root = this.write([], ['README.md'], ['README.md']);
    this.refs['main'] = root;
    this.refs[BRANCH] = root;
  }

  history(): ForgeHistory {
    const { refs, commits, pulls, reviews, pullFiles } = this;
    return structuredClone({ refs, commits, pulls, reviews, pullFiles });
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

  /** A commit pushed on a branch, as git pushes it: no pull request. */
  push(branch: string, paths: readonly string[], remove = false): string {
    const sha = this.change(this.refs[branch]!, paths, remove);
    this.refs[branch] = sha;
    return sha;
  }

  /** A pull request into a branch, opened from a branch of `head`, merged as `shape` says; its merge commit. */
  merge(branch: string, shape: PullShape): string {
    const tip = this.refs[branch]!;
    const earlier = this.change(tip, ['draft.md']);
    const head = this.change(tip, shape.paths, shape.remove);
    const merged = shape.squash
      ? this.change(tip, shape.paths, shape.remove)
      : this.mergeCommit(tip, head, shape);
    this.refs[branch] = merged;
    const number = this.addPull(shape, head, { open: false, mergeCommit: merged, branch });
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
    this.pulls.push({
      number,
      baseRef: shape.base ?? state.branch,
      headRef: state.headRef ?? `artifact-${number}`,
      headRepository: shape.headRepository === undefined ? REPOSITORY : shape.headRepository,
      headSha: head,
      open: state.open,
      mergeCommit: state.mergeCommit,
      mergedBy: state.mergeCommit === null ? null : (shape.by ?? OPERATOR),
    });
    this.pullFiles[number] = [...shape.paths];
    return number;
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
  return [{ reviewer: STRANGER, state: 'COMMENTED', commit: head }, approved];
}
