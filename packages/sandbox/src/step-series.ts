// Le coût d'une étape acceptée (docs/design/orchestration-fable-5-2.md, §14 ; journal §141) : une étape refusée repart
// par `npm run step:next`, qui écrit dans le `step.json` de la passe suivante l'étape qu'elle suit et l'empreinte de son
// `record.json` (`pass`). Une série est une première passe et les passes liées qui la suivent ; elle est acceptée quand
// sa dernière passe est passée. Son coût est la somme de chaque session de chaque passe, et de chaque réflexion faite sur
// l'une d'elles (`reflection/errors.json`, `provenance`). Un coût inconnu (`null`) rend la somme inconnue, jamais nulle.
// Rien ici ne lit de fichier : `step-cost-tool.ts` lit, ce module compte.
import { cacheReadShare, totalCost as sum, type ModelTokens } from './measure.js';
import type { StepRecord } from './step-record.js';

/** Une passe publiée : son nom, le `pass` de son `step.json`, l'empreinte de son `record.json` et ce qu'il porte. */
export interface PublishedPass {
  readonly name: string;
  readonly pass?:
    { readonly number: number; readonly after: string; readonly record_sha256: string } | undefined;
  readonly recordSha256: string;
  readonly record: Pick<StepRecord, 'outcome' | 'sessions'>;
}

/** Une réflexion enregistrée : l'étape réfléchie et son coût (`provenance` de la base d'erreurs). */
export interface ReflectionCost {
  readonly step: string;
  readonly costUsd: number | null;
}

/** Ce qu'une série a coûté. */
export interface SeriesCost {
  /** Les passes, dans l'ordre. */
  readonly steps: string[];
  readonly outcome: 'accepted' | 'open';
  /** Chaque session de chaque passe, puis chaque réflexion ; `null` si l'un de ces coûts est inconnu. */
  readonly costUsd: number | null;
  /** Les jetons de toutes les sessions, sommés ; `null` si ceux d'une session sont inconnus. */
  readonly tokens: ModelTokens | null;
  readonly cacheReadShare: number | null;
}

/** Le registre des coûts : chaque série, puis les sommes. */
export interface CostRegister {
  readonly records: number;
  readonly series: SeriesCost[];
  /** Les séries acceptées : leur nombre, leur coût total et le coût par étape acceptée. */
  readonly accepted: {
    readonly count: number;
    readonly costUsd: number | null;
    readonly perStep: number | null;
  };
  /** Les séries dont la dernière passe est refusée, sans passe après elle : leur coût n'est attribué à aucune étape acceptée. */
  readonly open: { readonly count: number; readonly costUsd: number | null };
  /**
   * Tout le coût enregistré, séries ouvertes comprises, par étape acceptée : le rapport pré-enregistré au journal §129.
   * Une passe passée termine sa série (`STEP_COST_PASS_AFTER_PASSED`) : les étapes acceptées sont les enregistrements passés.
   */
  readonly allPerAccepted: number | null;
}

export type CostRefusal =
  | 'STEP_COST_PASS_UNLINKED'
  | 'STEP_COST_PASS_MISMATCH'
  | 'STEP_COST_PASS_AFTER_PASSED'
  | 'STEP_COST_PASS_NUMBER'
  | 'STEP_COST_PASS_FORK'
  | 'STEP_COST_REFLECTION_UNLINKED';

export type CostResult =
  | { readonly ok: true; readonly register: CostRegister }
  | { readonly ok: false; readonly code: CostRefusal; readonly step: string };

/** Un quotient sans dénominateur nul : `null` sans enregistrement ou sans somme connue. */
const per = (total: number | null, count: number): number | null =>
  total === null || count === 0 ? null : total / count;

/** Les jetons d'une session, sommés sur ses modèles ; `null` si elle n'en porte pas ou si ceux d'un modèle manquent. */
function sessionTokens(session: StepRecord['sessions'][number]): ModelTokens | null {
  if (session.tokensByModel === undefined) return null;
  return addTokens(Object.values(session.tokensByModel));
}

function addTokens(all: readonly (ModelTokens | null)[]): ModelTokens | null {
  const total: ModelTokens = { input: 0, cacheCreation: 0, cacheRead: 0, output: 0 };
  for (const tokens of all) {
    if (tokens === null) return null;
    total.input += tokens.input;
    total.cacheCreation += tokens.cacheCreation;
    total.cacheRead += tokens.cacheRead;
    total.output += tokens.output;
  }
  return total;
}

/**
 * Les liens des passes : la passe qui suit chaque étape refusée. Une passe liée doit suivre une étape publiée, refusée,
 * dont `record.json` a l'empreinte qu'elle cite et dont le numéro de passe précède le sien ; une étape n'a qu'une passe
 * après elle. Les numéros croissent d'un à chaque lien : une série ne peut pas boucler.
 */
function successors(
  passes: ReadonlyMap<string, PublishedPass>,
): Map<string, string> | { code: CostRefusal; step: string } {
  const next = new Map<string, string>();
  for (const { name, pass } of passes.values()) {
    if (pass === undefined) continue;
    const before = passes.get(pass.after);
    const refusal: CostRefusal | undefined =
      before === undefined
        ? 'STEP_COST_PASS_UNLINKED'
        : before.recordSha256 !== pass.record_sha256
          ? 'STEP_COST_PASS_MISMATCH'
          : before.record.outcome !== 'refused'
            ? 'STEP_COST_PASS_AFTER_PASSED'
            : (before.pass?.number ?? 1) + 1 !== pass.number
              ? 'STEP_COST_PASS_NUMBER'
              : next.has(pass.after)
                ? 'STEP_COST_PASS_FORK'
                : undefined;
    if (refusal !== undefined) return { code: refusal, step: name };
    next.set(pass.after, name);
  }
  return next;
}

/** Le registre des coûts des passes publiées, ou le refus nommé de la première passe mal liée. */
export function costRegister(
  published: readonly PublishedPass[],
  reflections: readonly ReflectionCost[],
): CostResult {
  // Par le nom de chaque passe, quel que soit l'ordre des dossiers : les séries et le premier refus en dépendent.
  const passes = new Map(
    // Stryker disable next-line EqualityOperator: équivalent: deux passes n'ont jamais le même nom (une clé de la Map, un dossier de steps/).
    [...published].sort((a, b) => (a.name < b.name ? -1 : 1)).map((pass) => [pass.name, pass]),
  );
  const next = successors(passes);
  if (!(next instanceof Map)) return { ok: false, ...next };
  const unlinked = reflections.find(({ step }) => !passes.has(step));
  if (unlinked !== undefined)
    return { ok: false, code: 'STEP_COST_REFLECTION_UNLINKED', step: unlinked.step };
  const heads = [...passes.values()].filter(({ pass }) => pass === undefined).map(({ name }) => name);
  const series = heads.map((head): SeriesCost => {
    const steps = [head];
    for (let after = next.get(head); after !== undefined; after = next.get(after)) steps.push(after);
    const sessions = steps.flatMap((step) => passes.get(step)!.record.sessions);
    const tokens = addTokens(sessions.map(sessionTokens));
    return {
      steps,
      outcome: passes.get(steps.at(-1)!)!.record.outcome === 'passed' ? 'accepted' : 'open',
      costUsd: sum([
        ...sessions.map(({ costUsd }) => costUsd),
        ...reflections.filter(({ step }) => steps.includes(step)).map(({ costUsd }) => costUsd),
      ]),
      tokens,
      cacheReadShare: tokens === null ? null : cacheReadShare({ all: tokens }),
    };
  });
  const accepted = series.filter(({ outcome }) => outcome === 'accepted');
  const open = series.filter(({ outcome }) => outcome === 'open');
  const acceptedCost = sum(accepted.map(({ costUsd }) => costUsd));
  return {
    ok: true,
    register: {
      records: published.length,
      series,
      accepted: {
        count: accepted.length,
        costUsd: acceptedCost,
        perStep: per(acceptedCost, accepted.length),
      },
      open: { count: open.length, costUsd: sum(open.map(({ costUsd }) => costUsd)) },
      allPerAccepted: per(sum(series.map(({ costUsd }) => costUsd)), accepted.length),
    },
  };
}
