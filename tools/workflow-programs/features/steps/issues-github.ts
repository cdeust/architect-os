// The GitHub of the jobs that follow a merge: the pull requests that were merged, the issues they name, and the runs of
// the push entry of the gate. It answers through `fetch`, at the exact address of each call and filtered as GitHub
// filters, and keeps what is written: a call that it does not know is noted, and a scenario refuses it. Its time goes on
// by a second at each write.
// source: docs.github.com, "List issue comments" (`since`: "last updated after the given time", that second included),
// "List issue events", "List labels for an issue", "List workflow runs for a workflow" (`branch`, `head_sha`)
import type { Fetch } from '../../src/infrastructure/rest-forge.js';

export const REPOSITORY = 'o/r';
export const BOT = 'github-actions[bot]';
export const MERGED_AT = '2026-12-24T10:00:00Z';
/** The time a number of seconds after the merge. */
export const at = (seconds: number): string =>
  new Date(Date.parse(MERGED_AT) + seconds * 1000).toISOString().replace('.000Z', 'Z');

export interface Issue {
  number: number;
  state: 'open' | 'closed';
  repository: string;
  labels: string[];
  events: { event: string; created_at: string }[];
  comments: { login: string | null; body: string; created_at: string }[];
  closed_at: string | null;
  closed_by: string | null;
}
export interface Pull {
  merged: boolean;
  mergedBy: string;
  /** The numbers of the issues it names. */
  names: number[];
}
/** The answers of GraphQL as they are built, for a scenario that spoils one. */
export interface Built {
  answer: { data?: unknown; errors?: unknown };
  pull: Record<string, unknown>;
  /** The cursor that was asked for. */
  after: string | null;
}

export const issueOf = (number: number, more: Partial<Issue> = {}): Issue => ({
  number,
  state: 'open',
  repository: REPOSITORY,
  labels: [],
  events: [],
  comments: [],
  closed_at: null,
  closed_by: null,
  ...more,
});

/** A page of a list of REST: a hundred entries at most, and the first one is 1. */
const paged = (rows: readonly unknown[], query: URLSearchParams): unknown[] => {
  const page = Number(query.get('page'));
  return query.get('per_page') === '100' && page >= 1 ? rows.slice((page - 1) * 100, page * 100) : [];
};
/** A page of a list of GraphQL: the cursor of an entry is its rank, and an empty page has none. */
const connection = (rows: readonly unknown[], after: string | null): Record<string, unknown> => {
  const start = Number(after ?? '0');
  const nodes = rows.slice(start, start + 100);
  return {
    pageInfo: {
      hasNextPage: start + 100 < rows.length,
      endCursor: nodes.length === 0 ? null : String(start + nodes.length),
    },
    nodes,
  };
};
const account = (login: string | null): { login: string } | null => (login === null ? null : { login });

type Written = Partial<Record<string, string>>;
interface Query {
  query: string;
  variables: Record<string, unknown>;
}

export class IssuesGitHub {
  readonly pulls = new Map<number, Pull>();
  readonly issues = new Map<number, Issue>();
  /** The runs of gate-push.yml, the newest first. */
  readonly runs: Record<string, unknown>[] = [];
  /** `METHOD path body` of each write, in order, whatever became of its answer. */
  readonly writes: string[] = [];
  /** The calls that GitHub does not know, and the pages of a list that a program reads again. */
  readonly unknown: string[] = [];
  /** `METHOD path` of each call of the program that runs, in order: the cursor of a page of GraphQL stands for its body. */
  readonly calls: string[] = [];
  /** The status that GitHub gives in the place of its answer to a call, by `METHOD path`, and whether it does the write. */
  readonly failing = new Map<string, { status: number; done?: boolean; once?: boolean }>();
  spoil: (built: Built) => void = () => undefined;
  #seconds = 60;

  /** A pull request that the resolver merged, and the issues that it names. */
  merge(number: number, names: readonly Issue[], more: Partial<Pull> = {}): void {
    this.pulls.set(number, {
      merged: true,
      mergedBy: 'github-actions',
      names: names.map((issue) => issue.number),
      ...more,
    });
    for (const issue of names) this.issues.set(issue.number, issue);
  }

  /** A program starts: it has written nothing yet, and has read no page. */
  start(): void {
    this.calls.length = 0;
    this.writes.length = 0;
  }

  readonly fetch: Fetch = (address, init) => {
    const method = String(init.method);
    const url = new URL(address);
    const body: unknown = init.body === undefined ? undefined : JSON.parse(init.body as string);
    const isWrite = method !== 'GET' && url.pathname !== '/graphql';
    if (isWrite) this.writes.push(`${method} ${url.pathname} ${JSON.stringify(body)}`);
    const key = `${method} ${url.pathname}`;
    const { number, after } = (body as Partial<Query> | undefined)?.variables ?? {};
    const call = `${key}${url.search}${url.pathname === '/graphql' ? ` #${String(number)} ${String(after)}` : ''}`;
    const isAgain = !isWrite && this.calls.includes(call);
    this.calls.push(call);
    const failing = this.failing.get(key);
    if (failing?.once === true) this.failing.delete(key);
    const done = failing === undefined || failing.done === true;
    if (isWrite && done) this.#seconds += 1;
    const answer = isAgain ? undefined : done ? this.#answer(method, url, body) : {};
    if (answer === undefined) this.unknown.push(`${method} ${address}`);
    // BYTE is a byte that is no text.
    const [first = '', ...others] = JSON.stringify(answer ?? {}).split('BYTE');
    const bytes = Buffer.concat([
      Buffer.from(first),
      ...others.flatMap((part) => [Buffer.from([0xff]), Buffer.from(part)]),
    ]);
    const status = failing?.status ?? (answer === undefined ? 404 : answer === null ? 204 : 200);
    return Promise.resolve(new Response(status === 204 ? null : bytes, { status }));
  };

  #answer(method: string, url: URL, body: unknown): unknown {
    const query = url.searchParams;
    const key = `${method} ${url.pathname}`;
    if (key === 'POST /graphql') return this.#graphql(body as Query);
    const PUSH = `/repos/${REPOSITORY}/actions/workflows/gate-push.yml`;
    if (key === `GET ${PUSH}/runs`) {
      const { head_sha, branch } = Object.fromEntries(query);
      const found = this.runs.filter((run) => run['head_sha'] === head_sha && run['head_branch'] === branch);
      return { total_count: found.length, workflow_runs: paged(found, query) };
    }
    if (key === `POST ${PUSH}/dispatches`) return null;
    const [, number, list] = /^\/repos\/o\/r\/issues\/(\d+)(?:\/([a-z]+))?$/.exec(url.pathname) ?? [];
    const issue = this.issues.get(Number(number));
    return issue === undefined
      ? undefined
      : this.#ofIssue(`${method} ${list ?? ''}`, issue, query, body as Written);
  }

  #ofIssue(asked: string, issue: Issue, query: URLSearchParams, body: Written): unknown {
    const now = at(this.#seconds);
    switch (asked) {
      case 'GET ':
        return {
          number: issue.number,
          state: issue.state,
          closed_at: issue.closed_at,
          closed_by: account(issue.closed_by),
        };
      case 'GET labels':
        // GitHub sorts them by their names.
        return paged(
          [...issue.labels].sort().map((name) => ({ name })),
          query,
        );
      case 'GET events':
        return paged(issue.events, query);
      case 'GET comments': {
        const since = query.get('since') ?? '';
        const found = issue.comments.filter((comment) => comment.created_at >= since);
        return paged(
          found.map(({ login, ...comment }) => ({ ...comment, user: account(login) })),
          query,
        );
      }
      case 'PATCH ':
        if (body['state'] !== 'closed' || body['state_reason'] !== 'completed') return undefined;
        if (issue.state === 'open') issue.events.push({ event: 'closed', created_at: now });
        Object.assign(issue, { state: 'closed', closed_at: now, closed_by: BOT });
        return {};
      case 'POST comments':
        issue.comments.push({ login: BOT, body: String(body['body']), created_at: now });
        return {};
      default:
        return undefined;
    }
  }

  #graphql({ query, variables }: Query): unknown {
    const { owner, name, number, after } = variables;
    const held = this.pulls.get(Number(number));
    const isAsked = ['merged', 'mergedAt', 'mergedBy', 'closingIssuesReferences(first: 100, after: $after)'];
    if (`${String(owner)}/${String(name)}` !== REPOSITORY || !isAsked.every((field) => query.includes(field)))
      return undefined;
    if (held === undefined)
      return { data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve.' }] };
    const nodes = held.names.map((named) => {
      const issue = this.issues.get(named) as Issue;
      return {
        number: named,
        state: issue.state.toUpperCase(),
        repository: { nameWithOwner: issue.repository },
        labels: connection(
          [...issue.labels].sort().map((label) => ({ name: label })),
          null,
        ),
      };
    });
    const pull: Record<string, unknown> = {
      merged: held.merged,
      mergedAt: held.merged ? MERGED_AT : null,
      mergedBy: held.merged ? { login: held.mergedBy } : null,
      closingIssuesReferences: connection(nodes, after as string | null),
    };
    const answer = { data: { repository: { pullRequest: pull } } };
    this.spoil({ answer, pull, after: after as string | null });
    return answer;
  }
}
