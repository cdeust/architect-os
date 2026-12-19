// The forge in memory (docs/design/journal/336.md): a history held as data, read as the REST API of GitHub reads the
// same history (features/forge-contract.feature plays both).
import type {
  DecisionPublisher,
  ForgeActivity,
  ForgeCommit,
  ForgePull,
  ForgeReader,
  ForgeReview,
  LoopDecision,
  Truncated,
} from '../domain/ports.js';

/** A commit of a history: its parents, what it changes against the first one, and its whole tree. */
export interface HistoryCommit {
  readonly parents: readonly string[];
  readonly paths: readonly string[] | Truncated;
  readonly tree: readonly string[] | Truncated;
  readonly files?: Readonly<Record<string, Uint8Array>>;
}

/** A pull request of a history: what the list of a branch gives, its base, and who merged it. */
export interface HistoryPull extends ForgePull {
  readonly baseRef: string;
  readonly mergedBy: number | null;
}

/** A repository on the forge, as data: what both adapters of the contract serve. */
export interface ForgeHistory {
  readonly refs: Readonly<Record<string, string>>;
  readonly commits: Readonly<Record<string, HistoryCommit>>;
  readonly pulls: readonly HistoryPull[];
  readonly reviews: Readonly<Record<number, readonly ForgeReview[]>>;
  readonly pullFiles: Readonly<Record<number, readonly string[] | Truncated>>;
  /** What the forge records of each branch, deleted ones too, the newest first. */
  readonly activity: Readonly<Record<string, readonly ForgeActivity[]>>;
}

/** What the forge answers for what it does not hold: a refusal by name, as the adapter of GitHub gives one. */
const unreadable = (): never => {
  throw new Error('LOOP_FORGE_UNREADABLE');
};

/** `head` and every commit it reaches through any parent, the nearest first. */
export function ancestry(history: ForgeHistory, head: string): string[] {
  const seen = new Set([head]);
  for (const sha of seen) {
    const commit = history.commits[sha]!;
    for (const parent of commit.parents) seen.add(parent);
  }
  return [...seen];
}

export class InMemoryForge implements ForgeReader {
  constructor(private readonly history: ForgeHistory) {}

  private known(sha: string): HistoryCommit {
    return this.history.commits[sha] ?? unreadable();
  }

  private held(number: number): HistoryPull {
    return this.history.pulls.find((pull) => pull.number === number) ?? unreadable();
  }

  async branchHead(branch: string): Promise<string | undefined> {
    return this.history.refs[branch];
  }

  async commit(sha: string): Promise<ForgeCommit> {
    const { parents, paths } = this.known(sha);
    return { sha, parents, paths };
  }

  async tree(sha: string): Promise<readonly string[] | Truncated> {
    return this.known(sha).tree;
  }

  async file(sha: string, path: string, limit: number): Promise<Uint8Array | undefined> {
    const { tree, files = {} } = this.known(sha);
    if (!Array.isArray(tree) || !tree.includes(path)) return undefined;
    const bytes = files[path];
    return bytes && bytes.length <= limit ? bytes : undefined;
  }

  async pullsInto(branch: string): Promise<readonly ForgePull[]> {
    return this.history.pulls
      .filter((pull) => pull.baseRef === branch)
      .map(({ number, headRef, headRepository, headSha, open, mergeCommit }) => ({
        number,
        headRef,
        headRepository,
        headSha,
        open,
        mergeCommit,
      }));
  }

  async mergedBy(number: number): Promise<number | null> {
    return this.held(number).mergedBy;
  }

  async reviews(number: number): Promise<readonly ForgeReview[]> {
    this.held(number);
    return this.history.reviews[number] ?? [];
  }

  async pullFiles(number: number): Promise<readonly string[] | Truncated> {
    this.held(number);
    return this.history.pullFiles[number] ?? [];
  }

  async activity(branch: string): Promise<readonly ForgeActivity[]> {
    return this.history.activity[branch] ?? [];
  }

  async descends(ancestor: string, head: string): Promise<boolean> {
    this.known(ancestor);
    this.known(head);
    return ancestry(this.history, head).includes(ancestor);
  }
}

/** The publisher in memory: each decision, with its head, in order. */
export class InMemoryPublisher implements DecisionPublisher {
  readonly published: { head: string; decision: LoopDecision }[] = [];

  async publish(head: string, decision: LoopDecision): Promise<void> {
    this.published.push({ head, decision });
  }
}
