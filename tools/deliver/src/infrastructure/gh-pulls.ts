// The pull requests of `GhForge` (gh-forge.ts), pure: how the forge names the head of one, and what it must answer. The
// head may be in a fork of the repository that receives the pull request (docs/design/journal/506.md).
import type { PullRequestRequest, PullRequestResult } from '../domain/ports.js';
import type { Pull } from './gh-shapes.js';

/** The repository that receives the pull request, and the one that holds its head: `owner/name`, the same or a fork. */
export interface Sides {
  readonly base: string;
  readonly head: string;
}

/** `owner:branch`, by which the forge names a branch of any repository of the network. */
function headLabel({ head }: Sides, branch: string): string {
  return `${head.split('/')[0]}:${branch}`;
}

/** Where the forge lists the open pull requests of this head to this base. */
export function openAddress(sides: Sides, { head, base }: PullRequestRequest): string {
  const query = [`head=${encodeURIComponent(headLabel(sides, head))}`, `base=${encodeURIComponent(base)}`];
  return `repos/${sides.base}/pulls?${query.join('&')}&state=open`;
}

/**
 * The fields of a new pull request, as arguments of the client. A head in another repository is `owner:branch`:
 * https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request
 */
export function requestFields(sides: Sides, request: PullRequestRequest): string[] {
  const head = sides.head === sides.base ? request.head : headLabel(sides, request.head);
  return [
    // `-f` is a raw field: a value that starts with `@` is a text, never the name of a file to read (`-F`).
    '-f',
    `head=${head}`,
    '-f',
    `base=${request.base}`,
    '-f',
    `title=${request.title}`,
    '-f',
    `body=${request.body}`,
    '-F',
    `draft=${request.draft === true}`,
  ];
}

/** Whether this is an open pull request of the asked branch of the head repository, to the asked branch of the base. */
export function isRequested(pull: Pull, sides: Sides, request: PullRequestRequest): boolean {
  return (
    pull.state === 'open' &&
    pull.head.ref === request.head &&
    pull.head.repo?.full_name === sides.head &&
    pull.base.ref === request.base &&
    pull.html_url === `https://github.com/${sides.base}/pull/${pull.number}`
  );
}

/** Its state, its commit and its text, against what was asked. */
export function answersRequest(pull: Pull, request: PullRequestRequest, created: boolean): PullRequestResult {
  if (pull.draft !== (request.draft === true))
    return {
      ok: false,
      reason: pull.draft
        ? 'une pull request en brouillon est ouverte pour cette tête'
        : 'la forge ne confirme pas le brouillon demandé',
    };
  if (pull.head.sha !== request.hash) {
    return { ok: false, reason: "la tête de la branche de travail n'est pas le commit livré" };
  }
  // The delivery journal commits to the complete raw Markdown. Never repair an author's edit.
  if (pull.body !== request.body)
    return { ok: false, reason: 'le corps de la pull request diffère du texte demandé' };
  return { ok: true, number: pull.number, url: pull.html_url, created, author: pull.user.login };
}
