import { z } from 'zod';
import {
  acceptanceIdSchema,
  codexModelSchema,
  coversAcceptance,
  ticketsSchema,
} from '@architect-os/contracts';
import { reviewDimensionSchema } from './review-rubric.js';
import { freshInputsMax } from './fresh-inputs.js';
import { refusedPath } from './scout-facts.js';
import { changeChecks } from './change-check.js';

export { codexModelSchema };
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

/** Le programme du lanceur qui juge un changement (docs/design/journal/451.md), relatif à `packages/sandbox`. */
export const changeCheck = () => 'change-check.mjs';

/** Ce qu'un contrôle écrit pour jouer une copie du lanceur, et jamais un fichier de l'arbre que l'étape a écrit. */
const launcher = () => '${launcher}';

/** Vrai si un contrôle joue `change-check.mjs` : l'hôte lui donne alors le changement sur son entrée. */
export const readsChange = (command: readonly string[]): boolean =>
  command[1] === `${launcher()}/${changeCheck()}`;

/** Un contrôle ne nomme le lanceur que pour y jouer, par Node, un des contrôles d'un changement, sans autre argument. */
const launcherOnlyForChange = (command: readonly string[]): boolean =>
  !command.some((argument) => argument.includes(launcher())) ||
  (readsChange(command) &&
    command.length === 3 &&
    command[0] === 'node' &&
    changeChecks().includes(command[2]!));

/** Un contrôle : un nom, un argv et une limite ; celui d'une étape, et celui qu'une erreur vue deux fois porte. */
export const checkSchema = () =>
  z.strictObject({
    name: nameSchema(),
    command: z
      .array(argumentSchema())
      .min(1)
      .max(32)
      .refine(launcherOnlyForChange, {
        error: `${launcher()} is only for: node ${launcher()}/${changeCheck()} ${changeChecks().join(' | ')}`,
      }),
    limitSeconds: z.number().int().min(1).max(7200),
  });

/** Une étiquette de portée : celles d'une étape choisissent les entrées de la base d'erreurs qui la concernent. */
export const tagSchema = () => z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** Les contrôles de l'étape (§13, O.3c) : au plus 8, chacun un nom (unique parmi eux), un argv et une limite. */
export const checksSchema = () =>
  z
    .array(checkSchema())
    .max(8)
    .refine((checks) => duplicated(checks).length === 0, {
      error: (issue) => `duplicate check name: ${duplicated(issue.input as { name: string }[]).join(', ')}`,
    })
    .default([]);

/**
 * Les entrées inventées (docs/design/orchestration-fable-5-2.md, §4) : allumées ou non (`enabled`), le nombre d'entrées
 * demandé (`count`, de 1 à 16), la session neuve qui les invente (modèle, effort, limite) et l'exécuteur fixe que l'hôte
 * joue sous le profil `checker` pour chacune (`runner` : un argv, auquel l'hôte ajoute le chemin du scénario qu'il a
 * écrit, et sa limite), et, facultatif, le validateur (`validate`, de même forme, par exemple la répétition à sec et
 * stricte de l'exécuteur) que l'hôte joue avant lui sur chaque entrée : une entrée qu'il refuse est `invalid`, une
 * faute de la session et non du code. `runnerFiles` nomme les fichiers de configuration de l'exécuteur (de 1 à 16) que
 * l'hôte lit au départ de l'étape, avant toute session : si la construction en change un, aucune entrée n'est jouée. Absentes, l'étape n'en a pas : les dossiers d'avant restent rejouables.
 */
const commandSchema = () =>
  z.strictObject({
    command: z.array(argumentSchema()).min(1).max(32),
    limitSeconds: z.number().int().min(1).max(7200),
  });

/**
 * Un chemin de fichier du worktree, depuis sa racine : ni absolu, ni `..`, ni `.git`, ni barre oblique inverse, NUL ou
 * saut de ligne (`refusedPath`, la règle des citations d'éclaireur).
 */
const worktreePathSchema = () =>
  z
    .string()
    .min(1)
    .max(300)
    .refine((path) => !refusedPath(path), { error: 'a path the host does not read' });

const freshInputsSchema = () =>
  sessionSchema().extend({
    enabled: z.boolean(),
    count: z.number().int().min(1).max(freshInputsMax()),
    runner: commandSchema(),
    validate: commandSchema().optional(),
    runnerFiles: z.array(worktreePathSchema()).min(1).max(16),
  });

/** Le fournisseur d'une session de construction ou de revue que la politique ne nomme pas. */
export const DEFAULT_SESSION_PROVIDER = 'anthropic';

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
    acceptanceChecks: z
      .array(z.strictObject({ id: acceptanceIdSchema(), check: nameSchema() }))
      .min(1)
      .optional(),
    // Le rejeu des scénarios que citent les constats de correction (O.3d) : l'argv du lanceur, auquel l'hôte ajoute le
    // seul argument `fichier:ligne`, la limite d'un rejeu et le nombre de rejeux qu'une revue peut demander.
    replay: z
      .strictObject({
        command: z.array(argumentSchema()).min(1).max(32),
        limitSeconds: z.number().int().min(1).max(7200),
        maxPerReview: z.number().int().min(1).max(16),
      })
      .optional(),
    freshInputs: freshInputsSchema().optional(),
    reviews: namedSessions(
      'review',
      z.union([
        namedSession().extend({
          provider: z.literal('anthropic').optional(),
          dimension: reviewDimensionSchema().optional(),
        }),
        namedSession().extend({
          provider: z.literal('openai'),
          model: codexModelSchema,
          effort: z.enum(['low', 'medium', 'high', 'xhigh']),
          dimension: reviewDimensionSchema().optional(),
        }),
      ]),
    ),
    parallel: z.number().int().min(1).max(8).default(2),
    // Les étiquettes de l'étape (au plus 8, chacune une fois) et la session de réflexion (`npm run reflect`), qui lit
    // l'étape si elle est refusée. Absentes des dossiers d'avant la base d'erreurs, qui restent rejouables.
    tags: z
      .array(tagSchema())
      .max(8)
      .refine((tags) => new Set(tags).size === tags.length, { error: 'duplicate tag' })
      .optional(),
    reflection: sessionSchema().optional(),
  });
/**
 * Ce que Plan ajoute à la politique, et qu'une politique ne peut pas nommer : les tickets et les critères
 * d'acceptation approuvés, que chaque verdict de revue couvre un par un, dans cet ordre (exigence R2,
 * docs/design/exigences-spec.md). Absents dans les dossiers d'avant Plan, qui restent rejouables.
 */
export const stepFileSchema = () =>
  stepPolicySchema()
    .extend({
      tickets: ticketsSchema().optional(),
      acceptance: z
        .array(acceptanceIdSchema())
        .min(1)
        .refine((ids) => new Set(ids).size === ids.length, { error: 'duplicate acceptance id' })
        .optional(),
      // La passe que `npm run step:next` a écrite après un refus (§4 : deux relances au plus, donc les passes 2 et 3),
      // l'étape refusée qu'elle suit et l'empreinte de son `record.json`. Absente : la première passe.
      pass: z
        .strictObject({
          number: z.number().int().min(2).max(3),
          after: nameSchema(),
          record_sha256: z.string().regex(/^[0-9a-f]{64}$/),
        })
        .optional(),
    })
    .refine((step) => coversAcceptance(step.acceptanceChecks, step.acceptance, step.checks), {
      error: 'STEP_CHECK_COVERAGE_INVALID',
    });
export type StepFile = z.infer<ReturnType<typeof stepFileSchema>>;

export const parseStepPolicy = (raw: unknown) => stepPolicySchema().parse(raw);
export const parseStepFile = (raw: unknown): StepFile => stepFileSchema().parse(raw);
