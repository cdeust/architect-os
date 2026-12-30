// The delivery to a repository the operator does not own (docs/design/journal/506.md): one commit, assembled once, is
// pushed to a fork, and one pull request asks the maintainer for it. The run ends there: the merge is the maintainer's.
// The destination is a side without any method that writes (`Destination`), so nothing here can push to it.
//
// The order is the promise: what is published is proved equal to what was reviewed, its checks are played again on it,
// the operator reads the whole of what leaves and types the word, and only then is anything sent.
import { createHash } from 'node:crypto';
import type { Assembly, Destination, ForkForge, HeadRemote, Operator, Replay } from '../domain/fork-ports.js';
import type {
  Clock,
  DeliveryEntry,
  DeliveryLog,
  Effect,
  Progress,
  PublicationEntry,
  Reason,
  ReplayedCheck,
} from '../domain/ports.js';
import { publicationPage, type MaintainerText } from '../domain/publication.js';
import { remoteMatchesRepository } from '../domain/requirements.js';
import type { Publication, Target } from '../domain/target.js';
import type { Delivery } from './deliver.js';
import type { DeliverOptions, Pace, Stop } from './options.js';
import {
  commitToDeliver,
  leftOpen,
  provenPass,
  reportOf,
  targetEntry,
  type ProofPorts,
} from './proven-pass.js';
import { publishedCommit } from './published-commit.js';
import { fetchAnswered, openPullRequest, refreshAnswered } from './remote.js';

/** A target that names the fork its pull request comes from. */
export type ForkTarget = Target & { readonly publication: Publication };

export interface ForkOptions extends Omit<DeliverOptions, 'hosted'> {
  /** The title and the body the operator supplied. */
  readonly text: MaintainerText;
}

export interface ForkPorts extends ProofPorts {
  readonly repository: Destination;
  readonly head: HeadRemote;
  readonly forge: ForkForge;
  readonly assembly: Assembly;
  readonly replay: Replay;
  readonly operator: Operator;
  readonly clock: Clock;
  readonly log: DeliveryLog;
  readonly progress: Progress;
}

interface Started {
  readonly entry: DeliveryEntry & { publication: PublicationEntry };
  /** Whether the branch is still to be created on the fork: a resumed run finds it at the published commit. */
  readonly push: boolean;
  readonly intend: (effect: Effect) => void;
}

type Refused = { readonly reason: Reason };

/** Whether the declared head is the one git pushes to: asked again just before the push. */
function headAddressRefusal(head: HeadRemote, publication: Publication): Reason | undefined {
  return remoteMatchesRepository(head.pushAddresses(), publication.repository)
    ? undefined
    : 'le distant de tête ne désigne pas le dépôt de tête de la cible';
}

/** What asks the two repositories whether a delivery can take place: before the first model call, and again at its start. */
export interface AccessPorts {
  readonly repository: Pick<Destination, 'readAddresses'>;
  readonly head: HeadRemote;
  readonly forge: Pick<ForkForge, 'canonicalName' | 'headRepository'>;
}

/** Why the two repositories are not the declared ones, or cannot serve this delivery. */
function repositoriesRefusal(
  { repository, head, forge }: AccessPorts,
  target: ForkTarget,
): Reason | undefined {
  if (!remoteMatchesRepository(repository.readAddresses(), target.repository)) {
    return 'le distant ne désigne pas le dépôt de la cible';
  }
  if (forge.canonicalName() !== target.repository) {
    return 'la forge ne connaît pas le dépôt de la cible sous ce nom';
  }
  return headAddressRefusal(head, target.publication) ?? headFactsRefusal(forge, target);
}

/** What the forge says of the fork that this delivery cannot use. */
function headFactsRefusal(forge: Pick<ForkForge, 'headRepository'>, target: ForkTarget): Reason | undefined {
  const facts = forge.headRepository();
  if (facts === undefined) return 'le client de la forge ne peut pas lire le dépôt de tête';
  if (facts.name !== target.publication.repository)
    return 'la forge connaît le dépôt de tête sous un autre nom';
  if (!facts.forkOf.includes(target.repository))
    return "le dépôt de tête n'est pas un fork de la destination";
  return facts.push ? undefined : 'ce compte ne peut pas écrire dans le dépôt de tête';
}

/** Whether git, authenticated as the push will be, could create `branch` at `hash` on the fork. Nothing is written. */
function rehearsalRefusal(head: HeadRemote, hash: string, branch: string): Reason | undefined {
  const answer = head.rehearsePush(hash, branch);
  if (answer === 'unreachable') return "git n'a pas pu s'authentifier auprès du dépôt de tête";
  return answer === 'taken'
    ? 'cette branche existe déjà sur le dépôt de tête avec un autre contenu'
    : undefined;
}

/** The branch of a step on the fork. */
const branchOf = (target: ForkTarget, step: string): string => target.workPrefix + step;

/**
 * Whether a delivery of `step` could reach both repositories from here, with the credentials it will push and ask with:
 * two reads of the forge and a rehearsed push of `hash`, a commit the worktree holds. Undefined when nothing refuses.
 */
export function accessRefusal(
  step: string,
  hash: string,
  target: ForkTarget,
  ports: AccessPorts,
): Reason | undefined {
  return repositoriesRefusal(ports, target) ?? rehearsalRefusal(ports.head, hash, branchOf(target, step));
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The preconditions: nothing is sent, and a refusal is not logged. */
async function prerequisites(
  options: ForkOptions,
  target: ForkTarget,
  pollSeconds: number,
  ports: ForkPorts,
): Promise<Started | Refused> {
  const { repository, head } = ports;
  const { publication } = target;
  const found = commitToDeliver(repository);
  if ('reason' in found) return found;
  const reviewed = found.hash;
  const pass = provenPass(reviewed, options.name, target, ports);
  if ('reason' in pass) return pass;
  const problem = repositoriesRefusal(ports, target);
  if (problem !== undefined) return { reason: problem };
  await fetchAnswered(ports, pollSeconds);
  await refreshAnswered({ ...ports, repository: head }, pollSeconds);
  const tip = repository.remoteHead(target.destination);
  if (tip === undefined) return { reason: 'la destination est introuvable sur son distant' };
  const published = publishedCommit(
    { reviewed, origin: pass.start, tip },
    { message: options.text.title, author: publication.author },
    repository,
    ports.assembly,
  );
  if ('reason' in published) return published;
  const report = reportOf(reviewed, pass, repository);
  if ('reason' in report) return report;
  const branch = branchOf(target, options.name);
  const taken = rehearsalRefusal(head, published.commit, branch);
  if (taken !== undefined) return { reason: taken };
  const { admission } = pass;
  const binding = { hash: published.commit, admission, target: options.targetSha256 };
  const left = leftOpen(
    ports.log.interrupted(options.name),
    binding,
    (name) => head.remoteHead(name),
    // A published commit follows the maintainer's, never another of ours: it takes up no branch but its own.
    (other) => other === published.commit,
  );
  if ('reason' in left) return left;
  return {
    entry: {
      outcome: 'delivered',
      hash: reviewed,
      step: options.name,
      ...left.counts,
      target: targetEntry(target, pass, options.targetSha256),
      checks: publication.checks.map(({ name }) => name),
      ci: 'none declared',
      gate: 'none declared',
      published: [],
      publication: {
        repository: publication.repository,
        branch,
        commit: published.commit,
        base: published.base,
        origin: pass.start,
        files: published.files,
        text: sha256(`${options.text.title}\n\n${options.text.body}`),
        report: report.report,
      },
    },
    push: head.remoteHead(branch) !== published.commit,
    intend: (effect) => ports.log.intend({ step: options.name, ...binding, effect }),
  };
}

/** The one push, which can only create the branch, then the pull request. */
async function publish(
  { entry, push, intend }: Started,
  options: ForkOptions,
  target: ForkTarget,
  pollSeconds: number,
  ports: ForkPorts,
): Promise<Reason | undefined> {
  const { head } = ports;
  const { branch, commit } = entry.publication;
  // The operator may have taken an hour to read: the remote is the declared one still.
  const moved = headAddressRefusal(head, target.publication);
  if (moved !== undefined) return moved;
  if (push) {
    intend({ kind: 'push', branch });
    if (head.push(commit, branch, true) === 'refused') return 'push refusé';
    entry.published.push(branch);
  }
  const { title, body } = options.text;
  intend({ kind: 'pull request', head: branch, base: target.destination, body: sha256(body) });
  const opened = await openPullRequest(
    {
      head: branch,
      base: target.destination,
      hash: commit,
      title,
      body,
      ...(options.draft ? { draft: options.draft } : {}),
    },
    { ...ports, repository: head },
    pollSeconds,
  );
  if (!opened.ok) return opened.reason;
  entry.pullRequest = {
    number: opened.number,
    url: opened.url,
    created: opened.created,
    body: sha256(body),
  };
  return undefined;
}

/** The phases over a commit that passed the preconditions; the first that fails ends the run. */
async function play(
  started: Started,
  options: ForkOptions,
  target: ForkTarget,
  pollSeconds: number,
  ports: ForkPorts,
): Promise<Stop | undefined> {
  const { entry } = started;
  const { publication } = entry;
  ports.progress.phase('contrôles');
  const checks: readonly ReplayedCheck[] = await ports.replay.play(
    publication.commit,
    target.publication.checks,
  );
  publication.checks = checks;
  if (!checks.every((check) => check.passed)) {
    return { phase: 'contrôles', reason: 'un contrôle a échoué sur le commit publié' };
  }
  if (options.until === 'ci') {
    entry.outcome = 'ready';
    return undefined;
  }
  ports.progress.phase('accord');
  const page = publicationPage(
    target,
    target.publication,
    { ...publication, checks, reviewed: entry.hash, draft: options.draft === true },
    options.text,
  );
  if (!(await ports.operator.confirms(page))) {
    return { phase: 'accord', reason: "l'opérateur n'a pas confirmé la publication" };
  }
  ports.progress.phase('publication');
  const reason = await publish(started, options, target, pollSeconds, ports);
  return reason === undefined ? undefined : { phase: 'publication', reason };
}

export async function deliverFromFork(
  options: ForkOptions,
  target: ForkTarget,
  { pollSeconds }: Pace,
  ports: ForkPorts,
): Promise<Delivery> {
  ports.progress.phase('préalables');
  const started = await prerequisites(options, target, pollSeconds, ports);
  if ('reason' in started) return { outcome: 'stopped', phase: 'préalables', reason: started.reason };
  const { entry } = started;
  const stop = await play(started, options, target, pollSeconds, ports);
  if (stop !== undefined) Object.assign(entry, { outcome: 'stopped', ...stop });
  ports.log.append(entry);
  return entry;
}
