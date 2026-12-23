// Jusqu'où une passe refusée est allée, et les faits qui arrêtent les relances (journal §427). Les relances d'une étape
// refusée n'ont pas de nombre fixé d'avance : elles continuent tant que chaque passe fait mieux que la meilleure d'avant.
// L'hôte mesure une passe par deux entiers : combien des pas de `step.json` ont passé (la construction, chaque contrôle,
// les entrées inventées, chaque revue), puis combien de refus distincts restent ouverts là où elle s'est arrêtée. Une
// passe fait mieux si plus de pas ont passé, ou autant avec strictement moins de refus ouverts. Ce que ces faits décident
// est prouvé (`afterRefusal`, proved-decisions.ts) : ici, seulement les faits, sans fichier ni processus.
//
// Pourquoi la suite s'arrête, quoi qu'écrivent les sessions : la meilleure paire s'améliore strictement à chaque
// relance, dans l'ordre lexicographique. Le premier entier est borné par `step.json`, que l'opérateur a approuvé ; à
// premier entier égal, le second décroît dans les entiers naturels. Une suite infinie de relances n'existe donc pas, et
// leur nombre suit la taille du travail refusé. Aucun texte n'entre dans la mesure : ni la sortie d'un contrôle, ni la
// citation ou les mots d'un relecteur. Un refus n'est nommé que par des faits que l'hôte tient.
import type { GivenClaim } from './build-claims.js';
import { totalCost } from './measure.js';
import type { RefusedFacts } from './proved-decisions.js';
import type { ReviewVerdict } from './review-verdict.js';
import type { StepFile } from './step-file.js';
import type { StepRecord } from './step-record.js';

/** Ce qu'une passe refusée a atteint. */
export interface Reached {
  /** Combien des pas de `step.json` ont passé. */
  readonly stage: number;
  /** Combien de refus distincts restent ouverts. */
  readonly open: number;
}

/** Combien de refus distincts, chacun par les faits qui l'identifient. */
const distinct = (refusals: readonly (readonly string[])[]): number =>
  new Set(refusals.map((facts) => JSON.stringify(facts))).size;

/** Combien de refus une revue qui bloque laisse ouverts ; au moins un, un verdict sans détail en étant un. */
export function leftOpen(
  verdict: ReviewVerdict | { invalid: string },
  claims: readonly GivenClaim[],
): number {
  if ('invalid' in verdict) return 1;
  const findings = verdict.findings.filter(({ level }) => level !== 'proposal');
  const criteria = verdict.criteria.filter(({ status }) => status !== 'met');
  // Ce qui nomme l'écart est l'élément du brief dont il s'éloigne : deux écarts au même élément n'en font qu'un.
  const departures = verdict.claims
    .filter(({ status }) => status !== 'verified')
    .map(({ id, status }) => [status, claims.find((claim) => claim.id === id)!.brief_item]);
  const named =
    distinct(findings.map(({ level, file }) => [level, file])) + criteria.length + distinct(departures);
  return named || 1;
}

/**
 * La mesure d'une passe refusée. `blocking` est le nombre de ses revues qui bloquent : elles jouent ensemble, une fois
 * tout le reste passé. Les contrôles s'arrêtent au premier qui ne passe pas, seul refus de sa passe. `open` est le
 * nombre de refus ouverts de la construction, des contrôles et des revues.
 */
export function reached(
  { sessions, checks, freshInputs, reviews }: StepRecord,
  blocking: number,
  open: number,
): Reached {
  const built = sessions.some(({ role, completed }) => role === 'build' && completed);
  const steps = [
    built,
    ...checks.map(({ passed }) => passed),
    freshInputs?.reasons.length === 0,
    ...reviews.map(() => true),
  ];
  return { stage: steps.filter(Boolean).length - blocking, open };
}

const better = (one: Reached, other: Reached): boolean =>
  one.stage > other.stage || (one.stage === other.stage && one.open < other.open);

/** Le coût connu d'une passe en dollars ; `null` si celui d'une de ses sessions est inconnu. */
export const passCost = ({ sessions }: Pick<StepRecord, 'sessions'>): number | null =>
  totalCost(sessions.map(({ costUsd }) => costUsd));

/**
 * Les faits d'une passe refusée : `now` ce qu'elle a atteint, `earlier` les passes refusées avant elle, `cost` le sien. Une
 * construction qui n'a rien changé n'avance pas, même si ses relecteurs ont dit moins cette fois. Un coût inconnu ne
 * compte pas pour zéro : avec une limite de coût, il arrête la suite.
 */
export function refusedFacts(
  { work }: Pick<StepRecord, 'work'>,
  now: Reached,
  earlier: readonly (Reached & { readonly cost_usd: number | null })[],
  cost: number | null,
  limits: StepFile['relaunch'],
): RefusedFacts {
  const maxCost = limits?.maxCostUsd;
  const spent = totalCost([...earlier.map(({ cost_usd }) => cost_usd), cost]);
  return {
    first: earlier.length === 0,
    changed: work?.after !== work?.before,
    better: earlier.every((past) => better(now, past)),
    passesSpent: limits?.maxPasses !== undefined && earlier.length + 1 >= limits.maxPasses,
    costUnknown: maxCost !== undefined && spent === null,
    costSpent: (spent ?? 0) >= (maxCost ?? Infinity),
  };
}
