import { z } from 'zod';
import { ticketsSchema } from '@architect-os/contracts';
import { reviewDimensionSchema } from './review-rubric.js';

export const codexModelSchema = z.enum(['gpt-6.2-astra', 'gpt-6.2-sol']);
export type CodexModel = z.infer<typeof codexModelSchema>;

// Les schémas sont construits dans des fonctions : un littéral au niveau du module ferait rejouer toute la suite
// pour chacun de ses mutants (Stryker).
const sessionSchema = () =>
  z.strictObject({
    model: z.string().min(1),
    effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
    limitSeconds: z.number().int().min(1).max(7200),
  });

/** Le nom d'une session ou d'un contrôle : il entre dans des noms de fichiers, l'expression est ce qui les rend sûrs. */
const nameSchema = () =>
  z
    .string()
    .max(32)
    .regex(/^[a-z][a-z0-9-]*$/);

/** Les noms que plus d'une session porte, une fois chacun, dans l'ordre du fichier. */
const duplicated = (sessions: readonly { name: string }[]): string[] => [
  ...new Set(
    sessions.map((session) => session.name).filter((name, index, names) => names.indexOf(name) !== index),
  ),
];

/** Une session nommée : un éclaireur, ou la base d'une revue. */
const namedSession = () => sessionSchema().extend({ name: nameSchema() });

/** Une liste de sessions nommées (revues ou éclaireurs), au plus 8, chaque nom une seule fois dans la liste. */
const namedSessions = <Item extends z.ZodType<{ name: string }>>(kind: string, item: Item) =>
  z
    .array(item)
    .max(8)
    .refine((sessions) => duplicated(sessions).length === 0, {
      error: (issue) => `duplicate ${kind} name: ${duplicated(issue.input as { name: string }[]).join(', ')}`,
    })
    .default([]);

/** Un argument de commande : 1 à 300 caractères, sans NUL, saut de ligne ni retour chariot. */
const argumentSchema = () =>
  z
    .string()
    .min(1)
    .max(300)
    .regex(/^[^\0\n\r]*$/);

/**
 * Un chemin du worktree, relatif à sa racine : ni absolu, ni barre oblique inverse, NUL ou saut de ligne, ni segment qui
 * remonte (`..`) ou nomme les données de git (`.git`, sans égard à la casse).
 */
const worktreePathSchema = () =>
  z
    .string()
    .min(1)
    .max(300)
    .regex(/^[^\0\n\r\\]*$/)
    .refine(
      (path) =>
        !path.startsWith('/') &&
        !path.split('/').some((segment) => segment === '..' || segment.toLowerCase() === '.git'),
      { error: 'path outside the worktree' },
    );

/**
 * Les contrôles de l'étape (§13, O.3c) : au plus 8, chacun un nom (unique parmi eux), un argv et une limite. `runs`
 * déclare les fichiers `.feature` ou les dossiers que le contrôle joue en entier : un scénario qu'un contrôle réussi a
 * joué n'a pas échoué, et un constat de correction qui le cite est refusé (O.3d).
 */
const checksSchema = () =>
  z
    .array(
      z.strictObject({
        name: nameSchema(),
        command: z.array(argumentSchema()).min(1).max(32),
        limitSeconds: z.number().int().min(1).max(7200),
        runs: z.array(worktreePathSchema()).min(1).max(32).optional(),
      }),
    )
    .max(8)
    .refine((checks) => duplicated(checks).length === 0, {
      error: (issue) => `duplicate check name: ${duplicated(issue.input as { name: string }[]).join(', ')}`,
    })
    .default([]);

/**
 * `step.json`, le fichier descriptif d'une étape : la session de construction, les éclaireurs et les revues (au plus 8
 * de chaque, chacun avec son nom, son modèle, son effort et sa limite) et le nombre de sessions d'une même sorte qui
 * peuvent tourner en même temps. Un nom d'éclaireur peut être celui d'une revue.
 * Le nom entre dans des noms de fichiers : l'expression est ce qui les rend sûrs.
 */
const stepPolicySchema = () =>
  z.strictObject({
    build: z.union([
      sessionSchema().extend({ provider: z.literal('anthropic').optional() }),
      sessionSchema().extend({
        provider: z.literal('openai'),
        model: codexModelSchema,
        effort: z.enum(['low', 'medium', 'high', 'xhigh']),
      }),
    ]),
    scouts: namedSessions('scout', namedSession()),
    checks: checksSchema(),
    reviews: namedSessions(
      'review',
      namedSession().extend({
        provider: z.literal('anthropic').optional(),
        // La grille que la revue reçoit (`rubrics/<dimension>.json`) ; absente ou `general`, aucune.
        dimension: reviewDimensionSchema().optional(),
      }),
    ),
    parallel: z.number().int().min(1).max(8).default(2),
  });
/**
 * Ce que Plan ajoute à la politique, et qu'une politique ne peut pas nommer : les tickets et les critères
 * d'acceptation approuvés, que chaque verdict de revue couvre un par un, dans cet ordre (exigence R2,
 * docs/design/exigences-spec.md). Absents dans les dossiers d'avant Plan, qui restent rejouables.
 */
export const stepFileSchema = () =>
  stepPolicySchema().extend({
    tickets: ticketsSchema().optional(),
    acceptance: z
      .array(z.string().regex(/^AC-\d{1,9}$/))
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, { error: 'duplicate acceptance id' })
      .optional(),
  });
export type StepFile = z.infer<ReturnType<typeof stepFileSchema>>;

export const parseStepPolicy = (raw: unknown) => stepPolicySchema().parse(raw);
export const parseStepFile = (raw: unknown): StepFile => stepFileSchema().parse(raw);
