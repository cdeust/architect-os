// `record.json`, l'enregistrement d'une étape (docs/design/orchestration-fable-5-2.md, §14, « Étape 1, les consignes
// d'étape dans le dépôt ») : écrit par l'hôte seul, il ne porte aucun texte de session, seulement des nombres, des
// noms pris du fichier descriptif, des valeurs de listes fermées et des empreintes.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ticketsSchema } from '@architect-os/contracts';
import { reviewDimensionSchema } from './review-rubric.js';
import { codexModelSchema, type StepFile } from './step-file.js';
import { skillNameSchema } from './target-skills.js';
import { freshInputId, freshReasons, type FreshInputOutcome } from './fresh-inputs.js';
import type { TreeFingerprint } from './tree-fingerprint.js';
import { cacheReadShare, type ModelTokens } from './measure.js';
import { keptFiles } from './kept-files.js';

// Les schémas et les expressions sont construits dans des fonctions : un littéral au niveau du module ferait rejouer
// toute la suite pour chacun de ses mutants (Stryker).
function stepName(): RegExp {
  return /^[a-z][a-z0-9-]{0,31}$/;
}
function modelName(): RegExp {
  return /^[a-z0-9][a-z0-9.-]{0,63}$/;
}

/** Le nom d'une étape est le nom de son dossier : il entre dans un chemin du dépôt. */
export function isStepName(name: string): boolean {
  return stepName().test(name);
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * Un objet dont chaque clé passe `key`. zod écarte sans rien dire une clé `__proto__` : elle est cherchée avant lui, et
 * l'objet qui la porte est refusé.
 */
function keyed<Value extends z.ZodType>(key: RegExp, value: Value) {
  return z.preprocess(
    // `Object(raw)` : une valeur qui n'est pas un objet n'a aucune clé propre, et le schéma la refuse ensuite.
    (raw) => (Object.hasOwn(Object(raw), '__proto__') ? undefined : raw),
    z.record(z.string().regex(key), value),
  );
}

/** Missing terminal usage leaves the corresponding run total unknown. */
export function observedTokens(
  receipts: readonly import('./responses-proxy.js').ResponseReceipt[],
  field: 'inputTokens' | 'outputTokens',
) {
  let total = 0;
  for (const receipt of receipts) {
    const tokens = receipt[field];
    if (tokens === null) return null;
    total += tokens;
  }
  return total;
}

const digestSchema = () => z.string().regex(/^[0-9a-f]{64}$/);
const secondsSchema = () => z.number().int().min(0);

/** Pourquoi une passe s'arrête et attend (`paused-pass.ts`), et ce qui a coupé une de ses sessions. */
export const pauseCodes = () =>
  ['STEP_MODEL_UNAVAILABLE', 'STEP_TIME_SPENT', 'STEP_ACCOUNT_REFUSED', 'STEP_HOST_UNAVAILABLE'] as const;
export type PauseCode = ReturnType<typeof pauseCodes>[number];

/** Une réponse du mandataire d'une construction OpenAI. */
export const responseSchema = () =>
  z.strictObject({
    model: codexModelSchema,
    request: z.int().positive(),
    terminal: z.enum(['completed', 'failed', 'incomplete', 'interrupted']),
    inputTokens: secondsSchema().nullable(),
    outputTokens: secondsSchema().nullable(),
  });

/** Ce que l'enregistrement garde d'une session. */
export function recordedSessionSchema() {
  const digest = digestSchema;
  const seconds = secondsSchema;
  const count = secondsSchema;
  return z
    .strictObject({
      role: z.enum(['scout', 'build', 'fresh', 'review']),
      provider: z.enum(['anthropic', 'openai']).optional(),
      client: z.strictObject({ version: z.string().min(1), sha256: digest() }).optional(),
      usage: z
        .strictObject({ inputTokens: seconds().nullable(), outputTokens: seconds().nullable() })
        .optional(),
      responses: z.array(responseSchema()).optional(),
      name: z.string().regex(stepName()).optional(),
      model: z.string().min(1),
      effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
      completed: z.boolean(),
      // Les enregistrements publiés avant la conservation du code de sortie ne portent pas ce champ.
      exitCode: z.number().int().nonnegative().optional(),
      stopped: z.boolean(),
      durationSeconds: seconds(),
      costUsd: z.number().min(0).nullable(),
      costByModel: keyed(modelName(), z.number().min(0)),
      // Les jetons de chaque modèle de `costByModel` (`measure.ts`), `null` s'ils sont inconnus, et la part de
      // l'invite lue du cache qu'ils donnent (`cacheReadShare`). Absents des enregistrements publiés avant eux et
      // d'une construction OpenAI, qui garde ses jetons dans `usage`.
      tokensByModel: keyed(
        modelName(),
        z
          .strictObject({ input: count(), cacheCreation: count(), cacheRead: count(), output: count() })
          .nullable(),
      ).optional(),
      cacheReadShare: z.number().min(0).max(1).nullable().optional(),
      // Ce qui a coupé la session pendant une pause de la passe, qui l'a reprise ensuite : ce qu'elle a coûté est
      // compté, ce qu'elle a rendu n'a pas été lu. Ces sessions suivent toutes les autres.
      cut: z.enum(pauseCodes()).optional(),
    })
    .refine(tokensConsistent)
    .refine((session) => {
      // Une session Claude dont le flux n'a pas donné de résultat a un coût inconnu ; elle n'a pas abouti.
      if (session.provider !== 'openai')
        return (
          (session.costUsd !== null || !session.completed) &&
          !session.client &&
          !session.usage &&
          !session.responses
        );
      if (
        session.role !== 'build' ||
        !session.client ||
        !session.usage ||
        !session.responses ||
        session.costUsd !== null
      )
        return false;
      return (
        codexModelSchema.safeParse(session.model).success &&
        session.responses.every((r, i) => r.model === session.model && r.request === i + 1) &&
        session.usage.inputTokens === observedTokens(session.responses, 'inputTokens') &&
        session.usage.outputTokens === observedTokens(session.responses, 'outputTokens') &&
        (!session.completed ||
          (session.responses.length > 0 && session.responses.every((r) => r.terminal === 'completed')))
      );
    });
}

export function stepRecordSchema() {
  const commit = () => z.string().regex(/^[0-9a-f]{40}$/);
  const digest = digestSchema;
  const seconds = secondsSchema;
  const ids = () => z.array(z.string().regex(/^E-\d{4,}$/));
  const record = z.strictObject({
    step: z.string().regex(stepName()),
    startedAt: z.iso.datetime(),
    tree: z.strictObject({ commit: commit(), tree: commit(), clean: z.boolean() }),
    // `spec.md` et `plan.md` : les documents d'un Plan, entrés au dossier de l'étape au §282.
    inputs: keyed(/^(brief\.md|step\.json|spec\.md|plan\.md|scout\.[a-z][a-z0-9-]{0,31}\.md)$/, digest()),
    tickets: ticketsSchema().optional(),
    // Candidate Git tree before the host adds the Step folder. Bound checks only.
    checked_tree: commit().optional(),
    // L'arbre du worktree sans `steps/`, où l'hôte publie, pris avant toute session puis après la construction
    // (`fingerprintWork`) : égaux, la passe n'a rien changé et aucune relance ne la suit (`refusal-items.ts`). Absent
    // des enregistrements publiés avant lui (journal §427).
    work: z.strictObject({ before: commit(), after: commit() }).optional(),
    // Les écarts que la construction a déclarés (`src/build-claims.ts`), absent quand son rapport n'en porte aucun
    // bloc : un bloc refusé (`valid` faux) n'en donne aucun ; sinon l'identifiant que l'hôte a donné à chacun, dans
    // l'ordre, et l'empreinte de la ligne que les revues ont reçue. Jamais leur texte.
    claims: z
      .strictObject({
        valid: z.boolean(),
        given: z.array(z.strictObject({ id: z.string(), sha256: digest() })),
      })
      .optional(),
    admission_sha256: digest().optional(),
    // L'empreinte du rapport de l'étape, `report.md`, que l'hôte rend après la dernière revue et publie à côté de cet
    // enregistrement (journal, §287) : la livraison en fait le corps de la pull request, à cette empreinte seulement.
    // Le rapport montre celles des reçus dont il est rendu ; l'enregistrement ne peut donc pas être l'un d'eux. Absente
    // des enregistrements publiés avant lui.
    report_sha256: digest().optional(),
    // La politique de revue du dépôt, `REVIEW.md`, telle que l'hôte l'a lue avant toute session dans le commit de la
    // destination de la cible admise, jamais dans le worktree (`review-policy.ts`) : ce commit, et l'empreinte du texte
    // que les revues ont reçu, `"none"` quand ce commit n'en tient pas. Jamais son texte. Absente d'une étape sans
    // revue, et des enregistrements publiés avant elle.
    reviewPolicy: z
      .strictObject({ commit: commit(), sha256: z.union([digest(), z.literal('none')]) })
      .optional(),
    // Les skills que la cible déclare, telles que l'hôte les a lues avant toute session dans le commit de la
    // destination (`target-skills.ts`, journal 222) : `"none"` quand elle n'en déclare pas, sinon ce commit et, par
    // skill, son nom et l'empreinte du texte que la construction a reçu. Jamais leur texte. Absente des
    // enregistrements publiés avant elle.
    targetSkills: z
      .union([
        z.literal('none'),
        z.strictObject({
          commit: commit(),
          skills: z.array(z.strictObject({ name: skillNameSchema(), sha256: digest() })).min(1),
        }),
      ])
      .optional(),
    // Les fichiers du lanceur que l'étape a lus, par chemin sous `packages/sandbox`, et le formulaire du Plan dont le
    // rapport prend ses mots, par son chemin dans le lanceur, `tools/plan/plan-form.json` (journal, §287).
    launcher: keyed(/^(?!.*\.\.)[a-z0-9][a-z0-9./-]*$/, digest()),
    sessions: z.array(recordedSessionSchema()),
    checks: z.array(
      z.strictObject({
        name: z.string().regex(stepName()),
        passed: z.boolean(),
        stopped: z.boolean(),
        durationSeconds: seconds(),
      }),
    ),
    // Les entrées inventées (§4) : si la configuration de l'exécuteur avait changé, si la sortie de la session a été
    // reçue, pourquoi la phase arrête l'étape, puis l'identifiant que l'hôte a donné à chaque entrée, son issue et sa
    // durée ; aucun texte de la session. Absent quand l'étape n'en a pas. La cohérence de ces champs entre eux et avec
    // l'issue de l'étape est tenue plus bas (`freshConsistent`).
    freshInputs: z
      .strictObject({
        runnerChanged: z.boolean(),
        received: z.boolean(),
        reasons: z.array(
          z.enum([
            'FRESH_INPUT_FAILED',
            'FRESH_INPUT_INVALID',
            'FRESH_OUTPUT_REFUSED',
            'FRESH_RUNNER_CHANGED',
            'FRESH_VALIDATOR_STOPPED',
          ]),
        ),
        // L'identifiant d'une entrée est sa place : `fresh-1`, `fresh-2`, … dans l'ordre.
        inputs: z
          .array(
            z.strictObject({
              id: z.string(),
              outcome: z.enum(['passed', 'failed', 'stopped', 'invalid', 'unvalidated']),
              durationSeconds: seconds(),
            }),
          )
          .refine((inputs) => inputs.every(({ id }, index) => id === freshInputId(index))),
      })
      .optional(),
    reviews: z.array(
      z
        .strictObject({
          name: z.string().regex(stepName()),
          // La dimension que `step.json` donne à la revue (O.3d) ; absente des revues qui n'en ont pas.
          dimension: reviewDimensionSchema().optional(),
          verdict: z.enum(['accept', 'request_changes', 'invalid']),
          findings: seconds(),
          // Le nombre de constats de chaque niveau d'un verdict valide, et combien citent un scénario que l'hôte a
          // rejoué rouge ; seulement pour une revue qui a une dimension.
          levels: z
            .strictObject({
              correctness: seconds(),
              rule: seconds(),
              contradiction: seconds(),
              proposal: seconds(),
            })
            .optional(),
          scenarios: seconds().optional(),
          // Combien de constats citent un scénario que l'hôte n'a pas rejoué, au-delà de `maxPerReview` ; absent quand
          // tous l'ont été.
          unplayed: seconds().min(1).optional(),
          // Le statut de chaque critère d'acceptation qu'un verdict valide a rendu (R2) ; absent sans critère.
          criteria: z
            .array(
              z.strictObject({
                id: z.string().regex(/^AC-\d{1,9}$/),
                status: z.enum(['met', 'unmet', 'not_established']),
              }),
            )
            .min(1)
            .optional(),
          // Le statut de chaque écart déclaré qu'un verdict valide a rendu ; absent sans écart déclaré.
          claims: z
            .array(
              z.strictObject({
                id: z.string(),
                status: z.enum(['verified', 'refuted', 'not_checked']),
              }),
            )
            .min(1)
            .optional(),
        })
        .refine(
          // Les comptes par niveau sont ceux des constats : leur somme est `findings`, et un scénario cité est celui
          // d'un constat. Ils vont avec la dimension, et seulement avec un verdict valide.
          ({ dimension, verdict, findings, levels, scenarios, unplayed = 0 }) =>
            levels === undefined
              ? scenarios === undefined &&
                unplayed <= (verdict === 'invalid' ? 0 : findings) &&
                (dimension === undefined || verdict === 'invalid')
              : dimension !== undefined &&
                verdict !== 'invalid' &&
                // Stryker disable next-line ConditionalExpression: équivalent: un compte absent rend `scenarios + unplayed <= findings` faux à la ligne suivante.
                scenarios !== undefined &&
                scenarios + unplayed <= findings &&
                Object.values(levels).reduce((sum, count) => sum + count, 0) === findings,
        ),
    ),
    outcome: z.enum(['passed', 'refused']),
    // Les fichiers gardés sous `state/steps/<run>/<étape>/`, par leur empreinte : la réflexion ne lit que ceux-là.
    // Absent des enregistrements publiés avant la base d'erreurs.
    kept: z
      .strictObject({
        run: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        files: z.record(z.string(), digest()),
      })
      .optional(),
    // La base d'erreurs lue avant toute session, par son empreinte, et les entrées que chaque phase a reçues.
    errors: z
      .strictObject({
        sha256: digest(),
        shown: z.strictObject({ scout: ids(), build: ids(), review: ids() }),
      })
      .optional(),
  });
  return record
    .refine(coherent)
    .refine(freshConsistent)
    .refine(
      (entry) =>
        entry.kept === undefined ||
        JSON.stringify(Object.keys(entry.kept.files).sort()) === JSON.stringify(keptFiles(entry)),
      { error: 'kept files differ from the reviews, checks and claims', path: ['kept'] },
    );
}

/**
 * Les jetons d'une session se tiennent : présents avec leur part ou absents avec elle, jamais pour une construction
 * OpenAI, un modèle chacun pour chaque modèle de `costByModel`, et la part est celle que les jetons donnent.
 */
function tokensConsistent(session: {
  provider?: 'anthropic' | 'openai' | undefined;
  costByModel: Readonly<Record<string, number>>;
  tokensByModel?: Readonly<Record<string, ModelTokens | null>> | undefined;
  cacheReadShare?: number | null | undefined;
}): boolean {
  const { provider, costByModel, tokensByModel, cacheReadShare: share } = session;
  if (tokensByModel === undefined) return share === undefined;
  return (
    provider !== 'openai' &&
    JSON.stringify(Object.keys(tokensByModel).sort()) === JSON.stringify(Object.keys(costByModel).sort()) &&
    share === cacheReadShare(tokensByModel)
  );
}

/**
 * Les entrées inventées d'un enregistrement se tiennent : une configuration changée n'a rien reçu, une sortie reçue a
 * au moins une entrée et une sortie non reçue aucune, les raisons sont exactement celles que `freshReasons` déduit, et une étape `passed` n'en a aucune.
 */
function freshConsistent({ freshInputs, outcome }: { freshInputs?: FreshRecord; outcome: string }): boolean {
  if (freshInputs === undefined) return true;
  const { runnerChanged, received, reasons, inputs } = freshInputs;
  const outcomes = inputs.map((input) => input.outcome);
  return (
    !(runnerChanged && received) &&
    received === inputs.length > 0 &&
    JSON.stringify(reasons) === JSON.stringify(freshReasons({ runnerChanged, received, outcomes })) &&
    (outcome !== 'passed' || reasons.length === 0)
  );
}

interface FreshRecord {
  runnerChanged: boolean;
  received: boolean;
  reasons: readonly string[];
  inputs: readonly { outcome: FreshInputOutcome }[];
}

/** Les champs que `coherent` lit, typés sans passer par le schéma qui l'appelle. */
interface Coherence {
  readonly claims?:
    { readonly valid: boolean; readonly given: readonly { readonly id: string }[] } | undefined;
  readonly checks: readonly { readonly passed: boolean }[];
  readonly reviews: readonly {
    readonly verdict: 'accept' | 'request_changes' | 'invalid';
    readonly criteria?: readonly { readonly id: string; readonly status: string }[] | undefined;
    readonly claims?: readonly { readonly id: string; readonly status: string }[] | undefined;
  }[];
  readonly outcome: 'passed' | 'refused';
}

/** Les identifiants d'une liste de statuts, en une chaîne comparable ; une liste absente est vide. */
const idsOf = (statuses: readonly { id: string }[] | undefined): string =>
  JSON.stringify((statuses ?? []).map(({ id }) => id));

/**
 * Ce que l'enregistrement doit dire de lui-même, que les schémas de ses champs ne voient pas.
 *
 * - Les revendications sont exactement CL-1, CL-2… dans l'ordre (cette règle seule dit ce qu'est leur identifiant) ;
 *   un bloc refusé n'en donne aucune.
 * - Un verdict invalide ne rend aucun statut. Un verdict valide rend un statut pour chaque revendication donnée, et
 *   tous les verdicts valides couvrent les mêmes critères : un statut retiré à la main se voit.
 * - Une étape qui passe n'a que des contrôles passés, des verdicts `accept`, des critères `met` et des revendications
 *   `verified`, et une revendication donnée n'y passe jamais sans revue.
 */
function coherent({ claims, checks, reviews, outcome }: Coherence): boolean {
  const given = claims?.given ?? [];
  const judged = reviews.filter((review) => review.verdict !== 'invalid');
  return (
    (claims?.valid !== false || given.length === 0) &&
    given.every(({ id }, index) => id === `CL-${index + 1}`) &&
    reviews.every(
      (review) =>
        review.verdict !== 'invalid' || (review.claims === undefined && review.criteria === undefined),
    ) &&
    judged.every((review) => idsOf(review.claims) === idsOf(given)) &&
    new Set(judged.map((review) => idsOf(review.criteria))).size <= 1 &&
    (outcome === 'refused' ||
      (checks.every((check) => check.passed) &&
        (given.length === 0 || reviews.length > 0) &&
        reviews.every(
          (review) =>
            review.verdict === 'accept' &&
            (review.criteria ?? []).every(({ status }) => status === 'met') &&
            (review.claims ?? []).every(({ status }) => status === 'verified'),
        )))
  );
}
export type StepRecord = z.infer<ReturnType<typeof stepRecordSchema>>;

/**
 * Le coût par modèle tel que l'enregistrement le garde : une clé du flux d'une session n'est gardée que si elle passe
 * l'expression des noms de modèles ; le coût de toute autre est ajouté sous `other`. Les clés sont triées.
 */
export function publicCosts(costs: Readonly<Record<string, number>>): Record<string, number> {
  const kept = new Map<string, number>();
  for (const [name, cost] of Object.entries(costs)) {
    const key = modelName().test(name) ? name : 'other';
    kept.set(key, (kept.get(key) ?? 0) + cost);
  }
  // Les clés viennent de la Map : chacune y a sa somme.
  return Object.fromEntries([...kept.keys()].sort().map((key) => [key, kept.get(key) as number]));
}

/**
 * Les jetons par modèle tels que l'enregistrement les garde, sous les clés de `publicCosts` : ceux d'une clé écartée sont
 * ajoutés sous `other`, et un modèle aux jetons inconnus rend inconnus ceux de sa clé. Les clés sont triées.
 */
export function publicTokens(
  tokens: Readonly<Record<string, ModelTokens | null>>,
): Record<string, ModelTokens | null> {
  const kept = new Map<string, ModelTokens | null>();
  for (const [name, own] of Object.entries(tokens)) {
    const key = modelName().test(name) ? name : 'other';
    const sum = kept.has(key) ? (kept.get(key) as ModelTokens | null) : zeroTokens();
    kept.set(
      key,
      sum === null || own === null
        ? null
        : {
            input: sum.input + own.input,
            cacheCreation: sum.cacheCreation + own.cacheCreation,
            cacheRead: sum.cacheRead + own.cacheRead,
            output: sum.output + own.output,
          },
    );
  }
  return Object.fromEntries([...kept.keys()].sort().map((key) => [key, kept.get(key) as ModelTokens | null]));
}

const zeroTokens = (): ModelTokens => ({ input: 0, cacheCreation: 0, cacheRead: 0, output: 0 });

/** Ce qu'une session a laissé de mesurable. */
export interface RecordedSession {
  role: 'scout' | 'build' | 'fresh' | 'review';
  provider?: 'anthropic' | 'openai';
  client?: { version: string; sha256: string };
  usage?: { inputTokens: number | null; outputTokens: number | null };
  responses?: readonly import('./responses-proxy.js').ResponseReceipt[];
  /** Absent pour la construction. */
  name?: string | undefined;
  config: Pick<StepFile['build'], 'model' | 'effort'>;
  completed: boolean;
  exitCode: number;
  stopped: boolean;
  durationSeconds: number;
  /** `null` quand le flux de la session n'a pas donné de résultat (`sessionCost`). */
  costUsd: number | null;
  costByModel: Readonly<Record<string, number>>;
  /** Les jetons de chaque modèle (`measure.ts`) ; non enregistrés pour une construction OpenAI. */
  tokensByModel?: Readonly<Record<string, ModelTokens | null>>;
}

export interface RecordParts {
  step: string;
  admission_sha256?: string;
  /** Le texte du rapport de l'étape, `report.md`, dont l'enregistrement garde l'empreinte. */
  report?: string;
  startedAt: Date;
  tree: TreeFingerprint;
  /** Le texte lu au départ de chaque fichier d'entrée, par nom de fichier. */
  inputs: Readonly<Record<string, string>>;
  tickets?: StepFile['tickets'];
  checked_tree?: string;
  work?: StepRecord['work'];
  claims?: StepRecord['claims'];
  /** Le commit de la destination et l'empreinte de sa politique de revue, `"none"` sans politique. */
  reviewPolicy?: StepRecord['reviewPolicy'];
  /** Les skills de la cible : `"none"`, ou le commit de la destination et l'empreinte de chacune. */
  targetSkills?: StepRecord['targetSkills'];
  /** Le texte de chaque fichier du lanceur, par chemin relatif à `packages/sandbox`. */
  launcher: Readonly<Record<string, string>>;
  sessions: readonly RecordedSession[];
  /** Les sessions que les pauses de la passe ont coupées (`cutSession`), après toutes les autres. */
  cut?: StepRecord['sessions'];
  checks: readonly { name: string; passed: boolean; stopped: boolean; durationSeconds: number }[];
  freshInputs?: StepRecord['freshInputs'];
  reviews: StepRecord['reviews'];
  outcome: StepRecord['outcome'];
  /** Le texte de chaque fichier gardé, par nom, et le run qui les garde. */
  kept?: { run: string; files: Readonly<Record<string, string>> };
  /** Le texte de la base lue, et les identifiants des entrées données à chaque phase. */
  errors?: { text: string; shown: { scout: string[]; build: string[]; review: string[] } };
}

function digests(texts: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(texts).map(([file, text]) => [file, sha256(text)]));
}

/** Une session telle que l'enregistrement la garde. */
function publicSession(session: RecordedSession): StepRecord['sessions'][number] {
  return {
    role: session.role,
    ...(session.provider ? { provider: session.provider } : {}),
    ...(session.client
      ? {
          client: session.client,
          usage: session.usage,
          responses: session.responses?.slice(),
        }
      : {}),
    name: session.name,
    model: session.config.model,
    effort: session.config.effort,
    completed: session.completed,
    exitCode: session.exitCode,
    stopped: session.stopped,
    durationSeconds: session.durationSeconds,
    costUsd: session.provider === 'openai' ? null : session.costUsd,
    costByModel: publicCosts(session.costByModel),
    ...(session.provider !== 'openai' && session.tokensByModel !== undefined
      ? sessionTokens(session.tokensByModel)
      : {}),
  };
}

/** Une session que la pause `cut` a coupée, telle que l'enregistrement la garde. */
export const cutSession = (session: RecordedSession, cut: PauseCode): StepRecord['sessions'][number] => ({
  ...publicSession(session),
  cut,
});

export function buildRecord(parts: RecordParts): StepRecord {
  return {
    step: parts.step,
    startedAt: parts.startedAt.toISOString(),
    tree: parts.tree,
    ...(parts.admission_sha256 ? { admission_sha256: parts.admission_sha256 } : {}),
    ...(parts.report === undefined ? {} : { report_sha256: sha256(parts.report) }),
    inputs: digests(parts.inputs),
    ...(parts.tickets ? { tickets: parts.tickets } : {}),
    ...(parts.checked_tree === undefined ? {} : { checked_tree: parts.checked_tree }),
    ...(parts.work === undefined ? {} : { work: parts.work }),
    ...(parts.claims ? { claims: parts.claims } : {}),
    ...(parts.reviewPolicy ? { reviewPolicy: parts.reviewPolicy } : {}),
    ...(parts.targetSkills ? { targetSkills: parts.targetSkills } : {}),
    launcher: digests(parts.launcher),
    sessions: [...parts.sessions.map(publicSession), ...(parts.cut ?? [])],
    checks: parts.checks.map(({ name, passed, stopped, durationSeconds }) => ({
      name,
      passed,
      stopped,
      durationSeconds,
    })),
    ...(parts.freshInputs ? { freshInputs: parts.freshInputs } : {}),
    reviews: parts.reviews,
    outcome: parts.outcome,
    ...(parts.kept ? { kept: { run: parts.kept.run, files: sortedDigests(parts.kept.files) } } : {}),
    ...(parts.errors ? { errors: { sha256: sha256(parts.errors.text), shown: parts.errors.shown } } : {}),
  };
}

/** Les jetons publics d'une session et la part de son invite lue du cache. */
function sessionTokens(tokens: Readonly<Record<string, ModelTokens | null>>) {
  const tokensByModel = publicTokens(tokens);
  return { tokensByModel, cacheReadShare: cacheReadShare(tokensByModel) };
}

/** Les empreintes des textes, les noms triés. */
function sortedDigests(texts: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.keys(texts)
      .sort()
      .map((file) => [file, sha256(texts[file]!)]),
  );
}
