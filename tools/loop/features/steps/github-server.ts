// A loopback server that answers as the REST API of GitHub answers (docs/design/journal/336.md), from the history a
// scenario wrote: the adapter of GitHub reads it over HTTP, as it reads api.github.com in the job, so that the same
// story plays on the forge in memory and through the API. A scenario may make one path answer otherwise.
// source: https://docs.github.com/en/rest (the fields each route serves are the ones github-schemas.ts reads)
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ancestry, type ForgeHistory } from '../../src/infrastructure/in-memory-forge.js';
import type { LoopWorld } from './support.js';

/** What a scenario makes one path answer: a status, and a body written as is. */
export interface Fault {
  readonly status: number;
  readonly body: string;
  /** The header `link` of the answer, when the scenario writes one. */
  readonly link?: string;
}

export interface GitHubServer {
  readonly api: string;
  readonly token: string;
  /** Every request, its method and its path with its query. */
  readonly requests: { method: string; path: string; authorization: string | undefined; body: string }[];
  readonly faults: Map<string, Fault>;
}

/** GitHub lists at most this many files of a commit or of a pull request, over all the pages. */
const MANY_FILES = 3000;
/** The entries past which the server cuts a recursive tree and says so. GitHub does it at 100,000. */
const TREE_ENTRIES = 1000;

type Json = unknown;
type Route = (match: RegExpMatchArray, query: URLSearchParams) => Json | undefined;

/** A page of a list, as `per_page` and `page` ask for it. */
function page<T>(items: readonly T[], query: URLSearchParams): T[] {
  const size = Number(query.get('per_page') ?? 30);
  const at = Number(query.get('page') ?? 1);
  return items.slice((at - 1) * size, at * size);
}

const files = (paths: readonly string[] | 'truncated'): { filename: string }[] =>
  (paths === 'truncated' ? Array.from({ length: MANY_FILES }, (_, index) => `many/${index}`) : paths)
    .slice(0, MANY_FILES)
    .map((filename) => ({ filename }));

/** Every folder of the paths of a tree: GitHub lists them beside the files. */
const folders = (paths: readonly string[]): string[] => [
  ...new Set(
    paths.flatMap((path) =>
      path
        .split('/')
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
    ),
  ),
];

const digest = (...parts: string[]): string => createHash('sha1').update(parts.join('\0')).digest('hex');
/** What `git hash-object` gives: the number of a file whose bytes the history holds. */
const blobOf = (bytes: Uint8Array): string =>
  createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** The number of each file of a commit: the one its first parent gives it, until a commit changes it. */
function numbered(history: ForgeHistory, at: string): Map<string, string> {
  const { parents, paths, tree, files: held = {} } = history.commits[at]!;
  const before = parents[0] === undefined ? new Map<string, string>() : numbered(history, parents[0]);
  const changed = new Set(paths);
  return new Map(
    tree.map((path) => {
      const kept = changed.has(path) ? undefined : before.get(path);
      return [path, held[path] === undefined ? (kept ?? digest(at, path)) : blobOf(held[path])];
    }),
  );
}

/** The commit and the folder a tree is of: a folder is numbered by both. */
function treeOf(history: ForgeHistory, sha: string): { at: string; folder: string } | undefined {
  if (history.commits[sha] !== undefined) return { at: sha, folder: '' };
  for (const [at, { tree }] of Object.entries(history.commits)) {
    const folder = folders(tree).find((path) => digest(at, `${path}/`) === sha);
    if (folder !== undefined) return { at, folder: `${folder}/` };
  }
  return undefined;
}

/** A tree as the API lists it: whole below the folder when `recursive`, unless it is too long, or the folder alone. */
function listing(history: ForgeHistory, sha: string, recursive: boolean): Json | undefined {
  const found = treeOf(history, sha);
  if (found === undefined) return undefined;
  const { at, folder } = found;
  const { tree, files: held = {} } = history.commits[at]!;
  const numbers = numbered(history, at);
  const entries = [
    ...folders(tree).map((path) => ({ path, type: 'tree', mode: '040000', sha: digest(at, `${path}/`) })),
    ...tree.map((path) => ({
      path,
      type: 'blob',
      mode: '100644',
      sha: numbers.get(path),
      size: held[path]?.length,
    })),
  ]
    .filter(({ path }) => path.startsWith(folder))
    .map((entry) => ({ ...entry, path: entry.path.slice(folder.length) }))
    .filter(({ path }) => recursive || !path.includes('/'));
  const truncated = recursive && entries.length > TREE_ENTRIES;
  return { truncated, tree: truncated ? entries.slice(0, TREE_ENTRIES) : entries };
}

function blob(history: ForgeHistory, sha: string): Json | undefined {
  for (const { files: held = {} } of Object.values(history.commits))
    for (const bytes of Object.values(held))
      if (blobOf(bytes) === sha)
        return {
          sha,
          encoding: 'base64',
          size: bytes.length,
          content: Buffer.from(bytes).toString('base64'),
        };
  return undefined;
}

function routes(history: ForgeHistory): [RegExp, Route][] {
  const sha = (name: string): string => history.refs[name] ?? name;
  const pull = (number: number) => history.pulls.find((candidate) => candidate.number === number);
  return [
    [
      /^git\/ref\/heads\/(.+)$/,
      ([, branch]) => history.refs[branch!] && { object: { sha: history.refs[branch!] } },
    ],
    [/^compare\/(.+)\.\.\.(.+)$/, ([, from, to]) => compare(history, sha(from!), sha(to!))],
    [
      /^commits\/([0-9a-f]{40})$/,
      ([, at], query) => {
        const commit = history.commits[at!];
        return (
          commit && {
            sha: at,
            parents: commit.parents.map((parent) => ({ sha: parent })),
            files: page(files(commit.paths), query),
          }
        );
      },
    ],
    [
      /^git\/trees\/([0-9a-f]{40})$/,
      ([, at], query) => listing(history, at!, query.get('recursive') === '1'),
    ],
    [/^git\/blobs\/([0-9a-f]{40})$/, ([, at]) => blob(history, at!)],
    [
      /^pulls$/,
      (_, query) => page(history.pulls.filter((one) => one.baseRef === query.get('base')).map(listed), query),
    ],
    [/^pulls\/(\d+)$/, ([, number]) => githubPull(pull(Number(number)))],
    [
      /^pulls\/(\d+)\/reviews$/,
      ([, number], query) => pull(Number(number)) && page(reviews(history, Number(number)), query),
    ],
    [
      /^pulls\/(\d+)\/files$/,
      ([, number], query) =>
        pull(Number(number)) && page(files(history.pullFiles[Number(number)] ?? []), query),
    ],
  ];
}

function compare(history: ForgeHistory, from: string, to: string): Json | undefined {
  if (history.commits[from] === undefined || history.commits[to] === undefined) return undefined;
  const reached = ancestry(history, from);
  const mine = ancestry(history, to);
  const base = mine.find((commit) => reached.includes(commit));
  if (base === undefined) return undefined;
  const ahead = mine.filter((commit) => !reached.includes(commit)).length;
  const behind = reached.filter((commit) => !mine.includes(commit)).length;
  const status =
    ahead === 0 && behind === 0 ? 'identical' : behind === 0 ? 'ahead' : ahead === 0 ? 'behind' : 'diverged';
  return { status, ahead_by: ahead, behind_by: behind, merge_base_commit: { sha: base } };
}

type Pull = ForgeHistory['pulls'][number];

/**
 * A pull request as the list of a branch gives it. GitHub fills `merge_commit_sha` of an open pull request with the
 * commit of a test merge: only `merged_at` says it is merged.
 */
const listed = (pull: Pull): Json => ({
  number: pull.number,
  state: pull.open ? 'open' : 'closed',
  merged_at: pull.mergeCommit === null ? null : '2026-12-19T12:00:00Z',
  merge_commit_sha: pull.mergeCommit ?? pull.headSha,
  base: { ref: pull.baseRef, repo: { full_name: 'cdeust/architect-os' } },
  head: {
    ref: pull.headRef,
    sha: pull.headSha,
    repo: pull.headRepository === null ? null : { full_name: pull.headRepository },
  },
});

/** A pull request read alone: what the list gives, and who merged it. */
function githubPull(pull: Pull | undefined): Json | undefined {
  if (pull === undefined) return undefined;
  const merged_by = pull.mergedBy === null ? null : { id: pull.mergedBy, login: `account-${pull.mergedBy}` };
  return { ...(listed(pull) as object), merged: pull.mergeCommit !== null, merged_by };
}

/** The reviews of a pull request, and one of a deleted account, which GitHub gives without a user. */
const reviews = (history: ForgeHistory, number: number): Json[] => [
  { user: null, state: 'APPROVED', commit_id: history.pulls.find((pull) => pull.number === number)!.headSha },
  { user: { id: 1 }, state: 'APPROVED', commit_id: null },
  ...(history.reviews[number] ?? []).map((review) => ({
    user: { id: review.reviewer },
    state: review.state,
    commit_id: review.commit,
  })),
];

/**
 * The headers the API documents for a client: GitHub refuses a request without a user agent, and answers a version of
 * the API it does not know with 400; this server is stricter, and asks for the media type of the API too.
 * source: https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api
 */
const documented = (request: IncomingMessage): boolean =>
  (request.headers['user-agent'] ?? '') !== '' &&
  request.headers['x-github-api-version'] === '2022-11-28' &&
  request.headers.accept === 'application/vnd.github+json';

function answer(response: ServerResponse, status: number, body: string, link?: string): void {
  response.writeHead(status, { 'content-type': 'application/json', ...(link === undefined ? {} : { link }) });
  response.end(body);
}

/** The path under which GitHub names the next page of a list it pages by cursor: the repository by its number. */
const BY_NUMBER = '/repositories/1/activity';

/**
 * The changes of a branch, as the API lists them: `ref` written `refs/heads/<branch>` or `<branch>`, `per_page` of them
 * from the cursor `after`, and the link `next` to the rest while some are left.
 * source: https://docs.github.com/en/rest/repos/repos#list-repository-activities
 */
function activity(history: ForgeHistory, api: string, query: URLSearchParams): { body: Json; link?: string } {
  const ref = query.get('ref') ?? '';
  const branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
  const size = Number(query.get('per_page') ?? 30);
  const from = Number(query.get('after') ?? 0);
  const changes = history.activity[branch] ?? [];
  const body = changes.slice(from, from + size).map((change) => ({
    timestamp: new Date(change.at).toISOString(),
    activity_type: change.type,
    ref: `refs/heads/${branch}`,
    before: change.before,
    after: change.after,
    actor: change.actor === null ? null : { id: change.actor, login: `account-${change.actor}` },
  }));
  if (from + size >= changes.length) {
    if (from === 0) return { body };
    // A final page can still advertise the previous page. There is no next cursor to follow.
    const previous = new URLSearchParams(query);
    previous.set('after', String(from - size));
    return { body, link: `<${api}${BY_NUMBER}?${previous.toString()}>; rel="prev"` };
  }
  const next = new URLSearchParams(query);
  next.set('after', String(from + size));
  return { body, link: `<${api}${BY_NUMBER}?${next.toString()}>; rel="next"` };
}

/** Starts the server for the history `read` gives at each request, and stops it at the end of the scenario. */
export async function startGitHub(
  world: LoopWorld,
  repository: string,
  read: () => ForgeHistory,
): Promise<GitHubServer> {
  const state: GitHubServer = { api: '', token: 'loopback-token', requests: [], faults: new Map() };
  const prefix = `/repos/${repository}/`;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://loopback');
      state.requests.push({
        method: request.method ?? '',
        path: `${url.pathname}${url.search}`,
        authorization: request.headers.authorization,
        body,
      });
      if (!documented(request)) return answer(response, 400, '{"message":"Bad request"}');
      const fault = [...state.faults].find(([path]) => url.pathname.startsWith(path));
      if (fault !== undefined) return answer(response, fault[1].status, fault[1].body, fault[1].link);
      if (request.method === 'GET' && (url.pathname === `${prefix}activity` || url.pathname === BY_NUMBER)) {
        const listed = activity(read(), state.api, url.searchParams);
        return answer(response, 200, JSON.stringify(listed.body), listed.link);
      }
      if (request.method === 'POST' && url.pathname === `${prefix}check-runs`)
        return answer(response, 201, '{"id":1}');
      if (request.method !== 'GET' || !url.pathname.startsWith(prefix)) return answer(response, 404, '{}');
      const route = url.pathname.slice(prefix.length);
      for (const [pattern, serve] of routes(read())) {
        const match = route.match(pattern);
        if (match === null) continue;
        const json = serve(match, url.searchParams);
        return json === undefined
          ? answer(response, 404, '{"message":"Not Found"}')
          : answer(response, 200, JSON.stringify(json));
      }
      answer(response, 404, '{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  world.cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return Object.assign(state, { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
}
