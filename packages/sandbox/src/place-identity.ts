// Le jugement d'un lieu par son identité, jamais par une chaîne (journal, §172, décision 5). Sur macOS, un lien de
// firmware (`/System/Volumes/Data/private/tmp/x` et `/private/tmp/x`) donne à un même répertoire deux chemins réels
// que `realpathSync.native` rend chacun tel quel : deux chaînes, un seul répertoire. Seuls le périphérique et le
// numéro d'inode (`dev`, `ino`, lus en `bigint` : un numéro d'inode d'APFS dépasse 2^53) disent qu'un lieu est un autre.
// Un seul juge pour l'émetteur (le plancher du répertoire d'autorité), le lecteur d'un reçu de Step et de Deliver
// (`readStepAdmission`) et la copie gelée du lanceur (`freezeStepLauncher`).
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';

/** L'identité d'un lieu présent, `dev:ino`, lue sans suivre son dernier lien. La seule lecture d'une identité. */
export function identityOf(path: string): string {
  const found = lstatSync(path, { bigint: true });
  return `${found.dev}:${found.ino}`;
}

/** Les identités d'un lieu présent et de chacun de ses ancêtres jusqu'à la racine, lues une à une par `lstat`. */
function lineage(path: string): ReadonlySet<string> {
  const seen = new Set<string>();
  for (let place = path; ; place = dirname(place)) {
    seen.add(identityOf(place));
    if (dirname(place) === place) return seen;
  }
}

/**
 * Le lieu réel d'un chemin absolu, qu'il existe ou non : le chemin que le système rend (`realpathSync.native`, qui suit
 * les liens et rend la casse du disque) de son plus proche ancêtre présent (`lstat`, qui ne suit pas le dernier lien),
 * et les noms qui manquent sous lui, dans l'ordre. Lève si un ancêtre ne se lit pas (autre chose qu'un nom absent : un
 * fichier au milieu, un dossier fermé) ou si un lien ne mène nulle part. N'ouvre ni ne crée rien ; la racine existe
 * toujours, la remontée s'y arrête.
 */
export function realPlace(path: string): { readonly present: string; readonly missing: readonly string[] } {
  const missing: string[] = [];
  let present = path;
  for (;;) {
    try {
      lstatSync(present);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    missing.unshift(basename(present));
    present = dirname(present);
  }
  return { present: realpathSync.native(present), missing };
}

/**
 * `place` (absolu, qui peut ne pas exister encore) est dans `container` (absolu, présent) ou est lui, jugé par
 * identité : l'identité de `container` est parmi celles de l'ancêtre présent le plus proche de `place` et de tous ses
 * ancêtres (un nom encore à créer sous lui serait dedans aussi). Lève si l'un des lieux ne se lit pas.
 */
export function within(place: string, container: string): boolean {
  return lineage(realPlace(place).present).has(identityOf(realpathSync.native(container)));
}

/**
 * Un lieu (`place`, absolu, qui peut ne pas exister encore) est à part de chacun des `others` (absolus, présents) quand
 * il n'est ni dedans, ni le même (`within`), ni l'un de leurs ancêtres : `place` présent, son identité est parmi celles
 * de l'un des `others` et de ses ancêtres. Un lieu qui n'existe pas encore n'est l'ancêtre d'aucun lieu présent, et un
 * répertoire qu'on crée reçoit un inode neuf : celui qui le crée le juge de nouveau une fois créé. Lève si l'un des
 * lieux ne se lit pas : l'appelant refuse.
 */
export function apartByIdentity(place: string, others: readonly string[]): boolean {
  if (others.some((other) => within(place, other))) return false;
  const { present, missing } = realPlace(place);
  // Absent, il n'a pas d'identité : celle de son ancêtre présent n'est pas la sienne, et n'est comparée à rien.
  if (missing.length > 0) return true;
  const own = identityOf(present);
  return !others.some((other) => lineage(realpathSync.native(other)).has(own));
}
