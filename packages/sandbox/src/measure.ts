import { z } from 'zod';

export interface SessionMeasure {
  /**
   * Le flux a-t-il donné un événement `result` lisible ? Sans lui (une session tuée à sa limite, un flux coupé), les
   * coûts et les jetons valent 0 ici, mais ils sont inconnus : `sessionCost` le dit.
   */
  resultRead: boolean;
  completed: boolean;
  answers: number;
  turns: number;
  durationSeconds: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheReadPerAnswer: number;
  models: string[];
  /** Pour chaque modèle de `modelUsage`, son `costUSD`. */
  costByModel: Record<string, number>;
  /**
   * Pour chaque modèle de `modelUsage`, ses jetons d'entrée non lus du cache, écrits au cache, lus du cache et de
   * sortie ; `null` quand l'entrée du modèle ne les porte pas tous : inconnus, jamais zéro.
   */
  tokensByModel: Record<string, ModelTokens | null>;
  permissionDenials: number;
  /** Les lignes non vides du flux qui ne sont pas du JSON (une ligne coupée par la mort de la session en est une). */
  ignoredLines: number;
  report: string;
  /** Absent d'une session sans schéma de réponse : la construction, dont l'événement `result` n'en porte pas. */
  structuredOutput?: unknown;
}

/** La forme d'une mesure gardée, relue telle quelle après une pause (`paused-pass.ts`). */
export const sessionMeasureSchema = (): z.ZodType<SessionMeasure> =>
  z.strictObject({
    resultRead: z.boolean(),
    completed: z.boolean(),
    answers: z.number(),
    turns: z.number(),
    durationSeconds: z.number(),
    costUsd: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cacheReadTokens: z.number(),
    cacheWriteTokens: z.number(),
    cacheReadPerAnswer: z.number(),
    models: z.array(z.string()),
    costByModel: z.record(z.string(), z.number()),
    tokensByModel: z.record(
      z.string(),
      z
        .strictObject({
          input: z.number(),
          cacheCreation: z.number(),
          cacheRead: z.number(),
          output: z.number(),
        })
        .nullable(),
    ),
    permissionDenials: z.number(),
    ignoredLines: z.number(),
    report: z.string(),
    // JSON n'écrit pas une clé `undefined` : la mesure gardée d'une construction se relit sans elle.
    structuredOutput: z.unknown().optional(),
  });

/** Les jetons d'un modèle : l'invite se partage entre `input`, `cacheCreation` et `cacheRead`. */
export interface ModelTokens {
  input: number;
  cacheCreation: number;
  cacheRead: number;
  output: number;
}

/**
 * Les jetons d'une entrée de `modelUsage`, lus des champs `inputTokens`, `cacheCreationInputTokens`,
 * `cacheReadInputTokens` et `outputTokens` du type `ModelUsage` (`node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`,
 * SDK 0.3.326 : « Per-model totals for every model call made through the query pipeline »). Le `usage` du même
 * événement n'est pas lu : le même fichier le dit « MAIN AGENT LOOP ONLY ».
 */
const modelTokensSchema = () =>
  z
    .object({
      inputTokens: z.int().nonnegative(),
      cacheCreationInputTokens: z.int().nonnegative(),
      cacheReadInputTokens: z.int().nonnegative(),
      outputTokens: z.int().nonnegative(),
    })
    .transform((usage): ModelTokens => ({
      input: usage.inputTokens,
      cacheCreation: usage.cacheCreationInputTokens,
      cacheRead: usage.cacheReadInputTokens,
      output: usage.outputTokens,
    }));

/**
 * `modelUsage` : un objet dont chaque clé est un nom de modèle, venu du flux de la session. Il est lu en paires, et non
 * par `z.record` : la bibliothèque écarte sans rien dire une clé `__proto__`, et le coût d'un tel nom doit rester
 * compté. Ce qui n'est pas un objet (rien, une liste, un nombre) n'a pas de paires : le résultat n'en est pas un.
 */
function modelCosts() {
  return z.preprocess(
    (raw) =>
      typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw) : undefined,
    // Les jetons sont gardés tels quels, lus plus bas : leur absence rend les jetons inconnus, pas le résultat.
    z.array(z.tuple([z.string(), z.looseObject({ costUSD: z.number() })])),
  );
}

// Seuls les champs lus sont déclarés ; les autres sont tolérés. Les schémas sont construits dans des fonctions : un
// littéral au niveau du module ferait rejouer toute la suite pour chacun de ses mutants (Stryker).
const resultEventSchema = () =>
  z.object({
    type: z.literal('result'),
    subtype: z.string(),
    is_error: z.boolean(),
    num_turns: z.number(),
    duration_ms: z.number(),
    total_cost_usd: z.number(),
    result: z.string(),
    permission_denials: z.array(z.unknown()),
    usage: z.object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_read_input_tokens: z.number(),
      cache_creation_input_tokens: z.number(),
    }),
    modelUsage: modelCosts(),
    structured_output: z.unknown().optional(),
  });

const assistantEventSchema = () =>
  z.object({
    type: z.literal('assistant'),
    message: z.object({ id: z.string() }),
  });

/** Les valeurs JSON du flux, et le nombre de lignes non vides qui n'en sont pas : elles sont ignorées. */
export function streamEvents(stream: string): { values: unknown[]; ignoredLines: number } {
  const lines = stream.split('\n').filter((line) => line !== '');
  const values: unknown[] = [];
  for (const line of lines) {
    try {
      values.push(JSON.parse(line) as unknown);
    } catch {
      // Une ligne qui n'est pas du JSON ne donne pas de valeur : elle est comptée par différence, plus bas.
    }
  }
  // Par différence : toute ligne non vide donne une valeur ou est ignorée, donc une valeur en trop se voit ici.
  return { values, ignoredLines: lines.length - values.length };
}

/** Le nombre de réponses du modèle : les identifiants distincts des messages `assistant` du flux. */
function answerCount(events: readonly unknown[]): number {
  const ids = new Set<string>();
  const assistantEvent = assistantEventSchema();
  for (const event of events) {
    const assistant = assistantEvent.safeParse(event);
    if (assistant.success) ids.add(assistant.data.message.id);
  }
  return ids.size;
}

/** Les mesures d'un flux sans événement `result` lisible : rien n'y est lu que les réponses et les lignes ignorées. */
function unreadMeasure(answers: number, ignoredLines: number): SessionMeasure {
  return {
    resultRead: false,
    completed: false,
    answers,
    turns: 0,
    durationSeconds: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheReadPerAnswer: 0,
    models: [],
    costByModel: {},
    tokensByModel: {},
    permissionDenials: 0,
    ignoredLines,
    report: '',
    structuredOutput: undefined,
  };
}

/** Les mesures d'une session `claude -p --verbose --output-format stream-json`. */
export function measureSession(stream: string): SessionMeasure {
  const { values: all, ignoredLines } = streamEvents(stream);
  const answers = answerCount(all);
  const resultEvent = resultEventSchema();
  const result = all.map((event) => resultEvent.safeParse(event)).find((parsed) => parsed.success)?.data;
  if (result === undefined) return unreadMeasure(answers, ignoredLines);
  // Par une Map, jamais par un accès à une clé de l'objet : un nom de modèle vient du flux de la session.
  const costs = new Map(result.modelUsage.map(([model, usage]) => [model, usage.costUSD]));
  const tokenSchema = modelTokensSchema();
  const tokens = new Map(
    result.modelUsage.map(([model, usage]) => [model, tokenSchema.safeParse(usage).data ?? null]),
  );
  const models = [...costs.keys()].sort();
  return {
    resultRead: true,
    completed: result.subtype === 'success' && !result.is_error,
    answers,
    turns: result.num_turns,
    durationSeconds: Math.round(result.duration_ms / 1000),
    costUsd: result.total_cost_usd,
    inputTokens: result.usage.input_tokens,
    outputTokens: result.usage.output_tokens,
    cacheReadTokens: result.usage.cache_read_input_tokens,
    cacheWriteTokens: result.usage.cache_creation_input_tokens,
    cacheReadPerAnswer: answers === 0 ? 0 : Math.round(result.usage.cache_read_input_tokens / answers),
    models,
    costByModel: Object.fromEntries(models.map((model) => [model, costs.get(model) as number])),
    tokensByModel: Object.fromEntries(
      models.map((model) => [model, tokens.get(model) as ModelTokens | null]),
    ),
    permissionDenials: result.permission_denials.length,
    ignoredLines,
    report: result.result,
    structuredOutput: result.structured_output,
  };
}

/**
 * La part de l'invite lue du cache : `cacheRead / (input + cacheCreation + cacheRead)`, sommés sur les modèles. `null`
 * quand les jetons d'un modèle sont inconnus, ou quand l'invite est vide : une part sans dénominateur n'existe pas.
 */
export function cacheReadShare(tokensByModel: Readonly<Record<string, ModelTokens | null>>): number | null {
  let read = 0;
  let prompt = 0;
  for (const tokens of Object.values(tokensByModel)) {
    if (tokens === null) return null;
    read += tokens.cacheRead;
    prompt += tokens.input + tokens.cacheCreation + tokens.cacheRead;
  }
  return prompt === 0 ? null : read / prompt;
}

/** Le coût d'une session en dollars, `null` quand son flux n'a pas donné de résultat : inconnu, jamais zéro. */
export const sessionCost = ({
  resultRead,
  costUsd,
}: Pick<SessionMeasure, 'resultRead' | 'costUsd'>): number | null => (resultRead ? costUsd : null);

/** Une somme de coûts où un coût inconnu rend le total inconnu, jamais nul. */
export function totalCost(costs: readonly (number | null)[]): number | null {
  let total = 0;
  for (const cost of costs) {
    if (cost === null) return null;
    total += cost;
  }
  return total;
}
