// L'adaptateur d'émission du reçu d'admission : le seul fichier de production qui importe l'émetteur de
// `@architect-os/sandbox` (règle `step-admission-issuer-only-from-the-issuing-host`).
import { realpathSync } from 'node:fs';
import { basename, isAbsolute, normalize } from 'node:path';
import {
  issueSpecimenAdmission,
  issueStepAdmission,
  productionAdmissionHost,
  type AdmissionRequest,
  type IssuedAdmission,
} from '@architect-os/sandbox/step-admission-issuer';
import { insideCheckout } from './publish.js';

export type Issue = (request: AdmissionRequest) => IssuedAdmission;
/** L'émetteur du reçu étroit d'un spécimen de construction, par son identifiant. */
export type IssueSpecimen = (specimen: string) => IssuedAdmission;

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
 * est absent) : le reçu d'une étape, et celui d'un spécimen de construction. Chacun lit l'hôte à son appel.
 */
export function launcherIssuers(root?: string): { readonly step: Issue; readonly specimen: IssueSpecimen } {
  return {
    step: (request) => issueStepAdmission(request, productionAdmissionHost(root)),
    specimen: (specimen) => issueSpecimenAdmission(specimen, productionAdmissionHost(root)),
  };
}

const production = launcherIssuers();

/** L'émetteur de production, tel que la composition le reçoit. */
export const issueAdmission: Issue = production.step;

/** L'émetteur de production du reçu d'un spécimen de construction (`npm run admit -- specimen <spécimen>`). */
export const issueSpecimen: IssueSpecimen = production.specimen;
