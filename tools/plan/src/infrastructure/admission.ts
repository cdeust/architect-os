// L'adaptateur d'émission du reçu d'admission : le seul fichier de production qui importe l'émetteur de
// `@architect-os/sandbox` (règle `step-admission-issuer-only-from-the-issuing-host`).
import { realpathSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, normalize } from 'node:path';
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
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { OutputRefusal, requirePrivateOutputs } from './private-output.js';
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

/** Specimen exports are only written under admitted host state, which all session profiles deny in writing. */
export function specimenOutput(
  runtimeRoot: string | undefined,
  path: string,
): (proof: ReturnType<Prove>) => void {
  const authorize = () => {
    try {
      if (!runtimeRoot) throw new OutputRefusal('SPECIMENS_OUTPUT_RUNTIME_REQUIRED');
      const state = privateStateDirectory(runtimeRoot, []);
      requirePrivateOutputs('SPECIMENS_OUTPUT', [path], join(state, 'plan-evidence'));
    } catch (error) {
      if (error instanceof OutputRefusal) throw error;
      throw new OutputRefusal('SPECIMENS_OUTPUT_DIRECTORY_UNSAFE');
    }
  };
  authorize();
  return (proof) => {
    authorize();
    try {
      writeFileSync(path, `${JSON.stringify(proof)}\n`, { mode: 0o600, flag: 'wx' });
    } catch (error) {
      throw new OutputRefusal(
        (error as NodeJS.ErrnoException).code === 'EEXIST'
          ? 'SPECIMENS_OUTPUT_EXISTS'
          : 'SPECIMENS_OUTPUT_WRITE_REFUSED',
      );
    }
  };
}
