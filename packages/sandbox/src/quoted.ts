// Une valeur citée, écrite par un modèle, imprimée par une commande ou tenue par une cible : une ligne de JSON, rien de
// brut. Le seul relais d'un tel texte vers le brief d'un modèle, un refus, un fichier que l'hôte garde ou une sortie que
// lit l'opérateur (journal §285 ; §222 pour les skills d'une cible). Une clé qu'un caractère de la classe coupait y est
// coupée par six caractères visibles : l'hôte la lit telle que l'échappe l'écrit (`findWrittenCredential`).

import { unseenCharacters } from '@architect-os/contracts';

/**
 * Une valeur écrite par un modèle ou imprimée par une commande, en une ligne de JSON. `JSON.stringify` échappe les
 * sauts de ligne et les contrôles C0 ; restent l'accent grave (qui fermerait une clôture) et tout caractère qu'une
 * personne ne voit pas tel qu'il est écrit, la classe unique du contrat (`unseenCharacters`, journal §282) : contrôles C1,
 * format, séparateurs, usage privé, non assignés, sélecteurs de variante et autres caractères ignorables, Braille vide.
 * Chacun est réécrit en `\uXXXX`, une paire de substitution pour un caractère hors du plan de base : le JSON reste
 * valide et se relit en la valeur, et la donnée est montrée, jamais refusée. Le crochet de `##[` l'est aussi : le journal
 * d'un job GitHub y lit un ordre au runner où qu'il soit dans la ligne, alors que `::` n'en est un qu'au début.
 * source: https://github.com/actions/runner/blob/main/src/Runner.Common/ActionCommand.cs
 * `space` indente le JSON comme `JSON.stringify` ; ses sauts de ligne sont alors ceux de la mise en forme, jamais ceux de la valeur.
 */
export function quoted(value: unknown, space?: number): string {
  return JSON.stringify(value, null, space).replace(
    new RegExp('`|(?<=##)\\[|' + unseenCharacters().source, 'gu'),
    (character) =>
      character === '\n'
        ? character
        : character
            .split('')
            .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
            .join(''),
  );
}
