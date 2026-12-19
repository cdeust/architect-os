// The forge read through the REST API of GitHub (docs/design/journal/336.md), with the token of the run: read only,
// but for the one check the publisher writes. An answer that is not what the API documents, or a status other than the
// ones each call expects, is the refusal `LOOP_FORGE_UNREADABLE`, which names the call and never the body.
// source: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
// source: https://docs.github.com/en/rest/checks/runs#create-a-check-run
import type { z } from 'zod';
import type {
  DecisionPublisher,
  ForgeCommit,
  ForgePull,
  ForgeReader,
  ForgeReview,
  LoopDecision,
  Truncated,
} from '../domain/ports.js';
import {
  checkRunSchema,
  commitSchema,
  compareSchema,
  filesSchema,
  mergedSchema,
  pullsSchema,
  refSchema,
  reviewsSchema,
  treeSchema,
} from './github-schemas.js';

/** Where the API is, which repository, and the token of the run. */
export interface GitHubAccess {
  readonly api: string;
  readonly repository: string;
  readonly token: string;
}

/** A page of a list holds at most this many items; a shorter page is the last. */
const PAGE = 100;
/** GitHub gives at most 3000 changed files of a commit or of a pull request: a list that long may be cut. */
const MOST_FILES = 3000;

const unreadable = (call: string, status: number | string): Error =>
  new Error(`LOOP_FORGE_UNREADABLE: ${call} ${status}`);

/** One call: the parsed answer, or undefined for a status `absent` lists; any other failure refused by name. */
async function call<T>(
  access: GitHubAccess,
  path: string,
  schema: z.ZodType<T>,
  options: { method?: string; body?: unknown; absent?: readonly number[] } = {},
): Promise<T | undefined> {
  const method = options.method ?? 'GET';
  const response = await fetch(`${access.api}/repos/${access.repository}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${access.token}`,
      'user-agent': 'architect-os-loop',
      'x-github-api-version': '2022-11-28',
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  }).catch(() => {
    throw unreadable(`${method} ${path}`, 'unreachable');
  });
  if (options.absent?.includes(response.status)) return undefined;
  if (!response.ok) throw unreadable(`${method} ${path}`, response.status);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw unreadable(`${method} ${path}`, 'malformed');
  return parsed.data;
}

const required = async <T>(answer: Promise<T | undefined>): Promise<T> => (await answer)!;

/** Every item of a list, page after page, until a page holds fewer than a full page or `most` are read. */
async function pages<T>(
  access: GitHubAccess,
  path: string,
  read: (path: string) => Promise<readonly T[]>,
  most = Infinity,
): Promise<T[] | Truncated> {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const separator = path.includes('?') ? '&' : '?';
    const found = await read(`${path}${separator}per_page=${PAGE}&page=${page}`);
    items.push(...found);
    if (items.length >= most) return 'truncated';
    if (found.length < PAGE) return items;
  }
}

/** The names a list of changed files holds: the former name of a rename too. */
const names = (files: readonly { filename: string; previous_filename?: string | undefined }[]): string[] =>
  files.flatMap((file) =>
    file.previous_filename === undefined ? [file.filename] : [file.filename, file.previous_filename],
  );

export class GitHubForge implements ForgeReader {
  constructor(private readonly access: GitHubAccess) {}

  async branchHead(branch: string): Promise<string | undefined> {
    return (await call(this.access, `/git/ref/heads/${branch}`, refSchema(), { absent: [404] }))?.object.sha;
  }

  async commit(sha: string): Promise<ForgeCommit> {
    let parents: string[] = [];
    const files = await pages(
      this.access,
      `/commits/${sha}`,
      async (path) => {
        const commit = await required(call(this.access, path, commitSchema()));
        parents = commit.parents.map((parent) => parent.sha);
        return commit.files ?? [];
      },
      MOST_FILES,
    );
    return { sha, parents, paths: files === 'truncated' ? files : names(files) };
  }

  async tree(sha: string): Promise<readonly string[] | Truncated> {
    const tree = await required(call(this.access, `/git/trees/${sha}?recursive=1`, treeSchema()));
    return tree.truncated
      ? 'truncated'
      : tree.tree.filter((entry) => entry.type !== 'tree').map((entry) => entry.path);
  }

  async pullsInto(branch: string): Promise<readonly ForgePull[]> {
    const pulls = await pages(this.access, `/pulls?state=all&base=${encodeURIComponent(branch)}`, (path) =>
      required(call(this.access, path, pullsSchema())),
    );
    return (pulls as z.output<ReturnType<typeof pullsSchema>>).map((pull) => ({
      number: pull.number,
      headRef: pull.head.ref,
      headRepository: pull.head.repo?.full_name ?? null,
      headSha: pull.head.sha,
      open: pull.state === 'open',
      mergeCommit: pull.merged_at === null ? null : pull.merge_commit_sha,
    }));
  }

  async mergedBy(number: number): Promise<number | null> {
    return (await required(call(this.access, `/pulls/${number}`, mergedSchema()))).merged_by?.id ?? null;
  }

  async reviews(number: number): Promise<readonly ForgeReview[]> {
    const reviews = await pages(this.access, `/pulls/${number}/reviews`, (path) =>
      required(call(this.access, path, reviewsSchema())),
    );
    return (reviews as z.output<ReturnType<typeof reviewsSchema>>).flatMap((review) =>
      review.user === null || review.commit_id === null
        ? []
        : [{ reviewer: review.user.id, state: review.state, commit: review.commit_id }],
    );
  }

  async pullFiles(number: number): Promise<readonly string[] | Truncated> {
    const files = await pages(
      this.access,
      `/pulls/${number}/files`,
      (path) => required(call(this.access, path, filesSchema())),
      MOST_FILES,
    );
    return files === 'truncated' ? files : names(files);
  }

  async descends(ancestor: string, head: string): Promise<boolean> {
    const compared = await call(this.access, `/compare/${ancestor}...${head}`, compareSchema(), {
      absent: [404],
    });
    return compared?.status === 'ahead' || compared?.status === 'identical';
  }
}

/** The name of the check the decision is published under, on the head commit. */
export const CHECK_NAME = 'loop / decide';

/** The title and the conclusion of the check of a decision. */
export function checkOf(decision: LoopDecision): { conclusion: 'success' | 'neutral'; title: string } {
  return 'stage' in decision
    ? { conclusion: 'success', title: `triggers ${decision.stage}` }
    : { conclusion: 'neutral', title: `triggers nothing: ${decision.refusal}` };
}

export class GitHubPublisher implements DecisionPublisher {
  constructor(private readonly access: GitHubAccess) {}

  async publish(head: string, decision: LoopDecision): Promise<void> {
    const { conclusion, title } = checkOf(decision);
    const body = {
      name: CHECK_NAME,
      head_sha: head,
      status: 'completed',
      conclusion,
      output: { title, summary: title },
    };
    await call(this.access, '/check-runs', checkRunSchema(), { method: 'POST', body });
  }
}
