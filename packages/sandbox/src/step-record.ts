// `record.json`, l'enregistrement d'une étape (docs/design/orchestration-fable-5-2.md, §14, « Étape 1, les consignes
// d'étape dans le dépôt ») : écrit par l'hôte seul, il ne porte aucun texte de session, seulement des nombres, des
// noms pris du fichier descriptif, des valeurs de listes fermées et des empreintes.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ticketsSchema } from '@architect-os/contracts';
import { codexModelSchema, type StepFile } from './step-file.js';
import type { TreeFingerprint } from './tree-fingerprint.js';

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

/** Les fichiers gardés qu'un enregistrement doit hacher : un verdict par revue, un résultat par contrôle joué. */
export function keptFiles(record: {
  reviews: readonly { name: string }[];
  checks: readonly { name: string }[];
}): string[] {
  return [
    ...record.reviews.map(({ name }) => `review.${name}.verdict.json`),
    ...record.checks.map(({ name }) => `check.${name}.json`),
  ].sort();
}

export function stepRecordSchema() {
  const commit = () => z.string().regex(/^[0-9a-f]{40}$/);
  const digest = () => z.string().regex(/^[0-9a-f]{64}$/);
  const seconds = () => z.number().int().min(0);
  const ids = () => z.array(z.string().regex(/^E-\d{4}$/)).max(6);
  return z
    .strictObject({
      step: z.string().regex(stepName()),
      startedAt: z.iso.datetime(),
      tree: z.strictObject({ commit: commit(), tree: commit(), clean: z.boolean() }),
      inputs: keyed(/^(brief\.md|step\.json|scout\.[a-z][a-z0-9-]{0,31}\.md)$/, digest()),
      tickets: ticketsSchema().optional(),
      admission_sha256: digest().optional(),
      launcher: keyed(/^(?!.*\.\.)[a-z0-9][a-z0-9./-]*$/, digest()),
      sessions: z.array(
        z
          .strictObject({
            role: z.enum(['scout', 'build', 'review']),
            provider: z.enum(['anthropic', 'openai']).optional(),
            client: z.strictObject({ version: z.string().min(1), sha256: digest() }).optional(),
            usage: z
              .strictObject({ inputTokens: seconds().nullable(), outputTokens: seconds().nullable() })
              .optional(),
            responses: z
              .array(
                z.strictObject({
                  model: codexModelSchema,
                  request: z.int().positive(),
                  terminal: z.enum(['completed', 'failed', 'incomplete', 'interrupted']),
                  inputTokens: seconds().nullable(),
                  outputTokens: seconds().nullable(),
                }),
              )
              .optional(),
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
          })
          .refine((session) => {
            if (session.provider !== 'openai')
              return session.costUsd !== null && !session.client && !session.usage && !session.responses;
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
          }),
      ),
      checks: z.array(
        z.strictObject({
          name: z.string().regex(stepName()),
          passed: z.boolean(),
          stopped: z.boolean(),
          durationSeconds: seconds(),
        }),
      ),
      reviews: z.array(
        z.strictObject({
          name: z.string().regex(stepName()),
          verdict: z.enum(['accept', 'request_changes', 'invalid']),
          findings: seconds(),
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
        }),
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
    })
    .refine(
      (record) =>
        record.kept === undefined ||
        JSON.stringify(Object.keys(record.kept.files).sort()) === JSON.stringify(keptFiles(record)),
      { error: 'kept files differ from the reviews and checks', path: ['kept'] },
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

/** Ce qu'une session a laissé de mesurable. */
export interface RecordedSession {
  role: 'scout' | 'build' | 'review';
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
  costUsd: number;
  costByModel: Readonly<Record<string, number>>;
}

export interface RecordParts {
  step: string;
  admission_sha256?: string;
  startedAt: Date;
  tree: TreeFingerprint;
  /** Le texte lu au départ de chaque fichier d'entrée, par nom de fichier. */
  inputs: Readonly<Record<string, string>>;
  tickets?: StepFile['tickets'];
  /** Le texte de chaque fichier du lanceur, par chemin relatif à `packages/sandbox`. */
  launcher: Readonly<Record<string, string>>;
  sessions: readonly RecordedSession[];
  checks: readonly { name: string; passed: boolean; stopped: boolean; durationSeconds: number }[];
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

export function buildRecord(parts: RecordParts): StepRecord {
  return {
    step: parts.step,
    startedAt: parts.startedAt.toISOString(),
    tree: parts.tree,
    ...(parts.admission_sha256 ? { admission_sha256: parts.admission_sha256 } : {}),
    inputs: digests(parts.inputs),
    ...(parts.tickets ? { tickets: parts.tickets } : {}),
    launcher: digests(parts.launcher),
    sessions: parts.sessions.map((session) => ({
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
    })),
    checks: parts.checks.map(({ name, passed, stopped, durationSeconds }) => ({
      name,
      passed,
      stopped,
      durationSeconds,
    })),
    reviews: parts.reviews,
    outcome: parts.outcome,
    ...(parts.kept ? { kept: { run: parts.kept.run, files: sortedDigests(parts.kept.files) } } : {}),
    ...(parts.errors ? { errors: { sha256: sha256(parts.errors.text), shown: parts.errors.shown } } : {}),
  };
}

/** Les empreintes des textes, les noms triés. */
function sortedDigests(texts: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.keys(texts)
      .sort()
      .map((file) => [file, sha256(texts[file]!)]),
  );
}
