// What the REST API of GitHub answers the loop and the admission of a hosted Build, read from the repository of the
// scenario: its branches, commits, trees and comparisons are those Git gives, never a list written beside them. The
// pull requests of the three approved documents are derived from the commits of the branch of the Step. Those into its
// default branch are the ones the client of the delivery lists, so one it opened is seen here too.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';

const MISSING = Symbol('404');

/**
 * `start`: the commit of the approved Plan, three commits above `destination`. `trunk`: the default branch.
 * `opened`: the pull requests into it.
 * @param {{ origin: string, repository: string, trunk: string, step: string, destination: string, start: string, operator: number, token: string,
 *   opened: () => object[] }} run
 */
export function gitHubRest({ origin, repository, trunk, step, destination, start, operator, token, opened }) {
  /** @param {...string} args */
  const git = (...args) => {
    const env = machineIndependentGitEnvironment();
    const { status, stdout } = spawnSync('git', ['-C', origin, ...args], { env, maxBuffer: 1 << 30 });
    return status === 0 ? stdout : undefined;
  };
  /** @param {...string} args */
  const text = (...args) =>
    git(...args)
      ?.toString()
      .trim();
  /** @param {...string} args */
  const listed = (...args) =>
    git(...args)
      .toString()
      .split('\0')
      .filter(Boolean);
  const branch = 'step/' + step;
  const api = `https://api.github.com/repos/${repository}/`;
  const repo = { full_name: repository };
  const merges = text('rev-list', '--reverse', `${destination}..${start}`)
    .split('\n')
    .map((sha, index) => ({ sha, number: index + 1, before: text('rev-parse', sha + '^') }));
  assert.equal(merges.length, 3, 'one commit for the intent, one for the Spec, one for the Plan');
  /** The head a person approved: a squash writes another commit on the branch. @param {number} number */
  const proposed = (number) => String(number).repeat(40);
  const at = ({ number }) => new Date(number).toISOString();
  const count = (from, to) => Number(text('rev-list', '--count', `${from}..${to}`));

  /** @type {[RegExp, (...found: string[]) => unknown][]} */
  const routes = [
    [
      /^git\/ref\/heads\/(.+)$/,
      (name) => {
        const sha = text('rev-parse', '--verify', '--quiet', 'refs/heads/' + name);
        return sha ? { object: { sha } } : MISSING;
      },
    ],
    [
      /^commits\/(\w{40})$/,
      (sha) => ({
        sha,
        parents: text('rev-list', '--parents', '-n1', sha)
          .split(' ')
          .slice(1)
          .map((parent) => ({ sha: parent })),
        files: listed('diff-tree', '--no-commit-id', '--name-only', '-r', '-z', sha).map((filename) => ({
          filename,
        })),
      }),
    ],
    [
      /^git\/trees\/(\w{40})$/,
      (sha) => ({
        truncated: false,
        tree: listed('ls-tree', '-r', '-t', '-l', '-z', sha).map((line) => {
          const [, mode, type, id, size, path] = /^(\d+) (\w+) (\w+) +(\d+|-)\t(.*)$/s.exec(line);
          return { mode, type, sha: id, path, ...(size !== '-' && { size: Number(size) }) };
        }),
      }),
    ],
    [
      /^git\/blobs\/(\w{40})$/,
      (sha) => {
        const bytes = git('cat-file', 'blob', sha);
        return { sha, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') };
      },
    ],
    [
      /^compare\/(\w{40})\.\.\.(\w{40})$/,
      (from, to) => {
        if ([from, to].some((sha) => git('cat-file', '-e', sha + '^{commit}') === undefined)) return MISSING;
        const [ahead, behind] = [count(from, to), count(to, from)];
        const status = ahead && behind ? 'diverged' : ahead ? 'ahead' : behind ? 'behind' : 'identical';
        return { status };
      },
    ],
    [
      /^activity$/,
      () =>
        merges.toReversed().map((merge) => ({
          timestamp: at(merge),
          activity_type: 'pr_merge',
          ref: 'refs/heads/' + branch,
          before: merge.before,
          after: merge.sha,
          actor: { id: operator },
        })),
    ],
    [/^pulls\/[123]$/, () => ({ merged_by: { id: operator } })],
    [
      /^pulls\/([123])\/reviews$/,
      (number) => [{ user: { id: operator }, state: 'APPROVED', commit_id: proposed(Number(number)) }],
    ],
  ];
  /** @param {string | null} base */
  const pulls = (base) => {
    if (base === trunk) return opened().map((pull) => ({ merged_at: null, merge_commit_sha: null, ...pull }));
    assert.equal(base, branch);
    return merges.map((merge) => ({
      number: merge.number,
      state: 'closed',
      merged_at: at(merge),
      merge_commit_sha: merge.sha,
      head: { ref: 'proposal-' + merge.number, sha: proposed(merge.number), repo },
    }));
  };

  /** @param {string} url @param {{ method: string, headers: Record<string, string> }} options */
  return async (url, { method, headers }) => {
    assert.ok(url.startsWith(api), url);
    assert.deepEqual(
      [method, headers.authorization],
      ['GET', 'Bearer ' + token],
      'the loop reads, with the token of the job',
    );
    const { searchParams } = new URL(url);
    const path = url.slice(api.length).split('?')[0];
    // No list of a scenario fills a page.
    assert.equal(searchParams.get('page') ?? '1', '1', url);
    if (path === 'pulls') return Response.json(pulls(searchParams.get('base')));
    for (const [route, answer] of routes) {
      const found = route.exec(path);
      if (!found) continue;
      const body = answer(...found.slice(1));
      return body === MISSING ? Response.json({}, { status: 404 }) : Response.json(body);
    }
    throw Error('a call no scenario answers: ' + path);
  };
}
