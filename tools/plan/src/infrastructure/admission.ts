// L'adaptateur d'émission du reçu d'admission : le seul fichier de production qui importe l'émetteur de
// `@architect-os/sandbox` (règle `step-admission-issuer-only-from-the-issuing-host`).
import { realpathSync } from 'node:fs';
import { basename, isAbsolute, normalize } from 'node:path';
import {
  issueNextStepAdmission,
  issueSpecimenAdmission,
  issueStepAdmission,
  preflightStepPolicy,
  productionAdmissionHost,
  proveStepSpecimens,
  type AdmissionRequest,
  type IssuedAdmission,
  type NextAdmissionRequest,
  type ProofRequest,
} from '@architect-os/sandbox/step-admission-issuer';
import { insideCheckout } from './publish.js';

export type Issue = (request: AdmissionRequest) => IssuedAdmission;
/** L'émetteur du reçu d'une passe suivante écrite par `npm run step:next`. */
export type IssueNext = (request: NextAdmissionRequest) => IssuedAdmission;
/** L'émetteur du reçu étroit d'un spécimen de construction, par son identifiant. */
export type IssueSpecimen = (specimen: string) => IssuedAdmission;
/**
 * La preuve de spécimens que l'émetteur dérive pour une étape, celle que le reçu portera : aucun reçu n'est émis, aucun
 * répertoire d'autorité n'est lu ni créé (`npm run admit -- proof`, journal §151).
 */
export type Prove = (request: ProofRequest) => ReturnType<typeof proveStepSpecimens>;

/** Ce que `npm run admit` demande à l'émetteur : le reçu d'une étape, d'une passe suivante, d'un spécimen, la preuve. */
export interface AdmissionIssuers {
  readonly step: Issue;
  readonly next: IssueNext;
  readonly specimen: IssueSpecimen;
  readonly proof: Prove;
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
 * est absent) : le reçu d'une étape, celui d'un spécimen de construction, et la preuve de spécimens d'une étape, lue du
 * même lanceur que le reçu. Chacun lit l'hôte à son appel.
 */
export function launcherIssuers(root?: string): AdmissionIssuers {
  return {
    step: (request) => issueStepAdmission(request, productionAdmissionHost(root)),
    next: (request) => issueNextStepAdmission(request, productionAdmissionHost(root)),
    specimen: (specimen) => issueSpecimenAdmission(specimen, productionAdmissionHost(root)),
    proof: (request) => proveStepSpecimens(request, productionAdmissionHost(root)),
  };
}

/** Les émetteurs de production sur le lanceur de ce checkout, tels que la composition les reçoit. */
export const productionIssuers: AdmissionIssuers = launcherIssuers();

// Le même contrôle de preuves, sans création ni émission de reçu.
export { preflightStepPolicy };
