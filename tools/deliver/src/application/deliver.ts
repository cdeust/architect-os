// The delivery command (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande de livraison »): six phases
// over the ports, the first that fails ends the run. Everything is bound to the one hash read in phase 1; no phase
// reads HEAD again. The destination is never pushed: the run ends with a pull request to it, on the work branch, which
// it opens or finds (docs/design/exigences-spec.md, §4). A port that throws is not a reason of the list: the error
// leaves `deliver` as it is.
import { createHash } from 'node:crypto';
import type { Decide } from '@architect-os/contracts/decision-table';
import { planPublication } from '../domain/plan.js';
import type {
  Clock,
  DeliveryEntry,
  DeliveryLog,
  Effect,
  Forge,
  Gate,
  Progress,
  Reason,
  Repository,
} from '../domain/ports.js';
import { pullRequestBody, pullRequestTitle } from '../domain/pull-request.js';
import { applicationAccount, remoteIsHttps, remoteMatchesRepository } from '../domain/requirements.js';
import type { GateRequirement, Target } from '../domain/target.js';
import { trialBranch } from '../domain/trial.js';
import { awaitCi, type Awaited } from './await-ci.js';
import { playGate, type TrialGate } from './gate-phase.js';
import type { DeliverOptions, Pace, Refusal, Stop } from './options.js';
import {
  commitToDeliver,
  leftOpen,
  provenPass,
  reportOf,
  targetEntry,
  type ProofPorts,
  type ProvenPass,
} from './proven-pass.js';
import { fetchAnswered, openPullRequest } from './remote.js';

export interface DeliverPorts extends ProofPorts {
  /** The trusted launcher's publication decision, shared by local and hosted delivery. */
  readonly decide: Decide;
  readonly repository: Repository;
  readonly forge: Forge;
  /** The gate of a target that declares one: built from its requirement, and only then. A hosted delivery plays none. */
  readonly gate: ((requirement: GateRequirement) => Gate) | TrialGate;
  readonly clock: Clock;
  readonly log: DeliveryLog;
  readonly progress: Progress;
}

export type Delivery = DeliveryEntry | Refusal;

/** What phase 1 found: the work branch, where the remote had it, and the record of the step. */
interface Started {
  ok: true;
  entry: DeliveryEntry;
  work: string;
  /** Where the work branch was (undefined: the remote had no work branch). */
  remote: string | undefined;
  /** The work branch is behind the hash, or absent, and is pushed. */
  push: boolean;
  /** Draft publication never advances an existing branch and verifies the PR is a draft. */
  draft: true | undefined;
  /** The title and the body of the pull request, rendered once from the record, before any push. */
  title: string;
  body: string;
  /** The run the delivery waits for; undefined when the target declares no CI. */
  ci: Awaited | undefined;
  /** Records an effect, bound to this delivery, before it is attempted (docs/design/journal/214.md). */
  intend: (effect: Effect) => void;
}

type Start = Started | { ok: false; reason: Reason };

function refuse(reason: Reason): Start {
  return { ok: false, reason };
}

/** The branches of the name, or the reason they are refused. */
function branchesOf(
  options: DeliverOptions,
  target: Target,
  hash: string,
  draft: true | undefined,
): { trial: string; work: string } | { reason: Reason } {
  const prefix = draft ? `${target.trialPrefix}${hash}-` : target.trialPrefix;
  const name = options.hosted?.step ?? options.name;
  const trial = trialBranch(prefix, name);
  // The name passed the expression of the trial branch: the work branch is the other prefix and the same name.
  const work = `${target.workPrefix}${name}`;
  if (trial === undefined || trial === work) return { reason: "nom de branche d'essai refusé" };
  // A push to the destination is what its ruleset refuses outside a pull request: the delivery never asks for one.
  if (trial === target.destination || work === target.destination) {
    return { reason: "la destination n'accepte qu'une pull request" };
  }
  return { trial, work };
}

// Re-evaluate the live repository, remote addresses and identity, never a cached earlier observation.
function repositoryRefusal(repository: Repository, forge: Forge, target: Target): Reason | undefined {
  const { identity } = target.requires;
  const addresses = repository.pushAddresses();
  if (!remoteMatchesRepository(addresses, target.repository)) {
    return 'le distant ne désigne pas le dépôt de la cible';
  }
  if (forge.canonicalName() !== target.repository) {
    return 'la forge ne connaît pas le dépôt de la cible sous ce nom';
  }
  // An application is required before any push: of git, which a token authenticates over https alone, and of the
  // forge. The operator's identity requires nothing, and the forge is not asked who it answers for.
  if (identity !== 'operator') {
    if (!remoteIsHttps(addresses, target.repository)) {
      return "sous une application, le distant n'est pas l'adresse https du dépôt de la cible";
    }
    if (forge.identity() !== applicationAccount(identity.app)) {
      return "la forge n'agit pas sous l'identité que la cible exige";
    }
  }
  return undefined;
}

/** The body of the pull request: the report of the step, then what the delivery alone knows. */
function bodyOf(
  report: string,
  hash: string,
  pass: ProvenPass,
  options: DeliverOptions,
  target: Target,
  repository: Repository,
): string {
  const { record, receipt, start } = pass;
  const stepFiles = repository
    .committedEntries(hash, `steps/${record.step}`)
    .map((entry) => entry.path)
    .sort();
  // From the commit the first pass of the step started from, so that the passes refused before this one are delivered
  // too. Never substitute the moving destination, a plan or the working tree.
  const changedFiles = repository
    .changedPaths(start, hash)
    .filter((path) => !path.startsWith(`steps/${record.step}/`))
    .sort();
  return pullRequestBody(report, record, {
    repository: target.repository,
    hash,
    name: record.step,
    requires: target.requires,
    appendOnly: target.appendOnly,
    targetDigests: { admittedSha256: receipt.target.sha256, appliedSha256: options.targetSha256 },
    stepFiles,
    changedFiles,
    start,
    hosted: options.hosted,
    draft: options.draft,
  });
}

/** Phase 1. */
async function prerequisites(
  options: DeliverOptions,
  target: Target,
  pollSeconds: number,
  ports: DeliverPorts,
): Promise<Start> {
  const { repository, forge, log } = ports;
  const found = commitToDeliver(repository);
  if ('reason' in found) return refuse(found.reason);
  const { hash } = found;
  // The same proved decision controls the branch lease and the requested PR state.
  const mode = ports.decide('draft_publication', {
    hosted: options.hosted !== undefined,
    draftRequested: options.draft === true,
  });
  if (mode !== 'draft' && mode !== 'ready_allowed') throw new Error('DELIVERY_MODE_UNPROVEN');
  const draft = mode === 'draft' ? true : undefined;
  const branches = branchesOf(options, target, hash, draft);
  if ('reason' in branches) return refuse(branches.reason);
  const pass = provenPass(hash, options.name, target, ports);
  if ('reason' in pass) return refuse(pass.reason);
  const problem = repositoryRefusal(repository, forge, target);
  if (problem !== undefined) return refuse(problem);
  await fetchAnswered(ports, pollSeconds);
  const work = repository.remoteHead(branches.work);
  const plan = planPublication(hash, work, (ancestor) => repository.isAncestor(ancestor, hash));
  if (!plan.ok) return refuse(plan.reason);
  const report = reportOf(hash, pass, repository);
  if ('reason' in report) return refuse(report.reason);
  const body = bodyOf(report.report, hash, pass, options, target, repository);
  const { step, ci } = target.requires;
  // Without a declared CI nothing waits for a run: no trial branch is pushed, and the entry says none is declared.
  const awaited: Awaited | undefined =
    ci === 'none' ? undefined : { requirement: ci, trial: branches.trial, asked: { attempts: 0, polls: 0 } };
  const { admission } = pass;
  const left = leftOpen(
    log.interrupted(options.name),
    { hash, admission, target: options.targetSha256 },
    (branch) => repository.remoteHead(branch),
    (ancestor) => repository.isAncestor(ancestor, hash),
  );
  if ('reason' in left) return refuse(left.reason);
  const entry: DeliveryEntry = {
    outcome: 'delivered',
    hash,
    step: options.name,
    ...left.counts,
    target: targetEntry(target, pass, options.targetSha256),
    checks: step.checks === 'none' ? 'none declared' : step.checks,
    ...(awaited === undefined ? { ci: 'none declared' } : { trial: awaited.trial, ci: awaited.asked }),
    gate: undefined,
    published: [],
  };
  return {
    ok: true,
    entry,
    work: branches.work,
    remote: work,
    push: plan.push,
    draft,
    title: pullRequestTitle(target.pullRequestTitle, options.hosted?.step ?? pass.record.step),
    body,
    ci: awaited,
    intend: (effect) =>
      log.intend({ step: options.name, hash, admission, target: options.targetSha256, effect }),
  };
}

/** Phase 2. */
function pushTrial(
  hash: string,
  trial: string,
  start: Started,
  repository: Repository,
  createOnly?: true,
): Stop | undefined {
  // The trial of a draft is named after its commit. Already there at that commit, it has its run: the job before this
  // one pushed it (journal 494). At any other commit it is refused below.
  if (createOnly && repository.remoteHead(trial) === hash) return undefined;
  start.intend({ kind: 'push', branch: trial });
  if (repository.push(hash, trial, createOnly) === 'refused') {
    return { phase: "branche d'essai", reason: "push de la branche d'essai refusé" };
  }
  return undefined;
}

/**
 * Phase 5. Just before, the work branch is read again and must be where phase 1 found it: at the hash, behind it, or
 * absent. It is pushed when it is behind or absent; then the pull request from it to the destination is opened, or the
 * open one found.
 */
async function publish(
  entry: DeliveryEntry,
  start: Started,
  target: Target,
  config: Pace,
  ports: DeliverPorts,
): Promise<Stop | undefined> {
  const { repository } = ports;
  await fetchAnswered(ports, config.pollSeconds);
  if (repository.remoteHead(start.work) !== start.remote) {
    return { phase: 'publication', reason: 'une branche distante a bougé' };
  }
  if (start.push) {
    start.intend({ kind: 'push', branch: start.work });
    // Advancing an existing branch could publish to a ready PR before the forge can check its state.
    if (repository.push(entry.hash, start.work, start.draft) === 'refused') {
      return { phase: 'publication', reason: 'push refusé' };
    }
    entry.published.push(start.work);
  }
  const body = createHash('sha256').update(start.body).digest('hex');
  start.intend({ kind: 'pull request', head: start.work, base: target.destination, body });
  const request = {
    head: start.work,
    base: target.destination,
    hash: entry.hash,
    title: start.title,
    body: start.body,
    ...(start.draft ? { draft: start.draft } : {}),
  };
  const opened = await openPullRequest(request, ports, config.pollSeconds);
  if (!opened.ok) return { phase: 'publication', reason: opened.reason };
  entry.pullRequest = { number: opened.number, url: opened.url, created: opened.created, body };
  return undefined;
}

/**
 * Phases 2 to 6, over a commit that passed the preconditions. A phase the target does not require is not played, and
 * the entry says so: no trial branch and no question to the forge without a declared CI, no gate without a declared one.
 */
async function play(
  entry: DeliveryEntry,
  start: Started,
  options: DeliverOptions,
  target: Target,
  config: Pace,
  ports: DeliverPorts,
): Promise<Stop | undefined> {
  const { progress, repository } = ports;
  const { ci } = start;
  const { gate } = target.requires;
  if (ci !== undefined) {
    progress.phase("branche d'essai");
    const trial = pushTrial(entry.hash, ci.trial, start, repository, start.draft);
    if (trial !== undefined) return trial;
  }
  const judge =
    typeof ports.gate !== 'function' ? ports.gate : gate === 'none' ? undefined : ports.gate(gate);
  if (judge === undefined) entry.gate = 'none declared';
  else {
    progress.phase('porte');
    const red = await playGate(entry, target.appendOnly, judge, repository);
    if (red !== undefined) return red;
  }
  if (ci !== undefined) {
    progress.phase('CI');
    const red = await awaitCi(entry.hash, ci, config.pollSeconds, ports);
    if (red !== undefined) return red;
  }
  if (options.until === 'ci') {
    entry.outcome = 'ready';
    return undefined;
  }
  progress.phase('publication');
  const refused = await publish(entry, start, target, config, ports);
  if (refused !== undefined) return refused;
  if (ci !== undefined) {
    progress.phase('rangement');
    // The branch deleted is the trial of this commit, still at it: `deleteRemoteBranch` refuses any other.
    start.intend({ kind: 'delete', branch: ci.trial });
    repository.deleteRemoteBranch(ci.trial, entry.hash);
  }
  return undefined;
}

/**
 * `target` is what the delivery is told of the repository it delivers to; `config`, how the command works on this host:
 * the time between two of its questions to the forge.
 */
export async function deliver(
  options: DeliverOptions,
  target: Target,
  config: Pace,
  ports: DeliverPorts,
): Promise<Delivery> {
  ports.progress.phase('préalables');
  const start = await prerequisites(options, target, config.pollSeconds, ports);
  if (!start.ok) return { outcome: 'stopped', phase: 'préalables', reason: start.reason };
  const { entry } = start;
  const stop = await play(entry, start, options, target, config, ports);
  if (stop !== undefined) {
    entry.outcome = 'stopped';
    entry.phase = stop.phase;
    entry.reason = stop.reason;
  }
  ports.log.append(entry);
  return entry;
}
