// Le chemin d'un programme que l'hôte lance sans `PATH` : la commande d'un identifiant de l'hôte, celle du trousseau
// (`credentialCommand` d'un outil) comme celle de la clé d'API (le fichier de l'opérateur). Une seule règle, lue par les
// deux schémas (journal, §197).
import { resolve } from 'node:path';

/** La raison donnée quand `isCanonicalProgram` refuse : elle ne cite pas le chemin. */
export const PROGRAM_NOT_CANONICAL =
  'its program is not an absolute path in its canonical form (no "..", no ".", no doubled nor trailing slash)';

/**
 * Le chemin est celui que `resolve` écrit pour lui : absolu, sans `..` ni `.`, sans barre doublée ni finale. La règle
 * est une égalité avec une seule forme, pas une liste de formes refusées : un chemin relatif, que `resolve` place sous
 * le dossier courant, n'est jamais égal à lui-même.
 */
export const isCanonicalProgram = (program: string): boolean => resolve(program) === program;
