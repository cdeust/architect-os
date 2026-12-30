// What a commit proves before anything of it is published: the record of its step, the sealed admission receipt that
// record names, the commit its first pass started from and its report. Shared by the delivery to the repository of the
// target (deliver.ts) and the one from a fork (deliver-from-fork.ts).
import { REPORT_DOCUMENT } from '@architect-os/contracts';
import { resumption, type Resumption } from '../domain/intents.js';
import type {
  Admissions,
  AdmissionReceiptView,
  DeliveryIntent,
  DeliveryTargetEntry,
  Reason,
  Repository,
  StepOrigin,
} from '../domain/ports.js';
import { committedReport, type ParseRecord, type StepRecordView } from '../domain/pull-request.js';
import { checksHeld, outcomeHeld } from '../domain/requirements.js';
import type { Target } from '../domain/target.js';

/** The part of `Repository` a proof reads: the commit in the worktree, never the remote. */
type Checkout = Pick<Repository, 'holdsNestedRepository' | 'isClean' | 'head' | 'parents' | 'committedFile'>;

export interface ProofPorts {
  readonly repository: Checkout;
  /** The host authority that holds sealed Step admission receipts. */
  readonly admissions: Admissions;
  /** The schema of the Step record, over the text the commit holds. */
  readonly parseRecord: ParseRecord;
  /** Where the first pass of the step started. */
  readonly origin: StepOrigin;
}

type Refused = { readonly reason: Reason };

export interface ProvenPass {
  readonly record: StepRecordView;
  readonly receipt: AdmissionReceiptView;
  /** The SHA-256 of the sealed admission receipt the record names. */
  readonly admission: string;
  /** The commit the first pass of the step started from: a restarted pass delivers the ones refused before it. */
  readonly start: string;
}

/** The commit in the worktree, when the worktree holds exactly it. */
export function commitToDeliver(repository: Checkout): { readonly hash: string } | Refused {
  if (repository.holdsNestedRepository()) return { reason: "dépôt imbriqué dans l'arbre" };
  if (!repository.isClean()) return { reason: 'arbre non propre' };
  const hash = repository.head();
  return /^[0-9a-f]{40}$/.test(hash) ? { hash } : { reason: 'empreinte de commit invalide' };
}

/** The record of the step, as the commit holds it, or the reason it is refused. */
function recordOf(
  hash: string,
  name: string,
  { repository, parseRecord }: ProofPorts,
): StepRecordView | Refused {
  const bytes = repository.committedFile(hash, `steps/${name}/record.json`);
  if (bytes === undefined) return { reason: "enregistrement d'étape absent" };
  const record = parseRecord(bytes);
  // A record of another step, copied in this folder, is not the record of this one.
  if (record === undefined || record.step !== name) return { reason: "enregistrement d'étape refusé" };
  return record;
}

/** The proof of the step `name` in the commit `hash`, for this target, or the first reason it does not hold. */
export function provenPass(
  hash: string,
  name: string,
  target: Target,
  ports: ProofPorts,
): ProvenPass | Refused {
  const record = recordOf(hash, name, ports);
  if ('reason' in record) return record;
  const admission = record.admission_sha256;
  if (admission === undefined) return { reason: "l'enregistrement ne nomme pas de reçu d'admission" };
  const receipt = ports.admissions.receipt(name, admission);
  if (receipt === undefined || receipt.step !== name) return { reason: "reçu d'admission absent ou refusé" };
  if (receipt.worktree.commit !== record.tree.commit || receipt.worktree.tree !== record.tree.tree) {
    return { reason: "le reçu d'admission n'est pas celui de cet enregistrement" };
  }
  if (ports.repository.parents(hash)[0] !== record.tree.commit) {
    return { reason: "l'enregistrement n'est pas celui de ce commit" };
  }
  if (receipt.target.repository !== target.repository || receipt.target.destination !== target.destination) {
    return { reason: "la cible n'est pas celle du reçu d'admission" };
  }
  const { step } = target.requires;
  if (!outcomeHeld(record.outcome, step.outcome)) return { reason: "l'étape n'a pas l'issue exigée" };
  if (step.checks !== 'none' && !checksHeld(record.checks, step.checks)) {
    return { reason: "un contrôle exigé manque ou n'a pas passé" };
  }
  const start = ports.origin(hash, name);
  if (start === undefined) return { reason: 'le début des passes de cette étape est introuvable' };
  return { record, receipt, admission, start };
}

/** The report of the step as the commit holds it, at the SHA-256 the record binds (journal, §287). */
export function reportOf(
  hash: string,
  { record }: ProvenPass,
  repository: Checkout,
): ReturnType<typeof committedReport> {
  return committedReport(
    repository.committedFile(hash, `steps/${record.step}/${REPORT_DOCUMENT}`),
    record.report_sha256,
  );
}

/**
 * What an interrupted delivery of this step was about to do, read before any effect: resumed, superseded, or refused
 * when a branch it left is one this commit cannot take over. An entry says neither count when it is zero.
 */
export function leftOpen(
  open: readonly DeliveryIntent[],
  ...rest: Parameters<typeof resumption> extends [unknown, ...infer Rest] ? Rest : never
): { readonly counts: { resumed?: number; superseded?: number } } | Refused {
  const left: Resumption = resumption(open, ...rest);
  if (left.refused !== false) {
    return {
      reason:
        left.refused === 'branch'
          ? 'une livraison interrompue de ce nom a laissé une branche à un commit que celui-ci ne prolonge pas'
          : 'une livraison interrompue de ce commit visait une autre cible',
    };
  }
  const { resumed, superseded } = left;
  return {
    counts: { ...(resumed === 0 ? {} : { resumed }), ...(superseded === 0 ? {} : { superseded }) },
  };
}

/** What the entry of the delivery records of its target, and of the description it was admitted under. */
export function targetEntry(
  target: Target,
  { receipt }: ProvenPass,
  appliedSha256: string,
): DeliveryTargetEntry {
  return {
    repository: target.repository,
    destination: target.destination,
    admittedSha256: receipt.target.sha256,
    appliedSha256,
    requirementsChanged: receipt.target.sha256 !== appliedSha256,
    identity: target.requires.identity,
  };
}
