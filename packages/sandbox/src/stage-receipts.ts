// Les reçus des portes (journal §333), lus dans le répertoire d'autorité de l'hôte : ce que l'admission et Step
// demandent pour tenir un commit de la branche de travail pour une porte. Le lecteur est ici, du côté des
// consommateurs, comme celui du reçu de Step (`readStepAdmission`) : seul l'émetteur les écrit (stage-issuer.ts), et
// un consommateur ne l'importe jamais (règle `stage-issuer-only-from-the-gates`). L'autorité est jugée
// par le plancher de ses écrivains (`authorityFloor`), et chaque reçu est lu par le lecteur des fichiers privés.
import { join } from 'node:path';
import { stageReceiptSchema } from '@architect-os/contracts';
import { authorityFloor, type AuthorityPlace } from './authority-floor.js';
import { readPrivateText } from './private-text.js';
import { StageRefusal, type StageReceipts } from './stage-commit.js';
import { LAUNCHER_CHECKOUT, stepAdmissionAuthority } from './step-admission.js';

/** Le refus d'un reçu ou d'une autorité que le lecteur ne tient pas, quelle qu'en soit la raison. */
const UNREADABLE = 'STAGE_RECEIPT_UNREADABLE';

/** Un commit, tel que git le nomme : le seul nom de reçu lu, qui ne sort jamais de l'autorité. */
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/**
 * Le nom du reçu d'une porte dans l'autorité : `stage.` puis son commit. Un point, qu'aucun nom d'étape ne porte, le
 * tient hors des reçus de Step ; le commit, que deux dépôts ne partagent pas, le tient hors des portes d'un autre dépôt.
 */
export const stageReceiptPath = (authority: string, commit: string): string =>
  join(authority, `stage.${commit}.json`);

function parsed(text: string) {
  try {
    return stageReceiptSchema().parse(JSON.parse(text));
  } catch {
    throw new StageRefusal(UNREADABLE);
  }
}

/**
 * Les reçus de l'autorité que `place` décrit. Pas de répertoire d'autorité, ou pas de fichier sous le nom du commit :
 * aucun reçu. Une autorité que le plancher refuse, un fichier qui n'est pas ordinaire, privé, à un seul lien, ou pas
 * un reçu : `STAGE_RECEIPT_UNREADABLE`.
 */
export function stageReceiptsAt(place: AuthorityPlace): StageReceipts {
  return {
    read(commit) {
      if (!COMMIT.test(commit)) return undefined;
      const authority = authorityFloor(place, false);
      if (authority === undefined) return undefined;
      if (authority.status !== 'held') throw new StageRefusal(UNREADABLE);
      // Seule la lecture du fichier est jugée ci-dessous : le lieu du reçu est celui d'une autorité tenue.
      const path = stageReceiptPath(authority.root, commit);
      let text: string;
      try {
        text = readPrivateText(path, authority.uid, UNREADABLE);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw new StageRefusal(UNREADABLE);
      }
      return parsed(text);
    },
  };
}

/** Les reçus de l'autorité de l'hôte, jugée pour `worktree` : ceux que Step lit avant toute session. */
export function hostStageReceipts(worktree: string): StageReceipts {
  return stageReceiptsAt({
    authority: stepAdmissionAuthority,
    launcherCheckout: () => LAUNCHER_CHECKOUT,
    worktree,
    // L'hôte est POSIX (macOS, Linux) : process.getuid y existe toujours, comme partout ailleurs dans ce paquet.
    uid: () => process.getuid!(),
  });
}
