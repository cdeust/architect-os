// The forge read through the REST API of GitHub (docs/design/journal/336.md), with the token of the run: read only,
// but for the one check the publisher writes. An answer that is not what the API documents, or a status other than the
// ones each call expects, is the refusal `LOOP_FORGE_UNREADABLE`, which names the call and never the body.
// source: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
// source: https://docs.github.com/en/rest/checks/runs#create-a-check-run
// source: https://docs.github.com/en/rest/repos/repos#list-repository-activities
import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type {
  DecisionPublisher,
  ForgeActivity,
  ForgeCommit,
  ForgePull,
  ForgeReader,
  ForgeReview,
  LoopDecision,
} from '../domain/ports.js';
import {
  activitySchema,
  blobSchema,
  checkRunSchema,
  commitSchema,
  compareSchema,
  endsSchema,
  filesSchema,
  mergeBaseSchema,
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

/**
 * A page of a list holds this many items, and every page is read: a shorter one is the last. GitHub answers 502 to
 * bigger pages of heavy items (docs/design/journal/492.md).
 */
const PAGE = 30;
/**
 * GitHub lists the first 3000 changed files of a commit or of a pull request, and says nothing of the rest: past
 * them, the trees give the change whole.
 * source: https://docs.github.com/en/rest/commits/commits#get-a-commit
 * source: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files
 */
const LISTED_FILES = 3000;

const unreadable = (call: string, status: number | string): Error =>
  new Error(`LOOP_FORGE_UNREADABLE: ${call} ${status}`);

/** One request to the API with the token of the run; an API that does not answer is refused by the call it was. */
async function send(
  access: GitHubAccess,
  method: string,
  url: string,
  name: string,
  body?: unknown,
): Promise<Response> {
  return fetch(url, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${access.token}`,
      'user-agent': 'architect-os-loop',
      'x-github-api-version': '2022-11-28',
    },
    body: JSON.stringify(body),
  }).catch(() => {
    throw unreadable(name, 'unreachable');
  });
}

/** The answer of a request, checked by `schema`; a status that is not a success is refused by name. */
async function parsedAnswer<T>(response: Response, name: string, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) throw unreadable(name, response.status);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw unreadable(name, 'malformed');
  return parsed.data;
}

/** One call: the parsed answer, or undefined for a status `absent` lists; any other failure refused by name. */
async function call<T>(
  access: GitHubAccess,
  path: string,
  schema: z.ZodType<T>,
  options: { method?: string; body?: unknown; absent?: readonly number[] } = {},
): Promise<T | undefined> {
  const method = options.method ?? 'GET';
  const name = `${method} ${path}`;
  const response = await send(
    access,
    method,
    `${access.api}/repos/${access.repository}${path}`,
    name,
    options.body,
  );
  if (options.absent?.includes(response.status)) return undefined;
  return parsedAnswer(response, name, schema);
}

/** The target of the link `next` of an answer, or undefined on the last page. */
function nextLink(header: string | null): string | undefined {
  return header?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
}

/**
 * Every item of a list the API pages by cursor: each answer names the next page in its link `next`, until the last.
 * A link outside the API is never followed, so the token of the run goes nowhere else.
 * source: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
 */
async function linked<T>(
  access: GitHubAccess,
  path: string,
  schema: z.ZodType<readonly T[]>,
  include: (item: T) => boolean,
): Promise<T[]> {
  const name = `GET ${path}`;
  const items: T[] = [];
  let url: string | undefined = `${access.api}/repos/${access.repository}${path}`;
  while (url !== undefined) {
    if (!url.startsWith(`${access.api}/`)) throw unreadable(name, 'foreign link');
    const response = await send(access, 'GET', url, name);
    items.push(...(await parsedAnswer(response, name, schema)).filter(include));
    url = nextLink(response.headers.get('link'));
  }
  return items;
}

const required = async <T>(answer: Promise<T | undefined>): Promise<T> => (await answer)!;

/** Every item of a list, page after page, until a page holds fewer than a full page. */
async function pages<T>(path: string, read: (path: string) => Promise<readonly T[]>): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const separator = path.includes('?') ? '&' : '?';
    const found = await read(`${path}${separator}per_page=${PAGE}&page=${page}`);
    items.push(...found);
    if (found.length < PAGE) return items;
  }
}

/** The names a list of changed files holds: the former name of a rename too. */
const names = (files: readonly { filename: string; previous_filename?: string | undefined }[]): string[] =>
  files.flatMap((file) =>
    file.previous_filename === undefined ? [file.filename] : [file.filename, file.previous_filename],
  );

type TreeEntry = z.output<ReturnType<typeof treeSchema>>['tree'][number];

/**
 * Every entry below a commit or a folder, whole. GitHub cuts an answer it gives for a folder and all it holds; the
 * folder is then read alone, and each folder in it by its own identifier.
 * source: https://docs.github.com/en/rest/git/trees#get-a-tree
 */
async function entriesBelow(access: GitHubAccess, tree: string): Promise<readonly TreeEntry[]> {
  const path = `/git/trees/${tree}`;
  const whole = await required(call(access, `${path}?recursive=1`, treeSchema()));
  if (!whole.truncated) return whole.tree;
  const alone = await required(call(access, path, treeSchema()));
  if (alone.truncated) throw unreadable(`GET ${path}`, 'truncated');
  const entries: TreeEntry[][] = [];
  for (const entry of alone.tree) {
    const below = entry.type === 'tree' ? await entriesBelow(access, entry.sha) : [];
    entries.push([entry, ...below.map((inner) => ({ ...inner, path: `${entry.path}/${inner.path}` }))]);
  }
  return entries.flat();
}

/** Each path a tree holds that is not a folder, with its kind and its content. */
const contents = (entries: readonly TreeEntry[]): Map<string, string> =>
  new Map(
    entries
      .filter((entry) => entry.type !== 'tree')
      .map((entry) => [entry.path, `${entry.mode} ${entry.sha}`]),
  );

export class GitHubForge implements ForgeReader {
  constructor(private readonly access: GitHubAccess) {}

  // The head and the validated merge usually coincide. Reuse an immutable tree only within this decision.
  private snapshot?: { commit: string; entries: readonly TreeEntry[] };

  private async entries(commit: string) {
    if (this.snapshot?.commit !== commit)
      this.snapshot = { commit, entries: await entriesBelow(this.access, commit) };
    return this.snapshot.entries;
  }

  /** The paths whose kind or content differs between two commits: both names of a rename. */
  private async difference(from: string | undefined, to: string): Promise<string[]> {
    const before = contents(from === undefined ? [] : await this.entries(from));
    const after = contents(await this.entries(to));
    return [...new Set([...before.keys(), ...after.keys()])].filter(
      (path) => before.get(path) !== after.get(path),
    );
  }

  async branchHead(branch: string): Promise<string | undefined> {
    return (await call(this.access, `/git/ref/heads/${branch}`, refSchema(), { absent: [404] }))?.object.sha;
  }

  async commit(sha: string): Promise<ForgeCommit> {
    let parents!: string[];
    const files = await pages(`/commits/${sha}`, async (path) => {
      const commit = await required(call(this.access, path, commitSchema()));
      parents = commit.parents.map((parent) => parent.sha);
      return commit.files;
    });
    const paths = files.length < LISTED_FILES ? names(files) : await this.difference(parents[0], sha);
    return { sha, parents, paths };
  }

  async tree(sha: string): Promise<readonly string[]> {
    return (await this.entries(sha)).filter((entry) => entry.type !== 'tree').map((entry) => entry.path);
  }

  /** The hosted Build checks the seven review files against the same snapshot before reading them. */
  async regularFiles(sha: string): Promise<readonly string[]> {
    const tree = await this.entries(sha);
    if (new Set(tree.map((entry) => entry.path)).size !== tree.length) throw unreadable('tree', 'ambiguous');
    return tree
      .filter((entry) => entry.type === 'blob' && entry.mode === '100644')
      .map((entry) => entry.path);
  }

  async file(sha: string, path: string): Promise<Uint8Array | undefined> {
    const entry = (await this.entries(sha)).find((item) => item.path === path);
    if (entry?.type !== 'blob' || entry.mode !== '100644' || entry.size === undefined) return undefined;
    const blob = await required(call(this.access, `/git/blobs/${entry.sha}`, blobSchema()));
    const encoded = blob.content.replaceAll('\n', '');
    const bytes = Buffer.from(encoded, 'base64');
    if (
      blob.sha !== entry.sha ||
      blob.size !== entry.size ||
      bytes.length !== entry.size ||
      bytes.toString('base64') !== encoded
    )
      return undefined;
    // Git's object ID covers the type and byte count too (git-scm.com/book/en/v2/Git-Internals-Git-Objects).
    const id = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    return id === entry.sha ? bytes : undefined;
  }

  /**
   * Each pull request once: the newest comes first, so one that opens, or moves to this base, between two pages pushes
   * one already read onto the next. A merged one never leaves the list, since its base can no longer be changed.
   * source: https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
   */
  async pullsInto(branch: string): Promise<readonly ForgePull[]> {
    const listed = await pages(`/pulls?state=all&base=${encodeURIComponent(branch)}`, (path) =>
      required(call(this.access, path, pullsSchema())),
    );
    const pulls = new Map(listed.map((pull) => [pull.number, pull]));
    return [...pulls.values()].map((pull) => ({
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
    const reviews = await pages(`/pulls/${number}/reviews`, (path) =>
      required(call(this.access, path, reviewsSchema())),
    );
    return reviews.flatMap((review) =>
      review.user === null || review.commit_id === null
        ? []
        : [{ reviewer: review.user.id, state: review.state, commit: review.commit_id }],
    );
  }

  async pullFiles(number: number): Promise<readonly string[]> {
    const pull = `/pulls/${number}`;
    const files = await pages(`${pull}/files`, (path) => required(call(this.access, path, filesSchema())));
    if (files.length < LISTED_FILES) return names(files);
    // What a pull request changes is read from the commit its branch left its base at.
    const { base, head } = await required(call(this.access, pull, endsSchema()));
    const compared = await required(
      call(this.access, `/compare/${base.sha}...${head.sha}`, mergeBaseSchema()),
    );
    const changed = new Set(await this.difference(compared.merge_base_commit.sha, head.sha));
    if (!names(files).every((name) => changed.has(name))) throw unreadable(`GET ${pull}/files`, 'truncated');
    return [...changed];
  }

  async activity(branch: string): Promise<readonly ForgeActivity[]> {
    const ref = `refs/heads/${branch}`;
    const path = `/activity?ref=${encodeURIComponent(ref)}&per_page=${PAGE}`;
    // The query names the branch; a change of another one the answer would hold is not read as one of it.
    const changes = await linked(this.access, path, activitySchema(), (change) => change.ref === ref);
    return changes.map((change) => ({
      at: Date.parse(change.timestamp),
      type: change.activity_type,
      before: change.before,
      after: change.after,
      actor: change.actor?.id ?? null,
    }));
  }

  /**
   * The comparison of the two commits. GitHub answers 404 both for a commit it does not hold and for two commits that
   * share no history: on a 404, both commits are read, and one the forge does not hold is refused by name.
   */
  async descends(ancestor: string, head: string): Promise<boolean> {
    const compared = await call(this.access, `/compare/${ancestor}...${head}`, compareSchema(), {
      absent: [404],
    });
    if (compared === undefined) {
      await this.commit(ancestor);
      await this.commit(head);
      return false;
    }
    return compared.status === 'ahead' || compared.status === 'identical';
  }
}

/** The name of the check the decision is published under, on the head commit. */
export const CHECK_NAME = 'loop / decide';

/**
 * The title and the conclusion of the check of a decision. A stage names the commit it starts from, the state of the
 * chain, which is not the head when a commit that changes no document was pushed after it.
 */
export function checkOf(decision: LoopDecision): { conclusion: 'success' | 'neutral'; title: string } {
  return 'stage' in decision
    ? { conclusion: 'success', title: `triggers ${decision.stage} at ${decision.since}` }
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
