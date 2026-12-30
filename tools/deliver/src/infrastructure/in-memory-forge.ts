import { effectiveJobs } from '../domain/attempts.js';
import type { ForkForge, HeadFacts } from '../domain/fork-ports.js';
import type {
  CiJob,
  CiRun,
  Forge,
  PullRequestRequest,
  PullRequestResult,
  RerunAnswer,
} from '../domain/ports.js';
import type { Journal } from './in-memory-journal.js';

/** What the forge says of a run. */
type Answered = ReturnType<Forge['run']>;

/** The answer at a turn: the last one is repeated once the list is spent. */
function answer<T>(answers: readonly T[] | undefined, turn: number): T | undefined {
  return answers?.[Math.min(turn, answers.length - 1)];
}

/** The turn of this call for a key, then the next. */
function turn(turns: Map<string, number>, key: string): number {
  const current = turns.get(key) ?? 0;
  turns.set(key, current + 1);
  return current;
}

/** A pull request of the forge: its head follows the branch, as on the forge. */
interface Pull {
  number: number;
  head: string;
  base: string;
  draft: boolean;
  body?: string;
  /** The account that opened it: the one the forge answered for then, empty when it did not say. */
  author: string;
}

/**
 * `Forge` answering from lists, one answer per call, by the push of a commit to a branch (runs). Once a run is
 * replayed, the next answer for its push is that run, not completed, whatever the list says. Its pull requests are
 * kept, numbered from 1; their heads are the branches of `remote`.
 */
export class InMemoryForge implements Forge, ForkForge {
  private readonly runs = new Map<string, Answered[]>();
  private readonly runTurns = new Map<string, number>();
  /** The push of each run given, by the id of the run: an answer that is no run has none, and no rerun names it. */
  private readonly given = new Map<number | undefined, string>();
  private readonly replayed = new Map<string, CiRun>();
  private readonly attempts = new Map<string, { id: number; attempts: readonly (readonly CiJob[])[] }>();
  readonly pulls: Pull[] = [];
  /** What `openPullRequest` was asked, in order. */
  readonly requests: PullRequestRequest[] = [];
  /** Fault injection: the forge refuses to open a pull request, or answers that the destination holds the commit. */
  refusing: 'refused' | 'merged' | undefined;
  /** Fault injection: the forge shows the head at another commit for that many more reads, as GitHub does after a push. */
  staleReads = 0;
  /** Fault injection: what the forge answers to the next questions about the tip of a branch. */
  readonly tips: ReturnType<Forge['tipOf']>[] = [];
  /** Fault injection: what the forge answers to the next requests for a rerun, which then start nothing. */
  readonly rerunAnswers: RerunAnswer[] = [];
  /**
   * Fault injection: the next request for a pull request throws, before the forge opens it or after, as a process
   * killed or a port that fails there. It fires once.
   */
  interrupting: 'before' | 'after' | undefined;
  /** The canonical `owner/name` the forge reports for this repository; undefined when unknown or inaccessible. */
  canonical: string | undefined;
  /** What the forge says of the head repository; undefined when the client cannot read it. */
  facts: HeadFacts | undefined;
  /** The account the forge answers for the credential; undefined when it does not say. */
  acting: string | undefined;

  /**
   * `repository` (`owner/name`) is in the address of each pull request. `remote` is where the forge sees each branch:
   * the branches of an in-memory `Repository`, or a map of its own.
   */
  constructor(
    private readonly journal: Journal,
    private readonly repository: string,
    readonly remote: Map<string, string> = new Map(),
  ) {
    this.canonical = repository;
  }

  canonicalName(): string | undefined {
    this.journal.record('canonicalName');
    return this.canonical;
  }

  headRepository(): HeadFacts | undefined {
    this.journal.record('headRepository');
    return this.facts;
  }

  identity(): string | undefined {
    this.journal.record('identity');
    return this.acting;
  }

  /** What `run` answers for the push of a commit to a branch, in turn. */
  script(hash: string, branch: string, runs: Answered[]): void {
    this.runs.set(`${hash} ${branch}`, runs);
  }

  /**
   * A completed run of `attempts.length` attempts, the jobs each attempt executed, first attempt first. Asked with job
   * names, `run` gives the effective jobs of that run, as the forge reads them attempt by attempt.
   */
  scriptAttempts(hash: string, branch: string, id: number, attempts: readonly (readonly CiJob[])[]): void {
    this.attempts.set(`${hash} ${branch}`, { id, attempts });
  }

  /** A pull request someone opened as a draft, from `head` to `base`. */
  openDraft(head: string, base: string): void {
    this.pulls.push({ number: this.pulls.length + 1, head, base, draft: true, author: this.acting ?? '' });
  }

  /** A pull request another account opened, not as a draft, from `head` to `base`. */
  openAs(author: string, head: string, base: string, body: string): void {
    this.pulls.push({ number: this.pulls.length + 1, head, base, draft: false, author, body });
  }

  run(hash: string, workflow: string, branch: string, jobNames?: readonly string[] | 'all'): Answered {
    this.journal.record('ci', hash, workflow, branch);
    const push = `${hash} ${branch}`;
    const recorded = this.attempts.get(push);
    if (recorded !== undefined) {
      const current = recorded.attempts.length;
      const jobsOf = (attempt: number): CiJob[] => recorded.attempts.slice(attempt - 1, attempt).flat();
      // GitHub lists a completed run with its attempt number, and the forge then reads every attempt: without job
      // names, as with 'all', every effective job.
      return {
        id: recorded.id,
        completed: true,
        attempt: current,
        jobs: effectiveJobs(current, jobsOf, Array.isArray(jobNames) ? jobNames : undefined),
      };
    }
    const replayed = this.replayed.get(push);
    if (replayed !== undefined) {
      this.replayed.delete(push);
      return replayed;
    }
    const run = answer(this.runs.get(push), turn(this.runTurns, push));
    this.given.set((Object(run) as Partial<CiRun>).id, push);
    return run;
  }

  tipOf(branch: string): ReturnType<Forge['tipOf']> {
    this.journal.record('tipOf', branch);
    return this.tips.length > 0 ? this.tips.shift() : this.remote.get(branch);
  }

  rerunFailed(id: number): RerunAnswer {
    this.journal.record('rerun', id);
    if (this.rerunAnswers.length > 0) return this.rerunAnswers.shift();
    for (const [given, push] of this.given) {
      if (given === id) this.replayed.set(push, { id, completed: false, jobs: [] });
    }
    return 'started';
  }

  openPullRequest(request: PullRequestRequest): PullRequestResult {
    const { head, base, hash } = request;
    this.journal.record('pullRequest', head, base, hash);
    this.requests.push(request);
    if (this.interrupting === 'before') {
      this.interrupting = undefined;
      throw new Error('interrupted');
    }
    const at = this.remote.get(head);
    if (at === undefined) return { ok: false, reason: 'la forge ne voit pas la branche de travail' };
    if (at !== hash || this.staleReads > 0) {
      this.staleReads = Math.max(0, this.staleReads - 1);
      return { ok: false, reason: "la tête de la branche de travail n'est pas le commit livré" };
    }
    const open = this.pulls.find((pull) => pull.head === head && pull.base === base);
    if (open !== undefined) {
      if (open.draft !== (request.draft === true))
        return {
          ok: false,
          reason: open.draft
            ? 'une pull request en brouillon est ouverte pour cette tête'
            : 'la forge ne confirme pas le brouillon demandé',
        };
      if (open.body !== request.body)
        return { ok: false, reason: 'le corps de la pull request diffère du texte demandé' };
      return { ok: true, number: open.number, url: this.address(open), created: false, author: open.author };
    }
    if (this.refusing === 'refused') return { ok: false, reason: 'la forge a refusé la pull request' };
    if (this.refusing === 'merged')
      return { ok: false, reason: 'la destination contient déjà le commit livré' };
    const pull: Pull = {
      number: this.pulls.length + 1,
      head,
      base,
      draft: request.draft === true,
      author: this.acting ?? '',
      body: request.body,
    };
    this.pulls.push(pull);
    if (this.interrupting === 'after') {
      this.interrupting = undefined;
      throw new Error('interrupted');
    }
    return { ok: true, number: pull.number, url: this.address(pull), created: true, author: pull.author };
  }

  private address(pull: Pull): string {
    return `https://github.com/${this.repository}/pull/${pull.number}`;
  }
}
