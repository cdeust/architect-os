// The delivery command (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande de livraison »): six phases
// over the ports, the first that fails ends the run. Everything is bound to the one hash read in phase 1; no phase
// reads HEAD again. The destination is never pushed: the run ends with a pull request to it, on the work branch, which
// it opens or finds (docs/design/exigences-spec.md, §4). A port that throws is not a reason of the list: the error
// leaves `deliver` as it is.
import { createHash } from 'node:crypto';
import type { Decide } from '@architect-os/contracts/decision-table';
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
import { REPORT_DOCUMENT } from '@architect-os/contracts';
import {
  committedReport,
  pullRequestBody,
  pullRequestTitle,
  type ParseRecord,
  type StepRecordView,
} from '../domain/pull-request.js';
import { trialBranch } from '../domain/trial.js';

/** The time between two questions the delivery asks the forge (`tools/deliver/deliver.json`). */
export type Pace = Pick<DeliverConfig, 'pollSeconds'>;

export interface DeliverOptions {
  readonly name: string;
  readonly until: 'end' | 'ci';
  /** A local delivery can hold its PR for the owner's decision; it grants no hosted authority. */
  readonly draft?: true;
  /** Verified by the protected Build job. The workstation command has no such option. */
  readonly hosted?: {
    readonly run: number;
    readonly attempt: number;
    /** The Step the branches and the title name; `name` is its accepted pass. */
    readonly step: string;
    /** The commit the first pass started from. */
    readonly start: string;
  };
  /** SHA-256 of the target description bytes applied by this delivery. */
  readonly targetSha256: string;
}

/** What stands for the gate where the run of the trial branch is the one judge of the code (journal 499). */
interface TrialGate {
  /** The commit of the destination the hosted Build started from. */
  readonly destination: string;
}

export interface DeliverPorts {
  /** The trusted launcher's publication decision, shared by local and hosted delivery. */
  readonly decide: Decide;
  readonly repository: Repository;
  readonly forge: Forge;
  /** The gate of a target that declares one: built from its requirement, and only then. A hosted delivery plays none. */
  readonly gate: ((requirement: GateRequirement) => Gate) | TrialGate;
  readonly clock: Clock;
  readonly log: DeliveryLog;
  readonly progress: Progress;
  /** The host authority that holds sealed Step admission receipts. */
  readonly admissions: Admissions;
  /** Only the workstation can retrieve the private proof written by Step before advancing its branch. */
  readonly readBuildProof?: (
    step: string,
    run: string,
  ) => { readonly commit: string; readonly record_sha256: string } | undefined;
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

/** The record of the step, as the commit holds it, or the reason it is refused. */
function recordOf(
  hash: string,
  name: string,
  repository: Repository,
  parseRecord: ParseRecord,
): { record: StepRecordView; bytes: Uint8Array } | Reason {
  const bytes = repository.committedFile(hash, `steps/${name}/record.json`);
  if (bytes === undefined) return "enregistrement d'étape absent";
  const record = parseRecord(bytes);
  // A record of another step, copied in this folder, is not the record of this one.
  if (record === undefined || record.step !== name) return "enregistrement d'étape refusé";
  return { record, bytes };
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

/** Phase 1. */
async function prerequisites(
  options: DeliverOptions,
  target: Target,
  pollSeconds: number,
  ports: DeliverPorts,
): Promise<Start> {
  const { repository, forge, admissions, parseRecord, log } = ports;
  if (repository.holdsNestedRepository()) return refuse("dépôt imbriqué dans l'arbre");
  if (!repository.isClean()) return refuse('arbre non propre');
  const hash = repository.head();
  if (!/^[0-9a-f]{40}$/.test(hash)) return refuse('empreinte de commit invalide');
  // The same proved decision controls the branch lease and the requested PR state.
  const mode = ports.decide('draft_publication', {
    hosted: options.hosted !== undefined,
    draftRequested: options.draft === true,
  });
  if (mode !== 'draft' && mode !== 'ready_allowed') throw new Error('DELIVERY_MODE_UNPROVEN');
  const draft = mode === 'draft' ? true : undefined;
  const branches = branchesOf(options, target, hash, draft);
  if ('reason' in branches) return refuse(branches.reason);
  const found = recordOf(hash, options.name, repository, parseRecord);
  if (typeof found === 'string') return refuse(found);
  const { record, bytes } = found;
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
  if (!options.hosted && receipt.openAI) {
    if (!draft || !options.draft || options.until !== 'end') return refuse('DELIVER_DRAFT_REQUIRED');
    if (receipt.openAI !== 'workstation') return refuse('DELIVER_BUILD_PROOF_REQUIRED');
    if (receipt.target.sha256 !== options.targetSha256)
      return refuse("la cible n'est pas celle du reçu d'admission");
    if (parents.length !== 1) return refuse("l'enregistrement n'est pas celui de ce commit");
    if (record.outcome !== 'passed') return refuse("l'étape n'a pas l'issue exigée");
    const proof = record.kept && ports.readBuildProof?.(record.step, record.kept.run);
    if (
      !proof ||
      proof.commit !== hash ||
      proof.record_sha256 !== createHash('sha256').update(bytes).digest('hex')
    )
      return refuse('DELIVER_BUILD_PROOF_REQUIRED');
    if (repository.head() !== hash || !repository.isClean()) return refuse('DELIVER_BUILD_CHANGED');
  }
  const problem = repositoryRefusal(repository, forge, target);
  if (problem !== undefined) return refuse(problem);
  const admission = record.admission_sha256;
  await fetchAnswered(ports, pollSeconds);
  const work = repository.remoteHead(branches.work);
  const plan = planPublication(hash, work, (ancestor) => repository.isAncestor(ancestor, hash));
  if (!plan.ok) return refuse(plan.reason);
  // The body of the pull request is the report of the step, at the SHA-256 the record binds (journal, §287).
  const report = committedReport(
    repository.committedFile(hash, `steps/${options.name}/${REPORT_DOCUMENT}`),
    record.report_sha256,
  );
  if ('reason' in report) return refuse(report.reason);
  const stepFiles = repository
    .committedEntries(hash, `steps/${record.step}`)
    .map((entry) => entry.path)
    .sort();
  // The admitted parent was verified above. Never substitute the moving destination, a plan or the working tree.
  // A hosted Build that refused passes delivers them too: their paths are read from the commit the first started from.
  const delta = repository.changedPaths(options.hosted?.start ?? record.tree.commit, hash);
  const changedFiles = delta.filter((path) => !path.startsWith(`steps/${record.step}/`)).sort();
  const body = pullRequestBody(report.report, record, {
    repository: target.repository,
    hash,
    name: record.step,
    requires: target.requires,
    appendOnly: target.appendOnly,
    targetDigests: { admittedSha256: receipt.target.sha256, appliedSha256: options.targetSha256 },
    stepFiles,
    changedFiles,
    hosted: options.hosted,
    draft: options.draft,
  });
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
    entry,
    work: branches.work,
    remote: work,
    push: plan.push,
    draft,
    title: pullRequestTitle(target.pullRequestTitle, options.hosted?.step ?? record.step),
    body,
    ci: awaited,
    intend: (effect) =>
      log.intend({ step: options.name, hash, admission, target: options.targetSha256, effect }),
  };
}

/** The branches of the remote, read again: a remote that says nothing is asked again, `pollSeconds` apart. */
async function fetchAnswered(
  { repository, clock, progress }: Pick<DeliverPorts, 'repository' | 'clock' | 'progress'>,
  pollSeconds: number,
  read: 'fetch' | 'refresh' = 'fetch',
): Promise<void> {
  while (repository[read]() === 'unanswered') {
    progress.waiting("le dépôt distant n'a pas répondu");
    await clock.sleep(pollSeconds);
  }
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

/** A green verdict of the gate for this commit, reused or played, and the destination commit it judged the commit against. */
async function judgedAgainst(entry: DeliveryEntry, gate: Gate): Promise<Stop | string> {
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
  return (
    verdict.destination ?? {
      phase: 'porte',
      reason: 'le verdict de la porte ne nomme pas de destination',
    }
  );
}

/**
 * Phase 3: the gate of this host, unless the trial is the judge; then the append-only files, from the destination commit
 * the change was judged against, or started from: the delivery compares nothing with the destination itself.
 */
async function playGate(
  entry: DeliveryEntry,
  appendOnly: readonly string[],
  gate: Gate | TrialGate,
  repository: Repository,
): Promise<Stop | undefined> {
  let base: Stop | string;
  if ('destination' in gate) {
    entry.gate = 'trial';
    base = gate.destination;
  } else base = await judgedAgainst(entry, gate);
  if (typeof base !== 'string') return base;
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

/**
 * Phase 4: the run of the workflow of the target for this commit, asked `pollSeconds` apart until it decides. Nothing
 * counts the questions. A fact ends the wait when the verdict can no longer come: the trial branch is not at the commit
 * any more, jobs were stopped for another reason than a missing machine, or the forge refuses to start them again.
 */
async function awaitCi(
  hash: string,
  { requirement: ci, trial, asked }: Awaited,
  pollSeconds: number,
  { forge, clock, repository, progress }: DeliverPorts,
): Promise<Stop | undefined> {
  const groups = Object.values(ci.dependencies ?? {});
  const jobNames = groups.some((group) => group.plannedProducers !== undefined)
    ? 'all'
    : [...ci.jobs, ...groups.flatMap((group) => group.producers)];
  let requestedAttempt: number | undefined;
  let unnumberedRerunPending = false;
  let refused: CiRun | undefined;
  for (;;) {
    if (asked.polls > 0) await clock.sleep(pollSeconds);
    asked.polls++;
    const run = forge.run(hash, ci.workflow, trial, jobNames);
    if (run === 'unanswered') {
      progress.waiting("la forge n'a pas répondu");
      continue;
    }
    if (run === undefined) {
      const tip = forge.tipOf(trial);
      if (tip === 'unanswered') {
        progress.waiting("la forge n'a pas répondu");
        continue;
      }
      if (tip !== hash) {
        await fetchAnswered({ repository, clock, progress }, pollSeconds, 'refresh');
        if (repository.remoteHead(trial) !== hash)
          return { phase: 'CI', reason: 'une branche distante a bougé' };
      }
      progress.waiting('aucun run pour le moment');
      continue;
    }
    asked.run = run.id;
    if (asked.attempts === 0) asked.attempts = 1;
    // The forge can still show the completed attempt immediately after accepting the rerun request.
    if (!run.completed) unnumberedRerunPending = false;
    if (unnumberedRerunPending || (run.attempt ?? 0) <= (requestedAttempt ?? Number.NEGATIVE_INFINITY))
      continue;
    const state = ciState(run, ci.jobs, ci.dependencies);
    if (state === 'green') return undefined;
    if (state === 'failed') return { phase: 'CI', reason: 'CI rouge' };
    if (state === 'stopped') return { phase: 'CI', reason: 'CI arrêtée sans verdict' };
    if (state === 'waiting') {
      progress.waiting(
        run.completed ? "le run est fini, un de ses jobs n'a pas encore de résultat" : 'la CI est en cours',
      );
      continue;
    }
    // The forge also refuses a run that somebody has just started again. The attempt read after the refusal tells: the
    // same one, still ended, is a refusal that no other question changes.
    if (refused !== undefined && refused.attempt === run.attempt)
      return { phase: 'CI', reason: 'la forge refuse de relancer la CI' };
    progress.waiting("GitHub n'a pas trouvé de machine, le job doit repartir");
    const answer = forge.rerunFailed(run.id);
    refused = answer === 'refused' ? run : undefined;
    if (answer === 'started') {
      requestedAttempt = run.attempt;
      unnumberedRerunPending = requestedAttempt === undefined;
      asked.attempts++;
    }
  }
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
  const opened = await openPullRequest(entry, start, target, config, ports);
  if (!opened.ok) return { phase: 'publication', reason: opened.reason };
  entry.pullRequest = { number: opened.number, url: opened.url, created: opened.created, body };
  return undefined;
}

/**
 * The pull request, opened or found. While the forge shows its head at another commit, it is asked again, `pollSeconds`
 * apart, as long as git finds the branch at the delivered one: GitHub moves the head after the push, not with it. The work
 * branch is published by then: a destination that moves in the meantime no longer stops the delivery.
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
    ...(start.draft ? { draft: start.draft } : {}),
  };
  let opened = ports.forge.openPullRequest(request);
  while (!opened.ok && opened.reason === "la tête de la branche de travail n'est pas le commit livré") {
    await fetchAnswered(ports, config.pollSeconds, 'refresh');
    if (ports.repository.remoteHead(start.work) !== entry.hash) return opened;
    await ports.clock.sleep(config.pollSeconds);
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
