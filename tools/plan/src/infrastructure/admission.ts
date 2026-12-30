import type { IssuedSpecimenRoute } from '@architect-os/sandbox/step-admission';
// L'adaptateur d'émission du reçu d'admission : le seul fichier de production qui importe l'émetteur de
// `@architect-os/sandbox` (règle `step-admission-issuer-only-from-the-issuing-host`). `plan approve` y enregistre
// l'approbation tapée au terminal et `plan materialize` l'y lit ; pour `admit` et `admit -- proof`, l'émetteur la lit
// lui-même, hors du worktree que l'acte juge (journal, §172).
import { realpathSync } from 'node:fs';
import { basename, isAbsolute, normalize } from 'node:path';
import {
  AdmissionRefusal,
  issueNextStepAdmission,
  issueSpecimenAdmission,
  issueStepAdmission,
  preflightStepPolicy,
  productionAdmissionHost,
  qualifiedResponsesHost,
  proveStepSpecimens,
  readPlanApproval,
  writePlanApproval,
  type AdmissionRequest,
  type IssuedAdmission,
  type NextAdmissionRequest,
  type ProofRequest,
} from '@architect-os/sandbox/step-admission-issuer';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import { insideCheckout } from './publish.js';

/**
 * Ce qu'un écrivain refusé du répertoire d'autorité a créé et laissé (`AdmissionRefusal.left`), du plus profond au moins
 * profond, que `plan` et `admit` nomment après le code du refus ; rien pour toute autre erreur.
 */
export const leftBehind = (error: unknown): readonly string[] =>
  error instanceof AdmissionRefusal ? error.left : [];

export type Issue = (request: AdmissionRequest) => IssuedAdmission;
/** L'émetteur du reçu d'une passe suivante écrite par `npm run step:next`. */
export type IssueNext = (request: NextAdmissionRequest) => IssuedAdmission;
/** L'émetteur du reçu étroit d'un spécimen de construction, par son identifiant. */
export type IssueSpecimen = (specimen: string, native?: IssuedSpecimenRoute) => IssuedAdmission;
/**
 * La preuve de spécimens que l'émetteur dérive pour une étape, celle que le reçu portera : aucun reçu n'est émis ;
 * l'approbation est lue par l'émetteur dans le répertoire d'autorité, où rien n'est créé (`npm run admit -- proof`,
 * journal §151 et §172).
 */
export type Prove = (request: ProofRequest) => ReturnType<typeof proveStepSpecimens>;
/**
 * L'approbation d'un Plan, par l'empreinte re-dérivée de ses trois sources, lue dans le répertoire d'autorité pour
 * `plan materialize`, qui ne juge aucun worktree. `admit` et `admit -- proof` ne la demandent pas : l'émetteur la lit.
 */
export type ReadApproval = (approval_sha256: string) => PlanApprovalDecision;
/** Enregistre dans le répertoire d'autorité l'approbation tapée au terminal, jamais par-dessus une autre. */
export type WriteApproval = (decision: PlanApprovalDecision) => { readonly path: string };

/**
 * Ce que `npm run plan` et `npm run admit` demandent à l'émetteur : le reçu d'une étape, d'une passe suivante, d'un
 * spécimen, la preuve, et, pour `npm run plan` seul, l'écriture et la lecture de l'approbation d'un Plan.
 */
export interface AdmissionIssuers {
  readonly step: Issue;
  readonly next: IssueNext;
  readonly specimen: IssueSpecimen;
  readonly proof: Prove;
  readonly approval: ReadApproval;
  readonly approve: WriteApproval;
}

/**
 * Le dossier de l'étape est hors de tout checkout, comme Plan le matérialise : une session qui écrit un worktree ne
 * peut pas le changer entre l'émission et Step. Lève `ADMIT_FOLDER_INVALID` sinon.
 */
export function admissionFolder(folder: string, step: string): string {
  try {
    if (isAbsolute(folder) && normalize(folder) === folder && basename(folder) === step) {
      // Le chemin réel, liens suivis : un lien vers un worktree ne sort pas le dossier du checkout.
      if (!insideCheckout(realpathSync(folder))) return folder;
    }
  } catch {
    // Absent ou illisible : ce n'est pas un dossier matérialisé.
  }
  throw new Error('ADMIT_FOLDER_INVALID');
}

/**
 * Les émetteurs de production sur le lanceur de `root`, chemin de son `packages/sandbox` (celui de ce checkout quand il
 * est absent) : le reçu d'une étape, celui d'un spécimen de construction, la preuve de spécimens d'une étape, lue du
 * même lanceur que le reçu, et l'approbation d'un Plan dans le répertoire d'autorité. Chacun lit l'hôte à son appel.
 */
export function launcherIssuers(root?: string): AdmissionIssuers {
  return issuers(() => productionAdmissionHost(root));
}

function issuers(host: () => ReturnType<typeof productionAdmissionHost>): AdmissionIssuers {
  return {
    step: (request) => issueStepAdmission(request, host()),
    next: (request) => issueNextStepAdmission(request, host()),
    specimen: (specimen, native) => issueSpecimenAdmission(specimen, host(), native),
    proof: (request) => proveStepSpecimens(request, host()),
    approval: (approval_sha256) => readPlanApproval(approval_sha256, host()),
    approve: (decision) => writePlanApproval(decision, host()),
  };
}

/** Les émetteurs de production sur le lanceur de ce checkout, tels que la composition les reçoit. */
export const productionIssuers: AdmissionIssuers = launcherIssuers();

// Selected only by the trusted hosted launcher. No operator setting, worktree or model
// response can switch the backend of the default issuers or turn a local replay into an API proof.
export function responsesLauncher(root?: string, transport: typeof fetch = fetch) {
  const host = () => ({ ...productionAdmissionHost(root), nativeBackend: () => 'responses' as const });
  return {
    issuers: issuers(host),
    preflight: async (step: Parameters<typeof preflightStepPolicy>[0]) => {
      const qualified = await qualifiedResponsesHost(step, host(), transport);
      return issuers(() => qualified);
    },
  };
}
export const { issuers: responsesIssuers, preflight: preflightResponsesPolicy } = responsesLauncher();

// Le même contrôle de preuves, sans création ni émission de reçu.
export { preflightStepPolicy };
