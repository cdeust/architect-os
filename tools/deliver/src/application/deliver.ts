// The delivery command (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande de livraison »): six phases
// over the ports, the first that fails ends the run. Everything is bound to the one hash read in phase 1; no phase
// reads HEAD again. The destination is never pushed: the run ends with a pull request to it, on the work branch, which
// it opens or finds (docs/design/exigences-spec.md, §4). A port that throws is not a reason of the list: the error
// leaves `deliver` as it is.
import { createHash } from 'node:crypto';
import type { DeliverConfig } from '../domain/config.js';
import { onlyAppended } from '../domain/append-only.js';
import { ciState } from '../domain/ci.js';
import { resumption } from '../domain/intents.js';
import { planPublication } from '../domain/plan.js';
import type {
  Admissions,
  AdmissionReceiptView,
  CiProgress,
  CiRun,
  Clock,
  DeliveryEntry,
  DeliveryLog,
  Effect,
  Forge,
  Gate,
  Phase,
  Progress,
  PullRequestResult,
  Reason,
  Repository,
} from '../domain/ports.js';
import {
  applicationAccount,
  checksHeld,
  outcomeHeld,
  remoteIsHttps,
  remoteMatchesRepository,
} from '../domain/requirements.js';
import type { CiRequirement, GateRequirement, Target } from '../domain/target.js';
import {
  bodyFits,
  pullRequestBody,
  pullRequestTitle,
  stepCheckCommands,
  type ParseRecord,
  type StepRecordView,
} from '../domain/pull-request.js';
import { trialBranch } from '../domain/trial.js';

/** The two cadences of the questions the delivery asks the forge (`tools/deliver/deliver.json`). */
export type Pace = Pick<DeliverConfig, 'pollSeconds' | 'pullRequestPolls'>;

export interface DeliverOptions {
  readonly name: string;
  readonly until: 'end' | 'ci';
  /** SHA-256 of the target description bytes applied by this delivery. */
  readonly targetSha256: string;
}

export interface DeliverPorts {
  readonly repository: Repository;
  readonly forge: Forge;
  /** The gate of a target that declares one: built from its requirement, and only then. */
  readonly gate: (requirement: GateRequirement) => Gate;
  readonly clock: Clock;
  readonly log: DeliveryLog;
  readonly progress: Progress;
  /** The host authority that holds sealed Step admission receipts. */
  readonly admissions: Admissions;
  /** The schema of the Step record, over the text the commit holds. */
  readonly parseRecord: ParseRecord;
}

/** A run stopped by a precondition: nothing was done, nothing is logged. */
export interface Refusal {
  outcome: 'stopped';
  phase: 'préalables';
  reason: Reason;
}

export type Delivery = DeliveryEntry | Refusal;

interface Stop {
  phase: Phase;
  reason: Reason;
}

/** What phase 1 found: the work branch, where the remote had it, and the record of the step. */
interface Started {
  recheck?: () => boolean;
  ok: true;
  entry: DeliveryEntry;
  work: string;
  /** Where the work branch was (undefined: the remote had no work branch). */
  remote: string | undefined;
  /** The work branch is behind the hash, or absent, and is pushed. */
  push: boolean;
  /** The title and the body of the pull request, rendered once from the record, before any push. */
  title: string;
  body: string;
  /** The run the delivery waits for; undefined when the target declares no CI. */
  ci: Awaited | undefined;
  /** Records an effect, bound to this delivery, before it is attempted (docs/design/journal/214.md). */
  intend: (effect: Effect) => void;
}

/** The CI a target declares, the trial branch whose push starts its run, and what the delivery asked of it. */
interface Awaited {
  requirement: CiRequirement;
  trial: string;
  asked: CiProgress;
}

type Start = Started | { ok: false; reason: Reason };

function refuse(reason: Reason): Start {
  return { ok: false, reason };
}

/** The branches of the name, or the reason they are refused. */
function branchesOf(
  options: DeliverOptions,
  target: Target,
): { trial: string; work: string } | { reason: Reason } {
  const trial = trialBranch(target.trialPrefix, options.name);
  // The name passed the expression of the trial branch: the work branch is the other prefix and the same name.
  const work = `${target.workPrefix}${options.name}`;
  if (trial === undefined || trial === work) return { reason: "nom de branche d'essai refusé" };
  // A push to the destination is what its ruleset refuses outside a pull request: the delivery never asks for one.
  if (trial === target.destination || work === target.destination) {
    return { reason: "la destination n'accepte qu'une pull request" };
  }
  return { trial, work };
}

/** The record of the step, as the commit holds it, or the reason it is refused. */
function recordOf(
  hash: string,
  name: string,
  repository: Repository,
  parseRecord: ParseRecord,
): StepRecordView | Reason {
  const bytes = repository.committedFile(hash, `steps/${name}/record.json`);
  if (bytes === undefined) return "enregistrement d'étape absent";
  const record = parseRecord(bytes);
  // A record of another step, copied in this folder, is not the record of this one.
  if (record === undefined || record.step !== name) return "enregistrement d'étape refusé";
  return record;
}

const NOT_APPROVED = 'accord de publication non vérifié';

// One decision at preflight and at every later publication boundary. Re-evaluate the
// live repository, remote addresses and identity, never a cached earlier observation.
function repositoryRefusal(
  repository: Repository,
  forge: Forge,
  target: Target,
  audience: NonNullable<AdmissionReceiptView['publication']>['audience'] | undefined,
): Reason | undefined {
  const { identity } = target.requires;
  const addresses = repository.pushAddresses();
  if (!remoteMatchesRepository(addresses, target.repository)) {
    return 'le distant ne désigne pas le dépôt de la cible';
  }
  if (forge.canonicalName(audience) !== target.repository) {
    if (audience) return NOT_APPROVED;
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

/** Phase 1. */
function prerequisites(
  options: DeliverOptions,
  target: Target,
  ports: Pick<DeliverPorts, 'repository' | 'forge' | 'admissions' | 'parseRecord' | 'log'>,
): Start {
  const { repository, forge, admissions, parseRecord, log } = ports;
  if (repository.holdsNestedRepository()) return refuse("dépôt imbriqué dans l'arbre");
  if (!repository.isClean()) return refuse('arbre non propre');
  const hash = repository.head();
  if (!/^[0-9a-f]{40}$/.test(hash)) return refuse('empreinte de commit invalide');
  const branches = branchesOf(options, target);
  if ('reason' in branches) return refuse(branches.reason);
  const record = recordOf(hash, options.name, repository, parseRecord);
  if (typeof record === 'string') return refuse(record);
  if (record.admission_sha256 === undefined) {
    return refuse("l'enregistrement ne nomme pas de reçu d'admission");
  }
  const receipt = admissions.receipt(options.name, record.admission_sha256);
  if (receipt === undefined || receipt.step !== options.name) {
    return refuse("reçu d'admission absent ou refusé");
  }
  if (receipt.worktree.commit !== record.tree.commit || receipt.worktree.tree !== record.tree.tree) {
    return refuse("le reçu d'admission n'est pas celui de cet enregistrement");
  }
  const parents = repository.parents(hash);
  if (parents[0] !== record.tree.commit) {
    return refuse("l'enregistrement n'est pas celui de ce commit");
  }
  if (receipt.target.repository !== target.repository || receipt.target.destination !== target.destination) {
    return refuse("la cible n'est pas celle du reçu d'admission");
  }
  const { step, ci, identity } = target.requires;
  if (!outcomeHeld(record.outcome, step.outcome)) {
    return refuse("l'étape n'a pas l'issue exigée");
  }
  if (step.checks !== 'none' && !checksHeld(record.checks, step.checks)) {
    return refuse("un contrôle exigé manque ou n'a pas passé");
  }
  // Operator-selected names are conditions, not a second way to derive branches.
  const { publication } = receipt;
  const extracts = publication
    ? Object.entries(publication.digests).map(([name, digest]) => ({
        path: 'steps/' + record.step + '/' + name,
        digest,
      }))
    : [];
  if (publication) {
    const expected = publication.audience;
    if (
      expected.repository !== target.repository ||
      expected.base !== target.destination ||
      expected.target_sha256 !== options.targetSha256 ||
      expected.work !== branches.work ||
      expected.trial !== (ci === 'none' ? null : branches.trial) ||
      record.outcome !== 'passed' ||
      receipt.target.sha256 !== options.targetSha256 ||
      parents.length !== 1
    )
      return refuse(NOT_APPROVED);
    for (const { path, digest } of extracts) {
      const bytes = repository.committedFile(hash, path);
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== digest) return refuse(NOT_APPROVED);
    }
  }
  const problem = repositoryRefusal(repository, forge, target, publication?.audience);
  if (problem !== undefined) return refuse(problem);
  const admission = record.admission_sha256;
  const recheck = publication
    ? () => {
        const current = admissions.receipt(record.step, admission);
        return (
          current?.publication !== undefined &&
          current.target.sha256 === options.targetSha256 &&
          repositoryRefusal(repository, forge, target, publication.audience) === undefined
        );
      }
    : undefined;
  repository.fetch();
  const work = repository.remoteHead(branches.work);
  const plan = planPublication(hash, work, (ancestor) => repository.isAncestor(ancestor, hash));
  if (!plan.ok) return refuse(plan.reason);
  const checkCommands = stepCheckCommands(
    repository.committedFile(hash, `steps/${record.step}/step.json`),
    record.inputs['step.json'],
  );
  const stepFiles = repository
    .committedEntries(hash, `steps/${record.step}`)
    .map((entry) => entry.path)
    .sort();
  // The admitted parent was verified above. Never substitute the moving destination, a plan or the working tree.
  const delta = repository.changedPaths(record.tree.commit, hash);
  if (!extracts.every(({ path }) => delta.includes(path) && stepFiles.includes(path)))
    return refuse(NOT_APPROVED);
  const changedFiles = delta.filter((path) => !path.startsWith(`steps/${record.step}/`)).sort();
  const body = pullRequestBody(record, {
    repository: target.repository,
    hash,
    name: record.step,
    requires: target.requires,
    appendOnly: target.appendOnly,
    targetDigests: { admittedSha256: receipt.target.sha256, appliedSha256: options.targetSha256 },
    checkCommands,
    stepFiles,
    changedFiles,
  });
  // Refused here, before any push, rather than by the forge once the work branch is pushed.
  if (!bodyFits(body)) return refuse('le corps de la pull request dépasse la limite de la forge');
  // Without a declared CI nothing waits for a run: no trial branch is pushed, and the entry says none is declared.
  const awaited: Awaited | undefined =
    ci === 'none' ? undefined : { requirement: ci, trial: branches.trial, asked: { attempts: 0, polls: 0 } };
  // What an interrupted delivery of this step was about to do, read before any effect: resumed, superseded, or
  // refused when a branch it left is one this commit cannot take over.
  const left = resumption(
    log.interrupted(options.name),
    { hash, admission, target: options.targetSha256 },
    (branch) => repository.remoteHead(branch),
    (ancestor) => repository.isAncestor(ancestor, hash),
  );
  if (left.refused !== false) {
    return refuse(
      left.refused === 'branch'
        ? 'une livraison interrompue de ce nom a laissé une branche à un commit que celui-ci ne prolonge pas'
        : 'une livraison interrompue de ce commit visait une autre cible',
    );
  }
  const entry: DeliveryEntry = {
    outcome: 'delivered',
    hash,
    step: options.name,
    ...(left.resumed === 0 ? {} : { resumed: left.resumed }),
    ...(left.superseded === 0 ? {} : { superseded: left.superseded }),
    target: {
      repository: target.repository,
      destination: target.destination,
      admittedSha256: receipt.target.sha256,
      appliedSha256: options.targetSha256,
      requirementsChanged: receipt.target.sha256 !== options.targetSha256,
      identity,
    },
    checks: step.checks === 'none' ? 'none declared' : step.checks,
    ...(awaited === undefined ? { ci: 'none declared' } : { trial: awaited.trial, ci: awaited.asked }),
    gate: undefined,
    published: [],
  };
  return {
    ok: true,
    ...(recheck && { recheck }),
    entry,
    work: branches.work,
    remote: work,
    push: plan.push,
    title: pullRequestTitle(target.pullRequestTitle, record.step),
    body,
    ci: awaited,
    intend: (effect) =>
      log.intend({ step: options.name, hash, admission, target: options.targetSha256, effect }),
  };
}

/** Phase 2. */
function pushTrial(hash: string, trial: string, start: Started, repository: Repository): Stop | undefined {
  if (start.recheck && !start.recheck()) return { phase: "branche d'essai", reason: NOT_APPROVED };
  start.intend({ kind: 'push', branch: trial });
  if (repository.push(hash, trial) === 'refused') {
    return { phase: "branche d'essai", reason: "push de la branche d'essai refusé" };
  }
  return undefined;
}

/**
 * Phase 3: a green verdict of the gate for this commit, reused or played, and the destination commit it judged the commit
 * against, which is the base of the append-only files: the delivery compares nothing with the destination itself.
 */
async function playGate(
  entry: DeliveryEntry,
  appendOnly: readonly string[],
  gate: Gate,
  repository: Repository,
): Promise<Stop | undefined> {
  let verdict = gate.verdict();
  if (verdict?.hash === entry.hash) entry.gate = 'reused';
  else {
    entry.gate = 'ran';
    if ((await gate.run()) !== 0) return { phase: 'porte', reason: 'porte rouge' };
    verdict = gate.verdict();
    if (verdict?.hash !== entry.hash) {
      return { phase: 'porte', reason: 'le verdict de la porte ne nomme pas ce commit' };
    }
  }
  const base = verdict.destination;
  if (base === undefined)
    return { phase: 'porte', reason: 'le verdict de la porte ne nomme pas de destination' };
  entry.base = base;
  for (const path of appendOnly) {
    if (!appendedOnly(repository, base, entry.hash, path)) {
      return { phase: 'porte', reason: "un fichier en ajout seul a changé ailleurs qu'à sa fin" };
    }
  }
  return undefined;
}

/**
 * An entry of `appendOnly`, a file or a directory, between the base and the commit: every file the base records there
 * keeps its bytes as the first bytes of the same file at the commit, and the commit records nothing there that is not a
 * regular file (a link in place of the directory, or in it). A file new at the commit is appended.
 */
function appendedOnly(repository: Repository, base: string, hash: string, path: string): boolean {
  if (repository.committedEntries(hash, path).some((found) => !found.regular)) return false;
  return repository
    .committedEntries(base, path)
    .every((found) =>
      onlyAppended(repository.committedFile(base, found.path), repository.committedFile(hash, found.path)),
    );
}

/** Phase 4: the run of the workflow of the target for this commit, asked `pollSeconds` apart. */
async function awaitCi(
  hash: string,
  { requirement: ci, trial, asked }: Awaited,
  pollSeconds: number,
  forge: Forge,
  clock: Clock,
  recheck?: () => boolean,
): Promise<Stop | undefined> {
  const groups = Object.values(ci.dependencies ?? {});
  const jobNames = groups.some((group) => group.plannedProducers !== undefined)
    ? 'all'
    : [...ci.jobs, ...groups.flatMap((group) => group.producers)];
  let requestedAttempt: number | undefined;
  let unnumberedRerunPending = false;
  for (let poll = 1; poll <= ci.polls; poll++) {
    if (poll > 1) await clock.sleep(pollSeconds);
    asked.polls = poll;
    const run = forge.run(hash, ci.workflow, trial, jobNames);
    if (run !== undefined) {
      asked.run = run.id;
      if (asked.attempts === 0) asked.attempts = 1;
    }
    // The forge can still show the completed attempt immediately after accepting the rerun request.
    if (run !== undefined && !run.completed) unnumberedRerunPending = false;
    const state =
      unnumberedRerunPending || (run?.attempt ?? 0) <= (requestedAttempt ?? Number.NEGATIVE_INFINITY)
        ? undefined
        : ciState(run, ci.jobs, ci.dependencies);
    if (state === 'green') return undefined;
    if (state === 'failed') return { phase: 'CI', reason: 'CI rouge' };
    if (state === 'no-runner' && asked.attempts >= ci.attempts) {
      return { phase: 'CI', reason: 'aucun runner après le nombre de tentatives permis' };
    }
    if (state === 'no-runner' && poll < ci.polls) {
      // `no-runner` is decided of a run that exists (ciState).
      const rejected = run as CiRun;
      if (recheck && !recheck()) return { phase: 'CI', reason: NOT_APPROVED };
      forge.rerunFailed(rejected.id);
      requestedAttempt = rejected.attempt;
      unnumberedRerunPending = requestedAttempt === undefined;
      asked.attempts++;
    }
  }
  return { phase: 'CI', reason: 'CI sans réponse' };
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
  if (start.recheck && !start.recheck()) return { phase: 'publication', reason: NOT_APPROVED };
  repository.fetch();
  if (repository.remoteHead(start.work) !== start.remote) {
    return { phase: 'publication', reason: 'une branche distante a bougé' };
  }
  if (start.push) {
    if (start.recheck && !start.recheck()) return { phase: 'publication', reason: NOT_APPROVED };
    start.intend({ kind: 'push', branch: start.work });
    if (repository.push(entry.hash, start.work) === 'refused') {
      return { phase: 'publication', reason: 'push refusé' };
    }
    entry.published.push(start.work);
  }
  const body = createHash('sha256').update(start.body).digest('hex');
  if (start.recheck && !start.recheck()) return { phase: 'publication', reason: NOT_APPROVED };
  start.intend({ kind: 'pull request', head: start.work, base: target.destination, body });
  const opened = await openPullRequest(entry, start, target, config, ports);
  if (!opened.ok) return { phase: 'publication', reason: opened.reason };
  entry.pullRequest = { number: opened.number, url: opened.url, created: opened.created, body };
  return undefined;
}

/**
 * The pull request, opened or found. While the forge shows its head at another commit, it is asked again,
 * `pollSeconds` apart, at most `pullRequestPolls` times more: GitHub moves the head after the push, not with it.
 */
async function openPullRequest(
  entry: DeliveryEntry,
  start: Started,
  target: Target,
  config: Pace,
  ports: DeliverPorts,
): Promise<PullRequestResult> {
  const request = {
    head: start.work,
    base: target.destination,
    hash: entry.hash,
    title: start.title,
    body: start.body,
    ...(start.recheck && { beforeCreate: start.recheck }),
  };
  let opened = ports.forge.openPullRequest(request);
  for (let poll = 1; poll <= config.pullRequestPolls; poll++) {
    if (opened.ok || opened.reason !== "la tête de la branche de travail n'est pas le commit livré") break;
    await ports.clock.sleep(config.pollSeconds);
    if (start.recheck && !start.recheck()) return { ok: false, reason: NOT_APPROVED };
    opened = ports.forge.openPullRequest(request);
  }
  // A pull request found open is taken up, by a resumed delivery among others, only when the forge says it is the
  // account that opened it; when the forge does not say whom it answers for, nothing shows it is.
  if (opened.ok && !opened.created && opened.author !== ports.forge.identity()) {
    return { ok: false, reason: 'une pull request de cette tête est ouverte par un autre compte' };
  }
  return opened;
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
    const trial = pushTrial(entry.hash, ci.trial, start, repository);
    if (trial !== undefined) return trial;
  }
  if (gate === 'none') entry.gate = 'none declared';
  else {
    progress.phase('porte');
    const red = await playGate(entry, target.appendOnly, ports.gate(gate), repository);
    if (red !== undefined) return red;
  }
  if (ci !== undefined) {
    progress.phase('CI');
    const red = await awaitCi(entry.hash, ci, config.pollSeconds, ports.forge, ports.clock, start.recheck);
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
    // The branch deleted is the one this run recorded the push of, in phase 2: its ownership is in the log.
    if (start.recheck && !start.recheck()) return { phase: 'publication', reason: NOT_APPROVED };
    start.intend({ kind: 'delete', branch: ci.trial });
    repository.deleteRemoteBranch(ci.trial);
  }
  return undefined;
}

/**
 * `target` is what the delivery is told of the repository it delivers to; `config`, how the command works on this host:
 * the two cadences of its questions to the forge.
 */
export async function deliver(
  options: DeliverOptions,
  target: Target,
  config: Pace,
  ports: DeliverPorts,
): Promise<Delivery> {
  ports.progress.phase('préalables');
  const start = prerequisites(options, target, ports);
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
