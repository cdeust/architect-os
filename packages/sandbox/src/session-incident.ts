// Ce qu'une session dit du fournisseur, et non de son travail : la classe d'un rejeu de spécimen qu'aucun modèle n'a
// servi (`specimen-tool.ts`), et ce qui manque à une passe qui s'arrête là pour reprendre plus tard (`paused-pass.ts`).
import { z } from 'zod';
import { streamEvents } from './measure.js';

/** Ce qu'une ligne du flux dit d'une session : un message d'un modèle, ou l'erreur de l'amont sur laquelle elle a fini. */
const servedLine = () =>
  z.union([
    z.object({ type: z.literal('assistant'), message: z.object({ model: z.string().optional() }) }),
    z.object({ type: z.literal('result'), api_error_status: z.number().int() }),
  ]);

/**
 * La classe d'une session qu'aucun modèle n'a servie, ou `undefined` pour une session servie : l'amont l'a refusée
 * (`authentication` pour 401 et 403, `rate-limit` pour 429, `upstream` pour 5xx et la surcharge, même après un message
 * du modèle ; `refused` pour un autre statut quand aucun modèle n'a répondu : après un message du modèle, c'est un rejeu
 * qui échoue), ou aucun message n'est venu d'un modèle (`no-model-message` : Claude Code n'a écrit que les siens, marqués
 * `<synthetic>`). Une telle session n'est pas un rejeu du spécimen : rien n'en est gardé ni ajouté (journal, §223).
 */
export function sessionIncident(stream: string): string | undefined {
  // Les valeurs JSON du flux, comme la mesure les lit (`streamEvents`) : une ligne qui n'en est pas est ignorée.
  const lines = streamEvents(stream)
    .values.map((value) => servedLine().safeParse(value).data)
    .filter((line) => line !== undefined);
  // Les modèles des messages, lus de chaque ligne de message : une ligne de résultat n'en a pas.
  const models = lines.filter((line) => line.type === 'assistant').map((line) => line.message.model);
  const status = lines.find((line) => line.type === 'result')?.api_error_status;
  return incidentOf({
    account: status === 401 || status === 403,
    limited: status === 429,
    down: (status ?? 0) >= 500,
    served: models.some((model) => model !== '<synthetic>'),
    refused: status !== undefined,
  });
}

/** La classe d'une session par ce que son flux en dit : la décision seule, sans lecture (journal 427). */
export function incidentOf({
  account,
  limited,
  down,
  served,
  refused,
}: {
  /** L'amont a refusé le compte. */
  readonly account: boolean;
  /** Il a dit la limite du compte atteinte. */
  readonly limited: boolean;
  /** Il est en panne ou surchargé. */
  readonly down: boolean;
  /** Un modèle a répondu au moins une fois. */
  readonly served: boolean;
  /** L'amont a refusé la session, pour quelque raison que ce soit. */
  readonly refused: boolean;
}): 'authentication' | 'rate-limit' | 'upstream' | 'refused' | 'no-model-message' | undefined {
  if (account) return 'authentication';
  if (limited) return 'rate-limit';
  // Un 5xx reste un incident, même après des messages du modèle : la panne est celle de l'amont, pas de la session.
  if (down) return 'upstream';
  // Un autre 4xx après un message du modèle vient de la session elle-même (un contexte trop long, une requête qu'elle
  // a mal formée) : c'est un rejeu, qui échoue et dont le coût est gardé ; on ne le rejoue pas jusqu'à ce qu'il passe.
  if (served) return undefined;
  return refused ? 'refused' : 'no-model-message';
}

/** Ce qui manque à une session que l'API a refusée : un modèle qui la serve, ou un compte qu'elle accepte. */
export type SessionWait = 'model' | 'account';

const refusedLine = () => z.object({ type: z.literal('assistant'), error: z.string() });

/**
 * Pourquoi l'API a refusé une session sans rien dire de sa demande, ou `undefined` : le `error` d'un message
 * (SDKAssistantMessageError, SDK 0.3.326 sdk.d.ts), que Claude Code écrit une fois ses propres essais finis. `model` : la
 * limite du compte, la surcharge ou la panne ; toute autre session finirait de même jusqu'à ce qu'elles passent.
 * `account` : une personne doit rétablir la connexion ou le paiement. Se lit d'une session qui n'a pas abouti : un
 * message refusé puis repris n'est pas un refus de la session.
 */
export function sessionWait(stream: string): SessionWait | undefined {
  const waits = new Map<string | undefined, SessionWait>([
    ['rate_limit', 'model'],
    ['overloaded', 'model'],
    ['server_error', 'model'],
    ['authentication_failed', 'account'],
    ['oauth_org_not_allowed', 'account'],
    ['account_on_hold', 'account'],
    ['verification_required', 'account'],
    ['billing_error', 'account'],
  ]);
  return streamEvents(stream)
    .values.map((value) => waits.get(refusedLine().safeParse(value).data?.error))
    .find((wait) => wait !== undefined);
}
