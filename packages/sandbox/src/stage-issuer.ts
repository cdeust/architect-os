// L'émetteur des reçus des portes (journal §333) : quand l'opérateur accepte au terminal l'intent ou la spécification
// (`npm run plan:spec`) ou approuve le Plan (`npm run plan -- approve`), l'hôte commite le document sur la branche de
// travail, et ce module enregistre, entre l'écriture du commit et l'avance de la branche (`commitStage`), le reçu de la
// porte dans le répertoire d'autorité de l'hôte, par l'écrivain même de l'approbation du Plan (`writeNew`, au
// plancher `privateAuthority`). Seuls les adaptateurs de ces deux commandes l'importent (règle
// `stage-issuer-only-from-the-gates` de `.dependency-cruiser.cjs`), et lui seul, avec l'adaptateur d'émission de Plan,
// importe l'émetteur (règle `step-admission-issuer-only-from-the-issuing-host`).
import { isDeepStrictEqual } from 'node:util';
import { StageRefusal, type StageAuthority, type StageGate } from './stage-commit.js';
import { stageReceiptPath, stageReceiptsAt } from './stage-receipts.js';
import { gitStageRepository, stageWorktree } from './stage-repository.js';
import { authorityPlace } from './admitted-stages.js';
import {
  privateAuthority,
  productionAdmissionHost,
  writeNew,
  type AdmissionHost,
} from './step-admission-issuer.js';

/**
 * Les reçus de l'autorité de `host`, jugée pour `worktree`, et leur écrivain : un reçu nouveau, 0600, jamais par-dessus
 * un autre ; le même reçu déjà là (une reprise du même commit) est le sien. Tout autre échec :
 * `STAGE_RECEIPT_UNWRITTEN`, et la branche n'avance pas.
 */
export function hostStageAuthority(
  worktree: string,
  host: AdmissionHost = productionAdmissionHost(),
): StageAuthority {
  const receipts = stageReceiptsAt(authorityPlace(host, worktree));
  return {
    read: (commit) => receipts.read(commit),
    record(receipt) {
      try {
        writeNew(
          stageReceiptPath(privateAuthority(host, worktree), receipt.commit),
          `${JSON.stringify(receipt)}\n`,
        );
      } catch {
        let held: unknown;
        try {
          held = receipts.read(receipt.commit);
        } catch {
          // Illisible : ce n'est pas ce reçu.
        }
        if (!isDeepStrictEqual(held, receipt))
          throw new StageRefusal('STAGE_RECEIPT_UNWRITTEN', receipt.stage);
      }
    },
  };
}

/** La branche de travail du worktree lié dont `path` est la racine, et l'émetteur des reçus de ses portes. */
export function hostStageGate(path: string, host?: AdmissionHost): StageGate {
  const worktree = stageWorktree(path);
  return { repository: gitStageRepository(() => worktree), receipts: hostStageAuthority(worktree, host) };
}
