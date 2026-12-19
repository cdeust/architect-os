// Les portes qu'exige l'admission d'une étape (journal §333), et le lieu de l'autorité où l'émetteur des reçus les lit
// et les écrit : ce que l'hôte de l'émission en dit. L'émetteur d'admission (`step-admission-issuer.ts`) et celui des
// reçus des portes (`stage-issuer.ts`) le partagent ; ce module n'émet rien.
import type { AuthorityPlace } from './authority-floor.js';
import { launcherCheckout } from './planning-target.js';
import { StageRefusal } from './stage-commit.js';
import { requireStageDocuments, type StagedPass } from './stage-documents.js';
import { stageReceiptsAt } from './stage-receipts.js';
import { gitStageRepository } from './stage-repository.js';

/** Ce que l'hôte de l'émission dit de l'autorité, du checkout de son lanceur et de son identité. */
export interface PlaceHost {
  readonly authority: AuthorityPlace['authority'];
  readonly launcherRoot: string;
  readonly uid: AuthorityPlace['uid'];
}

/** Le lieu de l'autorité de `host`, jugé pour `worktree` quand l'acte en juge un. */
export function authorityPlace(host: PlaceHost, worktree: string | undefined): AuthorityPlace {
  return {
    authority: host.authority,
    launcherCheckout: () => launcherCheckout(host.launcherRoot),
    worktree,
    uid: host.uid,
  };
}

/**
 * Le refus de l'admission des portes de `subject` sur la branche du worktree `root` : l'intent, la spécification puis
 * le Plan, chacun commité avec le reçu que l'émetteur a enregistré dans l'autorité de `host`, inchangé depuis, et le
 * `spec.md` et le `plan.md` du dossier ceux de leurs portes. Le code de la porte sous le préfixe de l'admission
 * (`ADMIT_STAGE_CHAIN_MISSING: spec`, `ADMIT_STAGE_RECEIPT_MISSING: plan`) ; un échec de Git, `ADMIT_STAGES_UNREADABLE` ;
 * `undefined` quand elles tiennent.
 */
export function admittedStagesRefusal(
  host: PlaceHost,
  root: string,
  subject: Pick<StagedPass, 'name' | 'commit' | 'inputs'>,
): string | undefined {
  try {
    const branch = {
      repository: gitStageRepository(() => root),
      receipts: stageReceiptsAt(authorityPlace(host, root)),
    };
    requireStageDocuments(branch, subject.commit, subject.name, subject.inputs);
    return undefined;
  } catch (error) {
    return error instanceof StageRefusal ? `ADMIT_${error.message}` : 'ADMIT_STAGES_UNREADABLE';
  }
}
