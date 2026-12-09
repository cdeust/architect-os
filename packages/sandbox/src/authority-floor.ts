// Le plancher du répertoire d'autorité de l'hôte, un seul (journal, §172, décisions 5, 7 et 9 à 11) : l'émetteur le lit pour
// ses écrivains (l'approbation d'un Plan, un reçu) et pour ses lecteurs (l'approbation, le reçu précédent), et le
// lecteur d'un reçu le lit pour Step, Deliver et le rejeu d'un spécimen (`readStepAdmission`). Il est ici, du côté du
// lecteur : un consommateur du reçu n'importe jamais l'émetteur (règle
// `step-admission-issuer-only-from-the-issuing-host`), et deux planchers pour un répertoire finissent par différer.
import { lstatSync, mkdirSync, realpathSync, rmdirSync, type Stats } from 'node:fs';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { apartByIdentity, identityOf, realPlace } from './place-identity.js';

/**
 * Ce que le plancher rend, une valeur et jamais une levée : `held`, l'autorité, son lieu réel et l'identité effective à
 * laquelle elle a été comparée ; `absent`, un lieu bien placé sous des ancêtres tenus, où il n'y a pas encore de
 * répertoire (un lecteur seul le reçoit) ; `unsafe`, le refus, où `left` nomme ce qu'un écrivain refusé a créé du
 * répertoire d'autorité et n'a pas retiré (`removeCreated`), du plus profond au moins profond, vide pour un lecteur et
 * pour un refus d'avant toute création. Chaque appelant rend le refus sous son propre code (`ADMIT_AUTHORITY_UNSAFE`,
 * `STEP_ADMISSION_REQUIRED`).
 */
export type AuthorityJudgement =
  | { readonly status: 'held'; readonly root: string; readonly uid: number }
  | { readonly status: 'absent' }
  | { readonly status: 'unsafe'; readonly left: readonly string[] };

/**
 * La forme qu'un lieu doit avoir pour être jugé : absolu, normalisé (ni composant vide, ni `.`, ni `..`), sans `/`
 * final, et autre que la racine. Une seule orthographe par lieu : un `/` final ne nomme pas un autre répertoire, mais le
 * nom d'un reçu est `join(racine, nom)` et son lecteur compare `dirname` du reçu à la racine de l'autorité, octet pour
 * octet (`readStepAdmission`) ; un `.` ou un `..` se résolvent dans le noyau après les liens qui les précèdent, quand
 * `normalize` les efface avant (journal, §172, décision 5).
 */
export const judgeable = (path: string) =>
  isAbsolute(path) && normalize(path) === path && !path.endsWith(sep);

/** Ce que l'appelant dit de l'autorité qu'il fait juger ; chaque lecture de l'hôte est faite par le plancher. */
export interface AuthorityPlace {
  /** Le répertoire d'autorité tel que l'hôte le nomme. */
  readonly authority: () => string;
  /** Le checkout du lanceur, présent : l'autorité n'est ni dedans, ni lui, ni l'un de ses ancêtres. */
  readonly launcherCheckout: () => string;
  /** Le worktree que l'acte juge, quand il y en a un (`undefined` sinon) : même règle que pour le checkout du lanceur. */
  readonly worktree: string | undefined;
  /** L'identité effective de l'hôte, lue une fois ; sans elle aucun propriétaire ne se compare, et tout est refusé. */
  readonly uid: () => number | undefined;
}

/**
 * `from`, répertoire présent d'un lieu réel, et chacun de ses ancêtres jusqu'à la racine sont tenus par le compte :
 * chacun est au propriétaire effectif ou à root, et ni le groupe ni les autres ne peuvent l'écrire, sauf s'il porte le
 * bit collant (`/tmp`, 1777 : seul le propriétaire d'un nom, ou celui du répertoire, l'y renomme ou l'y retire). Sans
 * cela, un autre compte remplacerait un ancêtre de l'autorité par un répertoire à lui, et le plancher jugerait un lieu
 * que l'hôte n'a jamais écrit. Lève si un ancêtre ne se lit pas : l'appelant refuse.
 */
function heldByAccount(from: string, uid: number): boolean {
  for (let place = from; ; place = dirname(place)) {
    const found = lstatSync(place);
    const owned = found.uid === uid || found.uid === 0;
    const closed = (found.mode & 0o022) === 0 || (found.mode & 0o1000) !== 0;
    if (!owned || !closed) return false;
    if (dirname(place) === place) return true;
  }
}

/** Un nom que l'écrivain a créé, et l'identité de ce qui s'y trouvait juste après, quand elle a pu être lue. */
interface Created {
  readonly path: string;
  identity?: string;
}

/**
 * Ce qu'un écrivain refusé laisse du répertoire d'autorité : rien qu'il ait créé, sauf ce qui n'est plus à lui. Du plus
 * profond au moins profond, chaque nom créé est retiré (`rmdirSync`, jamais récursif : un répertoire qui n'est pas vide
 * reste) s'il garde l'identité (`dev`, `ino`) lue juste après sa création ; un nom absent n'est rien à retirer. Rend les
 * noms laissés : celui dont l'identité n'a pas pu être lue à sa création (rien ne dit qu'il est encore celui de
 * l'écrivain : il n'est pas retiré), celui dont l'identité a changé, celui que `rmdir` n'a pas pu retirer (un lien, ou un
 * fichier, qui avait pris le nom dès sa création ; un répertoire qui n'est pas vide), et par là chacun de ses ancêtres
 * créés. Ne lève jamais : le refus reste celui de l'appelant. Limite acceptée : entre `lstat` et `rmdir`, le nom pourrait
 * être remplacé par un répertoire vide ; seuls le compte et root écrivent ces ancêtres (`heldByAccount`), et `rmdir`
 * n'emporte rien qu'un répertoire vide.
 */
function removeCreated(created: readonly Created[]): string[] {
  const left: string[] = [];
  for (const { path, identity } of [...created].reverse()) {
    try {
      // Un nom sans identité lue n'est égal à aucune : il n'est pas retiré.
      if (identityOf(path) === identity) {
        rmdirSync(path);
        continue;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
    }
    left.push(path);
  }
  return left;
}

/**
 * Le plancher du répertoire d'autorité. Le candidat de l'hôte doit être `judgeable` et être son propre lieu réel
 * (`realPlace`) : un lien, une variante de casse, un `.`, un `..` ou un `//` sont refusés avant tout regard sur le
 * répertoire. Ce lieu doit être à part du checkout du lanceur et du worktree que l'acte juge, quand il y en a un, jugé
 * par identité (`apartByIdentity`) : ni dedans, ni le même, ni l'un de leurs ancêtres, sous quelque orthographe que le
 * système rende l'un ou l'autre (un lien de firmware de macOS en donne deux à un même répertoire). Chaque ancêtre présent
 * doit être tenu par le compte (`heldByAccount`), jugé sur ce qui est présent avant toute création, et de nouveau une fois le
 * lieu entier présent. Rien n'est créé avant ces jugements. `create` (les écrivains) crée
 * ensuite les noms qui manquent, un par un, 0700, depuis l'ancêtre résolu, sans en adopter un qui existerait déjà ;
 * chaque nom est inscrit dès sa création, avant la lecture de son identité ; il doit être un répertoire, pas un lien, et
 * garder jusqu'au bout l'identité lue juste après sa création ; le lieu créé est alors jugé de nouveau, entier, par les
 * mêmes juges ; refusé après la création, l'écrivain retire ce qu'il a créé et nomme ce qu'il laisse (`removeCreated`).
 * Sans `create` (un lecteur, qui ne crée rien), un répertoire absent sous des ancêtres tenus rend `absent`. Le lieu
 * doit enfin être un répertoire du propriétaire effectif, privé. Tout autre écart : `unsafe`. Rend le lieu réel, seul
 * chemin que les écrivains et les lecteurs passent ensuite au système, et l'identité effective à laquelle il a été
 * comparé, lue une fois.
 *
 * Limite acceptée : entre le jugement et le dernier `mkdir`, un ancêtre déjà jugé pourrait être remplacé par le compte
 * lui-même ou par root, les seuls qui puissent écrire ces ancêtres une fois jugés tenus ; celui qui le ferait est celui
 * que l'autorité sert. Le second jugement, après la création, ferme la fenêtre pour tout ce qui est créé.
 */
export function authorityFloor(place: AuthorityPlace, create: boolean): AuthorityJudgement {
  let judged:
    (ReturnType<typeof realPlace> & { readonly uid: number; readonly others: readonly string[] }) | undefined;
  try {
    const candidate = place.authority();
    const { worktree } = place;
    if (judgeable(candidate) && (worktree === undefined || judgeable(worktree))) {
      const real = realPlace(candidate);
      const others = [
        realpathSync.native(place.launcherCheckout()),
        ...(worktree === undefined ? [] : [worktree]),
      ];
      if (join(real.present, ...real.missing) === candidate && apartByIdentity(candidate, others)) {
        const uid = place.uid();
        // Ce qui est présent du lieu, et tout ce qui est au-dessus, est jugé avant toute création, et avant de dire à
        // un lecteur qu'il n'y a pas d'autorité. Sans identité effective, aucun propriétaire ne se compare.
        if (uid !== undefined && heldByAccount(real.present, uid)) judged = { ...real, uid, others };
      }
    }
  } catch {
    // Pas de lieu réel (autorité illisible, checkout ou worktree introuvable, lien qui ne mène nulle part) : il n'est pas une autorité.
  }
  if (judged === undefined) return { status: 'unsafe', left: [] };
  const { uid, others } = judged;
  const root = join(judged.present, ...judged.missing);
  if (judged.missing.length > 0 && !create) return { status: 'absent' };
  let found: Stats | undefined;
  const created: Created[] = [];
  try {
    let made = judged.present;
    for (const name of judged.missing) {
      made = join(made, name);
      mkdirSync(made, { mode: 0o700 });
      // Inscrit à sa création : un nom dont l'identité ne se lit pas est encore un nom que l'écrivain a créé.
      const entry: Created = { path: made };
      created.push(entry);
      entry.identity = identityOf(made);
      // Rien n'est créé au travers d'un nom qui n'est plus un répertoire ; un échange après la lecture de l'identité,
      // le jugement qui suit la création le voit.
      if (!lstatSync(made).isDirectory()) throw new Error();
    }
    if (
      created.every(({ path, identity }) => identityOf(path) === identity) &&
      realpathSync.native(root) === root &&
      apartByIdentity(root, others) &&
      heldByAccount(dirname(root), uid)
    )
      found = lstatSync(root);
  } catch {
    // Un nom qui ne peut pas être créé, ou qu'un autre a pris ou remplacé entre-temps, un ancêtre qui ne se lit plus : il n'est pas une autorité.
  }
  if (found?.isDirectory() && found.uid === uid && (found.mode & 0o077) === 0)
    return { status: 'held', root, uid };
  return { status: 'unsafe', left: removeCreated(created) };
}
