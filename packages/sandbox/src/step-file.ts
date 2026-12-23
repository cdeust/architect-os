import { z } from 'zod';
import { acceptanceIdSchema, coversAcceptance, ticketsSchema } from '@architect-os/contracts';
import { reviewDimensionSchema } from './review-rubric.js';
import { refusedPath } from './cited-trees.js';

export const codexModelSchema = z.enum(['gpt-6.2-astra', 'gpt-6.2-sol']);
export type CodexModel = z.infer<typeof codexModelSchema>;

// Les schémas sont construits dans des fonctions : un littéral au niveau du module ferait rejouer toute la suite
// pour chacun de ses mutants (Stryker).

/**
 * Un nombre que l'opérateur choisit, de sessions, de rejeux ou de secondes (`timer.ts`) : au moins 1, sans plafond de
 * l'hôte.
 */
const positive = () => z.number().int().min(1);

const sessionSchema = () =>
  z.strictObject({
    model: z.string().min(1),
    effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
    limitSeconds: positive(),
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

/** Une liste de sessions nommées (revues ou éclaireurs), chaque nom une seule fois dans la liste. */
const namedSessions = <Item extends z.ZodType<{ name: string }>>(kind: string, item: Item) =>
  z
    .array(item)
    .refine((sessions) => duplicated(sessions).length === 0, {
      error: (issue) => `duplicate ${kind} name: ${duplicated(issue.input as { name: string }[]).join(', ')}`,
    })
    .default([]);

/**
 * Un argument de commande : non vide, sans NUL, saut de ligne ni retour chariot, et d'une taille que le noyau accepte.
 * Linux refuse d'exécuter un programme dont un seul argument, NUL compris, dépasse `MAX_ARG_STRLEN`, 32 pages de 4096
 * octets (execve(2)) : refusé ici, avant toute session payée, et non au lancement du contrôle.
 */
const argumentSchema = () =>
  z
    .string()
    .min(1)
    .regex(/^[^\0\n\r]*$/)
    .refine((text) => Buffer.byteLength(text) < 131_072, { error: 'an argument the kernel refuses' });

/** Un contrôle : un nom, un argv et une limite ; celui d'une étape, et celui qu'une erreur vue deux fois porte. */
export const checkSchema = () =>
  z.strictObject({
    name: nameSchema(),
    command: z.array(argumentSchema()).min(1),
    limitSeconds: positive(),
  });

/** Une étiquette de portée : celles d'une étape choisissent les entrées de la base d'erreurs qui la concernent. */
export const tagSchema = () => z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** Les contrôles de l'étape (§13, O.3c) : chacun un nom (unique parmi eux), un argv et une limite. */
export const checksSchema = () =>
  z
    .array(checkSchema())
    .refine((checks) => duplicated(checks).length === 0, {
      error: (issue) => `duplicate check name: ${duplicated(issue.input as { name: string }[]).join(', ')}`,
    })
    .default([]);

/**
 * Les entrées inventées (docs/design/orchestration-fable-5-2.md, §4) : allumées ou non (`enabled`), le nombre d'entrées
 * demandé (`count`, au moins 1), les sessions neuves qui les inventent (modèle, effort, limite) et l'exécuteur fixe que
 * l'hôte joue sous le profil `checker` pour chacune (`runner` : un argv, auquel l'hôte ajoute le chemin du scénario
 * qu'il a écrit, et sa limite), et, facultatif, le validateur (`validate`, de même forme, par exemple la répétition à
 * sec et stricte de l'exécuteur) que l'hôte joue avant lui sur chaque entrée : une entrée qu'il refuse est `invalid`,
 * une faute de la session et non du code. `runnerFiles` nomme les fichiers de configuration de l'exécuteur (au moins
 * un) que l'hôte lit au départ de l'étape, avant toute session : si la construction en change un, aucune entrée n'est
 * jouée. Absentes, l'étape n'en a pas : les dossiers d'avant restent rejouables.
 */
const commandSchema = () =>
  z.strictObject({
    command: z.array(argumentSchema()).min(1),
    limitSeconds: positive(),
  });

/**
 * Un chemin de fichier du worktree, depuis sa racine : ni absolu, ni `..`, ni `.git`, ni barre oblique inverse, NUL ou
 * saut de ligne (`refusedPath`, la règle des citations d'éclaireur).
 */
const worktreePathSchema = () =>
  z
    .string()
    .min(1)
    .refine((path) => !refusedPath(path), { error: 'a path the host does not read' });

const freshInputsSchema = () =>
  sessionSchema().extend({
    enabled: z.boolean(),
    count: positive(),
    runner: commandSchema(),
    validate: commandSchema().optional(),
    runnerFiles: z.array(worktreePathSchema()).min(1),
  });

/** Le fournisseur d'une session de construction ou de revue que la politique ne nomme pas. */
export const DEFAULT_SESSION_PROVIDER = 'anthropic';

/**
 * `step.json`, le fichier descriptif d'une étape : la session de construction, les éclaireurs et les revues
 * (chacun avec son nom, son modèle, son effort et sa limite) et le nombre de sessions d'une même sorte qui peuvent
 * tourner en même temps. Combien de sessions, de contrôles et de secondes : l'opérateur en décide, l'hôte n'y met pas de
 * plafond (journal §427). Un nom d'éclaireur peut être celui d'une revue.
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
    // seul argument `fichier:ligne`, la limite d'un rejeu et le nombre de scénarios que l'hôte rejoue par revue :
    // au-delà, les constats sont gardés et ceux que l'hôte n'a pas rejoués sont comptés dans l'enregistrement.
    replay: z
      .strictObject({
        command: z.array(argumentSchema()).min(1),
        limitSeconds: positive(),
        maxPerReview: positive(),
      })
      .optional(),
    freshInputs: freshInputsSchema().optional(),
    reviews: namedSessions(
      'review',
      namedSession().extend({
        provider: z.literal('anthropic').optional(),
        // La grille que la revue reçoit (`rubrics/<dimension>.json`) ; absente ou `general`, aucune.
        dimension: reviewDimensionSchema().optional(),
      }),
    ),
    parallel: positive().default(2),
    // Les étiquettes de l'étape (chacune une fois) et la session de réflexion (`npm run reflect`), qui lit
    // l'étape si elle est refusée. Absentes des dossiers d'avant la base d'erreurs, qui restent rejouables.
    tags: z
      .array(tagSchema())
      .refine((tags) => new Set(tags).size === tags.length, { error: 'duplicate tag' })
      .optional(),
    reflection: sessionSchema().optional(),
    // La limite que l'opérateur met aux relances d'un refus, s'il en veut une ; sans elle, seule la mesure de l'hôte les
    // arrête (`refusal-items.ts`) : le nombre de passes jouées, ou les dollars déjà dépensés par la suite.
    relaunch: z
      .strictObject({ maxPasses: positive().optional(), maxCostUsd: z.number().positive().optional() })
      .optional(),
  });
/**
 * La passe que `npm run step:next` a écrite après un refus (§4), absente de la première : son numéro, l'étape refusée
 * qu'elle suit et l'empreinte de son `record.json` ; la taille en octets du brief approuvé, qui commence le sien
 * (`brief_bytes`) ; et, par passe refusée avant elle, ce qu'elle a atteint (`refused` : combien de pas ont passé et
 * combien de refus restaient, `refusal-items.ts`) et ce qu'elle a coûté, `null` si l'hôte ne le sait pas. C'est sur
 * `refused` que l'hôte juge si une passe avance.
 */
const passSchema = () =>
  z
    .strictObject({
      number: z.number().int().min(2),
      after: nameSchema(),
      record_sha256: z.string().regex(/^[0-9a-f]{64}$/),
      brief_bytes: positive(),
      refused: z.array(
        z.strictObject({
          step: nameSchema(),
          stage: z.number().int().min(0),
          open: positive(),
          cost_usd: z.number().min(0).nullable(),
        }),
      ),
    })
    .refine(({ number, after, refused }) => refused.length === number - 1 && refused.at(-1)!.step === after, {
      error: 'the refused passes are not those before this one',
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
      pass: passSchema().optional(),
    })
    .refine((step) => coversAcceptance(step.acceptanceChecks, step.acceptance, step.checks), {
      error: 'STEP_CHECK_COVERAGE_INVALID',
    });
export type StepFile = z.infer<ReturnType<typeof stepFileSchema>>;

export const parseStepPolicy = (raw: unknown) => stepPolicySchema().parse(raw);
export const parseStepFile = (raw: unknown): StepFile => stepFileSchema().parse(raw);
