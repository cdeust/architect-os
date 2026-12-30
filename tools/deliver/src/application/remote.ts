// What every publication asks of the remote that holds its head, and of the forge: branches read until the remote
// answers, and a pull request opened once the forge shows the head at the published commit.
import type {
  Clock,
  Forge,
  Progress,
  PullRequestRequest,
  PullRequestResult,
  Repository,
} from '../domain/ports.js';

interface Waiting {
  readonly clock: Clock;
  readonly progress: Progress;
}

/** What reading the branches of a remote needs; `Remote` says how they are read. */
interface Reading<Remote> extends Waiting {
  readonly repository: Remote;
}

async function answered(
  read: () => 'unanswered' | undefined,
  { clock, progress }: Waiting,
  pollSeconds: number,
): Promise<void> {
  while (read() === 'unanswered') {
    progress.waiting("le dépôt distant n'a pas répondu");
    await clock.sleep(pollSeconds);
  }
}

/** The branches of the remote and what the host requires before a push: a silent remote is asked again, `pollSeconds` apart. */
export function fetchAnswered(ports: Reading<Pick<Repository, 'fetch'>>, pollSeconds: number): Promise<void> {
  return answered(() => ports.repository.fetch(), ports, pollSeconds);
}

/** The branches of the remote alone, read the same way. */
export function refreshAnswered(
  ports: Reading<Pick<Repository, 'refresh'>>,
  pollSeconds: number,
): Promise<void> {
  return answered(() => ports.repository.refresh(), ports, pollSeconds);
}

interface OpeningPorts extends Reading<Pick<Repository, 'refresh' | 'remoteHead'>> {
  readonly forge: Pick<Forge, 'identity' | 'openPullRequest'>;
}

/**
 * The pull request, opened or found. While the forge shows its head at another commit, it is asked again, `pollSeconds`
 * apart, as long as git finds the branch at the published one: GitHub moves the head after the push, not with it. The
 * branch is published by then: a destination that moves in the meantime no longer stops the delivery.
 */
export async function openPullRequest(
  request: PullRequestRequest,
  ports: OpeningPorts,
  pollSeconds: number,
): Promise<PullRequestResult> {
  let opened = ports.forge.openPullRequest(request);
  while (!opened.ok && opened.reason === "la tête de la branche de travail n'est pas le commit livré") {
    await refreshAnswered(ports, pollSeconds);
    if (ports.repository.remoteHead(request.head) !== request.hash) return opened;
    await ports.clock.sleep(pollSeconds);
    opened = ports.forge.openPullRequest(request);
  }
  // A pull request found open is taken up, by a resumed delivery among others, only when the forge says it is the
  // account that opened it; when the forge does not say whom it answers for, nothing shows it is.
  if (opened.ok && !opened.created && opened.author !== ports.forge.identity()) {
    return { ok: false, reason: 'une pull request de cette tête est ouverte par un autre compte' };
  }
  return opened;
}
