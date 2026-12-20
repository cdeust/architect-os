// The files a Step keeps on the operator's machine that its record binds by SHA-256 (`record.kept`), named from the
// record alone: the reflection reads only those (reflection.ts), and the report of the step shows each (journal, §287).

/**
 * Les fichiers gardés qu'un enregistrement doit hacher : un verdict par revue, un résultat par contrôle joué, et les
 * écarts que la construction a déclarés quand il en garde le bloc, que le rapport de l'étape cite (journal, §287).
 */
export function keptFiles(record: {
  reviews: readonly { name: string }[];
  checks: readonly { name: string }[];
  claims?: unknown;
}): string[] {
  return [
    ...record.reviews.map(({ name }) => `review.${name}.verdict.json`),
    ...record.checks.map(({ name }) => `check.${name}.json`),
    ...(record.claims === undefined ? [] : ['build.claims.json']),
  ].sort();
}
