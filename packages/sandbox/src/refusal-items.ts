// Jusqu'où une passe refusée est allée, et la règle qui arrête les relances (journal §427). Les relances d'une étape
// refusée n'ont pas de nombre fixé d'avance : elles continuent tant que chaque passe fait mieux que la meilleure d'avant.
// L'hôte mesure une passe par deux entiers : combien des pas de `step.json` ont passé (la construction, chaque contrôle,
// les entrées inventées, chaque revue), puis combien de refus distincts restent ouverts là où elle s'est arrêtée. Une
// passe fait mieux si plus de pas ont passé, ou autant avec strictement moins de refus ouverts. Ni fichier ni processus.
//
// Pourquoi la suite s'arrête, quoi qu'écrivent les sessions : la meilleure paire s'améliore strictement à chaque
// relance, dans l'ordre lexicographique. Le premier entier est borné par `step.json`, que l'opérateur a approuvé ; à
// premier entier égal, le second décroît dans les entiers naturels. Une suite infinie de relances n'existe donc pas, et
// leur nombre suit la taille du travail refusé. Aucun texte n'entre dans la mesure : ni la sortie d'un contrôle, ni la
// citation ou les mots d'un relecteur. Un refus n'est nommé que par des faits que l'hôte tient.
import type { GivenClaim } from './build-claims.js';
import { totalCost } from './measure.js';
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

/** Un refus, par ce qui l'identifie. */
const item = (...facts: readonly unknown[]): string => JSON.stringify(facts);

/** Un contrôle qui n'a pas passé : son nom et comment il a fini, jamais sa sortie. */
export function checkItem(
  name: string,
  { exitCode, stopped }: { exitCode: number | null; stopped: boolean },
): string {
  return item('check', name, exitCode, stopped);
}

/** Une construction qui n'a pas abouti. */
export function buildItem(): string {
  return item('build');
}

/** Ce qu'une revue qui bloque a refusé ; au moins une chose, un verdict sans détail en étant une. */
export function reviewItems(
  name: string,
  verdict: ReviewVerdict | { invalid: string },
  claims: readonly GivenClaim[],
): string[] {
  if ('invalid' in verdict) return [item('invalid', name)];
  const named = [
    ...verdict.findings
      .filter(({ level }) => level !== 'proposal')
      .map(({ level, file }) => item('finding', name, level, file)),
    ...verdict.criteria
      .filter(({ status }) => status !== 'met')
      .map(({ id, status }) => item('criterion', name, id, status)),
    ...verdict.claims
      .filter(({ status }) => status !== 'verified')
      .map(({ id, status }) => {
        // Ce qui nomme l'écart est l'élément du brief dont il s'éloigne : deux écarts au même élément n'en font qu'un.
        return item('claim', name, status, claims.find((claim) => claim.id === id)!.brief_item);
      }),
  ];
  return named.length === 0 ? [item('verdict', name)] : named;
}

/**
 * La mesure d'une passe refusée. `blocking` est le nombre de ses revues qui bloquent : elles jouent ensemble, une fois
 * tout le reste passé. Les contrôles s'arrêtent au premier qui ne passe pas.
 */
export function reached(
  { sessions, checks, freshInputs, reviews }: StepRecord,
  blocking: number,
  items: readonly string[],
): Reached {
  const built = sessions.some(({ role, completed }) => role === 'build' && completed);
  const steps = [
    ...(built ? ['build'] : []),
    ...checks.filter(({ passed }) => passed),
    ...(freshInputs?.reasons.length === 0 ? ['fresh'] : []),
  ];
  return { stage: steps.length + reviews.length - blocking, open: new Set(items).size };
}

const better = (one: Reached, other: Reached): boolean =>
  one.stage > other.stage || (one.stage === other.stage && one.open < other.open);

/**
 * La passe a-t-elle avancé ? `earlier` porte les passes refusées avant elle ; vide pour la première, que l'hôte renvoie
 * toujours : la construction n'a encore rien reçu de son refus. Une construction qui n'a rien changé n'avance pas, même
 * si ses relecteurs ont dit moins cette fois.
 */
export function advances(
  { work }: Pick<StepRecord, 'work'>,
  now: Reached,
  earlier: readonly Reached[],
): boolean {
  return earlier.length === 0 || (work?.after !== work?.before && earlier.every((past) => better(now, past)));
}

/** Le coût connu d'une passe en dollars ; `null` si celui d'une de ses sessions est inconnu. */
export const passCost = ({ sessions }: Pick<StepRecord, 'sessions'>): number | null =>
  totalCost(sessions.map(({ costUsd }) => costUsd));

/**
 * La limite que l'opérateur a mise aux relances dans `step.json` (`relaunch`), si la suite l'a atteinte ; `undefined`
 * sinon, et toujours sans limite. Un coût inconnu ne compte pas pour zéro : avec une limite de coût, il arrête la suite.
 */
export function relaunchLimit(
  limits: StepFile['relaunch'],
  costs: readonly (number | null)[],
): 'STEP_NEXT_PASS_LIMIT' | 'STEP_NEXT_COST_LIMIT' | 'STEP_NEXT_COST_UNKNOWN' | undefined {
  if (limits?.maxPasses !== undefined && costs.length >= limits.maxPasses) return 'STEP_NEXT_PASS_LIMIT';
  if (limits?.maxCostUsd === undefined) return undefined;
  const spent = totalCost(costs);
  if (spent === null) return 'STEP_NEXT_COST_UNKNOWN';
  return spent >= limits.maxCostUsd ? 'STEP_NEXT_COST_LIMIT' : undefined;
}
