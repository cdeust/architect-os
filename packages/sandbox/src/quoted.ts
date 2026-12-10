// Une valeur citée dans un bloc que l'hôte donne à un modèle : une ligne de JSON, rien de brut. Lecteurs : la passe
// suivante d'une étape refusée (refusal-brief.ts), le commit d'une passe (pass-commit.ts) et les skills d'une cible
// (target-skills.ts, docs/design/journal/222.md).

/**
 * Une valeur écrite par un modèle ou imprimée par une commande, en une ligne de JSON. `JSON.stringify` échappe les
 * sauts de ligne et les caractères de contrôle C0 ; restent l'accent grave (qui fermerait une clôture), les séparateurs
 * de ligne et de paragraphe, les contrôles C1 et les caractères de format (bidirectionnels, de largeur nulle), chacun
 * réécrit en `\uXXXX`, ce qui garde un JSON valide : ils ne peuvent être que dans une chaîne.
 */
export function quoted(value: unknown): string {
  return JSON.stringify(value).replace(/[`\u007f-\u009f\u2028\u2029]|\p{Cf}/gu, (character) =>
    character
      .split('')
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join(''),
  );
}
