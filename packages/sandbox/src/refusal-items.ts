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

/** Le coût connu d'une passe en dollars ; `null` si celui d'une de ses sessions est inconnu. */
export const passCost = ({ sessions }: Pick<StepRecord, 'sessions'>): number | null =>
  totalCost(sessions.map(({ costUsd }) => costUsd));

/** Ce qui décide si une passe refusée est suivie d'une autre, par oui ou par non. */
export interface RefusedFacts {
  /** C'est la première : la construction n'a encore rien reçu de son refus. */
  readonly first: boolean;
  /** La construction a changé quelque chose. */
  readonly changed: boolean;
  /** Elle fait mieux que chacune des passes d'avant. */
  readonly better: boolean;
  /** Les limites que l'opérateur a mises dans `step.json` (`relaunch`) ; toutes fausses sans limite. */
  readonly passesSpent: boolean;
  readonly costUnknown: boolean;
  readonly costSpent: boolean;
}

/**
 * Pourquoi rien ne suit une passe refusée, ou `undefined` : une autre part de son commit. La décision seule, sans mesure
 * ni lecture (journal 427). Une construction qui n'a rien changé n'avance pas, même si ses relecteurs ont dit moins cette
 * fois. Un coût inconnu ne compte pas pour zéro : avec une limite de coût, il arrête la suite.
 */
export function afterRefusal({
  first,
  changed,
  better,
  passesSpent,
  costUnknown,
  costSpent,
}: RefusedFacts):
  | 'STEP_NEXT_NO_PROGRESS'
  | 'STEP_NEXT_PASS_LIMIT'
  | 'STEP_NEXT_COST_UNKNOWN'
  | 'STEP_NEXT_COST_LIMIT'
  | undefined {
  if (!first && !(changed && better)) return 'STEP_NEXT_NO_PROGRESS';
  if (passesSpent) return 'STEP_NEXT_PASS_LIMIT';
  if (costUnknown) return 'STEP_NEXT_COST_UNKNOWN';
  return costSpent ? 'STEP_NEXT_COST_LIMIT' : undefined;
}

/** Les faits d'une passe refusée : `now` ce qu'elle a atteint, `earlier` les passes refusées avant elle, `cost` le sien. */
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
    costSpent: maxCost !== undefined && spent !== null && spent >= maxCost,
  };
}
