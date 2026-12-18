// Une valeur citée dans un bloc que l'hôte donne à un modèle : une ligne de JSON, rien de brut. Lecteurs : la passe
// suivante d'une étape refusée (refusal-brief.ts), le commit d'une passe (pass-commit.ts) et les skills d'une cible
// (target-skills.ts, docs/design/journal/222.md).

import { unseenCharacters } from '@architect-os/contracts';

/**
 * Une valeur écrite par un modèle ou imprimée par une commande, en une ligne de JSON. `JSON.stringify` échappe les
 * sauts de ligne et les contrôles C0 ; restent l'accent grave (qui fermerait une clôture) et tout caractère qu'une
 * personne ne voit pas tel qu'il est écrit, la classe unique du contrat (`unseenCharacters`, journal §282) : contrôles C1,
 * format, séparateurs, usage privé, non assignés, sélecteurs de variante et autres caractères ignorables, Braille vide.
 * Chacun est réécrit en `\uXXXX`, une paire de substitution pour un caractère hors du plan de base : le JSON reste
 * valide et se relit en la valeur, et la donnée est montrée, jamais refusée. `space` indente le JSON comme
 * `JSON.stringify` ; ses sauts de ligne sont alors ceux de la mise en forme, jamais ceux de la valeur.
 */
export function quoted(value: unknown, space?: number): string {
  return JSON.stringify(value, null, space).replace(
    new RegExp('`|' + unseenCharacters().source, 'gu'),
    (character) =>
      character === '\n'
        ? character
        : character
            .split('')
            .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
            .join(''),
  );
}
