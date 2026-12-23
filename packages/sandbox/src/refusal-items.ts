// Ce qui a refusé une passe, nommé par des faits, et la règle qui arrête les relances (journal §427). Les relances d'une
// étape refusée n'ont pas de nombre : elles continuent tant qu'une passe avance. Une passe n'avance pas quand sa
// construction n'a rien changé, ou quand son refus contient en entier celui d'une passe d'avant : tout ce que l'hôte
// avait renvoyé alors est revenu, tel quel. Ni fichier ni processus.
//
// Pourquoi la suite s'arrête : les refus que la règle laisse passer sont des ensembles dont aucun ne contient un
// précédent, donc tous distincts ; et ils sont pris dans un ensemble fini. Un refus est nommé par des noms et des statuts
// que `step.json` fixe, et par des textes de taille bornée : la fin d'une sortie (`outputTail`), une ligne d'un fichier
// que l'hôte a relu (sa citation a au plus 300 caractères), un arbre Git. Un ensemble fini n'a qu'un nombre fini de parties.
import type { GivenClaim } from './build-claims.js';
import type { ReviewVerdict } from './review-verdict.js';
import { sha256, type StepRecord } from './step-record.js';

/** Une passe refusée d'une série : son étape, et l'empreinte de chaque chose qui l'a refusée. */
export interface RefusedItems {
  readonly step: string;
  readonly items: readonly string[];
}

/** Un refus, par ce qui l'identifie : jamais les mots du relecteur (`reason`), qui changent d'une session à l'autre. */
const item = (...facts: readonly unknown[]): string => sha256(JSON.stringify(facts));

/** Un contrôle qui n'a pas passé : le même s'il échoue de la même façon, aux nombres près (durées, lignes décalées). */
export function checkItem(
  name: string,
  { exitCode, stopped, output }: { exitCode: number | null; stopped: boolean; output: string },
): string {
  return item('check', name, exitCode, stopped, output.replace(/\d+/g, '0'));
}

/** Une construction qui n'a pas abouti : la même si le travail qu'elle laisse est le même. */
export function buildItem({ work }: Pick<StepRecord, 'work'>): string {
  return item('build', work?.after);
}

/** Ce qu'une revue qui bloque a refusé, chaque chose une fois ; au moins une, un verdict sans détail en étant une. */
export function reviewItems(
  name: string,
  verdict: ReviewVerdict | { invalid: string },
  claims: readonly GivenClaim[],
): string[] {
  // La raison n'y entre pas : elle cite la sortie du relecteur, que la construction ne peut pas corriger.
  if ('invalid' in verdict) return [item('invalid', name)];
  const named = [
    ...verdict.findings
      .filter(({ level }) => level !== 'proposal')
      .map(({ level, file, quote }) => item('finding', name, level, file, quote)),
    ...verdict.criteria
      .filter(({ status }) => status !== 'met')
      .map(({ id, status }) => item('criterion', name, id, status)),
    ...verdict.claims
      .filter(({ status }) => status !== 'verified')
      .map(({ id, status }) => {
        // L'identifiant est une place dans le bloc de cette passe : d'une passe à l'autre, ce qui nomme l'écart est
        // l'élément du brief dont il s'éloigne.
        return item('claim', name, status, claims.find((claim) => claim.id === id)!.brief_item);
      }),
  ];
  return named.length === 0 ? [item('verdict', name)] : named;
}

/**
 * La passe a-t-elle avancé ? `earlier` porte les passes refusées avant elle, dans l'ordre ; vide pour la première, que
 * l'hôte renvoie toujours : la construction n'a encore rien reçu de son refus.
 */
export function advances(
  { work }: Pick<StepRecord, 'work'>,
  items: readonly string[],
  earlier: readonly RefusedItems[],
): boolean {
  if (earlier.length === 0) return true;
  const now = new Set(items);
  return (
    work?.after !== work?.before &&
    !earlier.some((refused) => refused.items.every((digest) => now.has(digest)))
  );
}
