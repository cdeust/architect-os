// La grille d'une dimension de revue (docs/design/orchestration-fable-5-2.md, §13 O.3d et §14) : un fichier descriptif du
// lanceur, `rubrics/<dimension>.json`, que l'hôte lit avant toute session, hache avec le lanceur, et rend dans le brief
// de la revue qui porte cette dimension. Les niveaux qu'elle nomme sont les seuls qu'un constat de cette revue peut
// prendre : l'hôte refuse les autres.
import { z } from 'zod';
import { findingLevels } from './review-verdict.js';

/** Les dimensions qui ont une grille ; l'ordre est celui des niveaux de défaut, de sécurité, puis de conformité. */
export function rubricDimensions() {
  return ['correctness', 'security', 'conformity'] as const;
}
export type RubricDimension = ReturnType<typeof rubricDimensions>[number];

/**
 * La dimension d'une revue de `step.json`. `general`, comme l'absence du champ, est la revue d'avant les grilles : elle
 * ne reçoit aucune grille et peut rendre tout niveau.
 */
export const reviewDimensionSchema = () => z.enum([...rubricDimensions(), 'general']);
export type ReviewDimension = z.infer<ReturnType<typeof reviewDimensionSchema>>;

/** La dimension qui a une grille, ou `undefined` pour `general` et l'absence du champ. */
export function rubricDimension(dimension: ReviewDimension | undefined): RubricDimension | undefined {
  return dimension === 'general' ? undefined : dimension;
}

/** Le chemin de la grille, relatif à `packages/sandbox`. */
export const rubricFile = (dimension: RubricDimension): string => `rubrics/${dimension}.json`;

/** Une ligne de texte : 1 à `max` caractères, sans saut de ligne ni retour chariot, ni blanc en tête ou en fin. */
const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^\S(?:[^\r\n]*\S)?$/);

/** Une liste de lignes sans doublon. */
const lines = (min: number, max: number) =>
  z
    .array(line(400))
    .min(min)
    .max(max)
    .refine((items) => new Set(items).size === items.length, { error: 'duplicate line' });

export const rubricSchema = () =>
  z.strictObject({
    dimension: z.enum(rubricDimensions()),
    title: line(80),
    purpose: line(400),
    questions: lines(1, 20),
    levels: z
      .array(z.enum(findingLevels()))
      .min(1)
      .refine((levels) => new Set(levels).size === levels.length, { error: 'duplicate level' }),
    out_of_scope: lines(0, 20),
  });
export type Rubric = z.infer<ReturnType<typeof rubricSchema>>;

/** La grille du fichier `text`, qui doit être celle de `dimension` ; lève sinon. */
export function parseRubric(text: string, dimension: RubricDimension): Rubric {
  const rubric = rubricSchema().parse(JSON.parse(text));
  if (rubric.dimension !== dimension)
    throw new Error(`${rubricFile(dimension)} porte la dimension ${rubric.dimension}`);
  return rubric;
}

/**
 * Le bloc que la revue d'une dimension reçoit après le brief. Chaque ligne de la grille passe par `JSON.stringify` : la
 * grille vient du lanceur, pas du worktree, et un titre ou un saut de ligne ne peut pas s'y glisser.
 */
export function renderRubric(rubric: Rubric): string {
  const list = (items: readonly string[]) => items.map((item) => `- ${JSON.stringify(item)}`);
  return [
    `## Rubric of the dimension ${rubric.dimension}`,
    '',
    `${JSON.stringify(rubric.title)}: ${JSON.stringify(rubric.purpose)}`,
    '',
    'Review the change on this dimension only, question by question:',
    '',
    ...list(rubric.questions),
    '',
    `The host refuses a finding of another level than ${rubric.levels.map((level) => `\`${level}\``).join(', ')}.`,
    ...(rubric.out_of_scope.length > 0
      ? ['', 'Out of this dimension:', '', ...list(rubric.out_of_scope)]
      : []),
    '',
  ].join('\n');
}
