import { execFile, type ExecFileException } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import type { StateJournal } from './state-journal.js';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { answerBody } from './answer-body.js';
import { admittedBody, type RequestPolicy } from './request-policy.js';
import {
  ERROR_BODY_BOUND,
  POLICY_REFUSAL,
  errorTypeOf,
  jsonFieldsOf,
  modelOf,
  refusalLine,
  requestSecrets,
  upstreamReason,
  type RequestSecrets,
} from './upstream-reason.js';

/**
 * Proxy d'authentification de l'outil 1a.0, natif, hors sandbox, sur 127.0.0.1. Seul détenteur de l'identifiant
 * Claude de l'hôte : il le lit à la demande (trousseau), le garde en mémoire, ne l'écrit ni ne le journalise jamais.
 * La sandbox ne connaît qu'un jeton de session aléatoire, présenté en `x-api-key`, refusé hors de la session (401) ; seules les routes
 * listées passent, en POST (403 sinon), avec un corps admis par la politique (`request-policy.ts`, 403 sinon), vers
 * l'amont fixe, avec l'`Authorization` remplacé. Une ligne d'`usage` par réponse (modèle, tokens, horodatage), sans
 * contenu ; pour une réponse refusée par l'amont, sa raison : statut, `error.type`, message borné et cité, `request-id`
 * (`upstream-reason.ts`, journal 284), que la session rapporte aussi à l'opérateur (`refusals`). Un journal d'usage
 * qui ne s'écrit plus arrête le proxy (503, cause nommée).
 *
 * Pas de renouvellement OAuth ici : le jeton de rafraîchissement tourne à chaque usage, et le renouveler hors de
 * Claude Code sur l'hôte invaliderait la connexion de l'hôte. Le proxy relit le trousseau quand le jeton
 * approche de l'expiration, et quand l'amont vient de le refuser : une session Claude Code de l'hôte le renouvelle
 * avant son échéance, et l'ancien jeton est révoqué à cet instant (mesuré le 16 novembre 2026, journal §65). Une
 * requête rejouée avec l'identifiant relu ne repart que si le jeton de session vaut toujours et que le proxy sert encore.
 */
export interface Credential {
  readonly accessToken: string;
  /** Millisecondes depuis l'époque, si connu. */
  readonly expiresAt?: number;
}
/**
 * Gives the credential. `refused` is an access token the upstream has just answered 401 to: a source that keeps its
 * credential must not give that one again without reading it anew.
 */
export type CredentialSource = {
  (refused?: string, request?: AbortSignal): Promise<Credential>;
  /** Supplied only by the trusted launcher. A second 401 invalidates the lease without a third send. */
  readonly federation?: { readonly signal: AbortSignal; invalidate(rejected: string): void };
};

/** What a key presented in `x-api-key` is worth: the task it spends for and the call that granted it, if any. */
export interface Grant {
  readonly task?: string;
  readonly parent?: string;
}

/**
 * The relay shared by the proxy of 1a.0 and the broker of 1b.2 (docs/design/platform-v3-srt.md, §2, Broker): the
 * caller presents a key in `x-api-key`, `authorize` resolves it (401 otherwise); only the listed routes pass, in POST
 * (403 otherwise), with a body the policy admits (403 otherwise), to the fixed upstream, with the credential in place
 * of the key. One usage record per answered request, handed to `onUsage` with the grant; a record it cannot take (it
 * throws) stops the relay: 503 with that cause, to every authorized caller, until restart. Once the body is read and the
 * credential is read, the standing of the key is checked again, then `bound` is asked, then the request leaves, in one
 * turn with no await between them: a key revoked, or a relay stopped, while the body or the credential was read sends
 * nothing, and a request that takes from the budget leaves in the turn it takes. A request replayed with a renewed
 * credential, after an upstream 401, is a second send: the standing of the key is checked again in its turn (401, 503,
 * nothing more upstream), and `bound` is not asked again. At each check the key must still resolve to the grant the
 * request came in under, the same task and the same call: granted again to another, it is refused (401).
 */
export interface RelayOptions {
  readonly upstream: string;
  /** Regular expressions on the path and the query; POST only. */
  readonly routes: readonly string[];
  /** `anthropic-beta` values the credential needs (OAuth). */
  readonly betas: readonly string[];
  readonly policy: RequestPolicy;
  readonly credential: CredentialSource;
  /** Where the credential goes upstream: an OAuth token as a bearer (1a.0), an API key in `x-api-key` (broker). */
  readonly scheme: 'bearer' | 'x-api-key';
  /** The message of the 503 when the credential cannot be read; it never carries the cause. */
  readonly credentialUnavailable: string;
  readonly authorize: (key: string) => Grant | null;
  /**
   * What the key may still spend, asked of the body as the policy read it, after the credential is read, in the turn
   * of the send: the code of a refusal (403, recorded with that code as its `error_type`), or null to relay it. The
   * broker bounds its task tokens with it; the proxy of 1a.0 has none. Synchronous, so that a count it keeps is taken in
   * the turn of its check and of the send: an await added between this call and the send would let a count be taken
   * for a request that never leaves. Asked once per request of the caller: a replay after an upstream 401 is not a
   * second request.
   */
  readonly bound?: (key: string, path: string, body: Readonly<Record<string, unknown>>) => string | null;
  readonly onUsage: (record: UsageRecord) => void;
  /**
   * Given, the relay keeps why the upstream refused: the record of each answer of the upstream of 400 or more carries
   * its reason (`upstreamReason`: its message bounded and quoted, or withheld, and its request id), and is handed to it
   * after `onUsage`. A refusal of the relay itself (its policy, the bound of a key) is no answer of the upstream: it is
   * not handed. The proxy of 1a.0 gives one; the broker none, since the registry its records go to keeps no text of the
   * upstream (journal 284).
   */
  readonly onRefusal?: (record: UsageRecord) => void;
  /** The port on 127.0.0.1; 0, the default, is a free one. */
  readonly port?: number;
}

export interface Relay {
  readonly port: number;
  close(): Promise<void>;
}

export interface AuthProxyOptions {
  readonly upstream: string;
  /** Expressions régulières sur le chemin et la requête ; méthode POST seulement. */
  readonly routes: readonly string[];
  readonly sessionToken: string;
  readonly credential: CredentialSource;
  /** Valeurs `anthropic-beta` exigées par l'identifiant (OAuth). */
  readonly betas: readonly string[];
  /** Schéma d'authentification vers l'amont : `'bearer'` (OAuth, défaut) ou `'x-api-key'` (clé d'API). */
  readonly scheme?: RelayOptions['scheme'];
  readonly policy: RequestPolicy;
  readonly usageLog?: StateJournal;
}

export interface AuthProxy {
  readonly port: number;
  /** Le jeton de session ne vaut plus rien : 401. */
  revoke(): void;
  /** Les réponses refusées depuis le démarrage : combien, et ce que l'opérateur lit de la dernière (`refusalLine`). */
  refusals(): { readonly count: number; readonly last?: string };
  close(): Promise<void>;
}

export interface UsageRecord {
  at: string;
  status: number;
  /** The task and the granting call of the key, for the broker; none for the session of 1a.0. */
  task?: string;
  parent?: string;
  /** Chemin de la route relayée, sans requête. */
  route?: string;
  /** `error.type` d'une réponse en erreur : un identifiant tel quel, tout autre texte borné et cité (`errorTypeOf`). */
  error_type?: string;
  /** Le message de l'amont, borné et cité, pour le proxy de 1a.0 seulement (`UpstreamReason`, journal 284). */
  error_message?: string;
  /** Le nom de la forme d'identifiant qu'un message retenu portait, jamais son texte. */
  error_message_withheld?: string;
  /** Le `request-id` de la réponse de l'amont, s'il a la forme d'un identifiant. */
  request_id?: string;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'authorization',
  'x-api-key',
  'accept-encoding',
]);

const sameSecret = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Le corps entier, ou null au-delà de la limite ; au-delà, la suite est lue sans être gardée. */
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    // Stryker disable next-line ConditionalExpression: équivalent: seule la mémoire gardée diffère, un corps au-delà de la limite donne null de toute façon.
    if (size <= limit) chunks.push(chunk);
  }
  return size > limit ? null : Buffer.concat(chunks);
}

/**
 * Strict UTF-8, the byte order mark kept: a byte sequence that is not UTF-8 throws a TypeError instead of becoming
 * U+FFFD, and a leading BOM stays in the text, where `JSON.parse` refuses it (options `fatal` and `ignoreBOM`:
 * node_modules/@types/node/util.d.ts, `TextDecoderOptions`; https://nodejs.org/docs/latest-v26.x/api/util.html,
 * « new TextDecoder([encoding[, options]]) » and « textDecoder.decode([input[, options]]) »). The policy judges the
 * text these bytes are, and the upstream receives these bytes: one decoding, which loses nothing.
 */
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * The body the policy admitted, its bytes and what the policy read of them, or the reason of the refusal. A body sent
 * with a `content-encoding` (gzip…) is refused before it is read: the policy judges the text the upstream would read,
 * and an encoded body is not that text.
 */
async function admit(
  req: IncomingMessage,
  policy: RequestPolicy,
): Promise<{ bytes: Buffer; body: Readonly<Record<string, unknown>> } | { refusal: string }> {
  const encoding = req.headers['content-encoding'];
  if (encoding !== undefined && encoding !== 'identity') return { refusal: 'content-encoding refused' };
  const bytes = await readBody(req, policy.maxBodyBytes);
  if (bytes === null) return { refusal: 'body too large' };
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return { refusal: 'body is not UTF-8' };
  }
  const admitted = admittedBody(text, policy);
  return 'refusal' in admitted ? admitted : { bytes, body: admitted.body };
}

const fail = (res: ServerResponse, status: number, type: string, message: string): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: { type, message } }));
};

/** Les en-têtes d'un sens à l'autre, sans ceux d'un saut (`HOP_BY_HOP`). */
const withoutHopByHop = (headers: IncomingHttpHeaders): OutgoingHttpHeaders =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.has(name)));

/** Where the upstream reads the credential, per scheme: one entry per scheme, none by default. */
const CREDENTIAL_HEADER: Record<RelayOptions['scheme'], (token: string) => readonly [string, string]> = {
  bearer: (token) => ['authorization', `Bearer ${token}`],
  'x-api-key': (token) => ['x-api-key', token],
};

function forwardHeaders(headers: IncomingHttpHeaders, token: string, { betas, scheme, credential }: Forward) {
  const out = withoutHopByHop(headers);
  const present = String(headers['anthropic-beta'] ?? '')
    .split(',')
    .map((b) => b.trim())
    .filter(Boolean);
  const merged = [...present, ...betas.filter((b) => !present.includes(b))];
  if (credential.federation) {
    delete out['anthropic-beta'];
    const selected = merged.filter((beta) => !beta.toLowerCase().startsWith('oauth-'));
    if (selected.length > 0) out['anthropic-beta'] = selected.join(',');
  } else if (merged.length > 0) out['anthropic-beta'] = merged.join(',');
  const [name, value] = CREDENTIAL_HEADER[scheme](token);
  out[name] = value;
  out['accept-encoding'] = 'identity';
  return out;
}

/**
 * Extrait modèle et tokens d'une réponse JSON ou SSE de l'API Messages ; jamais le contenu. Une réponse ou un événement
 * qui n'est pas du JSON, ou qui n'en a pas les champs (`jsonFieldsOf`), ne donne rien ; aucune erreur n'est avalée.
 */
export function usageOf(
  contentType: string,
  body: string,
  secrets: RequestSecrets,
): Omit<UsageRecord, 'at' | 'status'> {
  const pick = (u: Record<string, unknown> | undefined) => {
    const out: Record<string, number> = {};
    for (const key of [
      'input_tokens',
      'output_tokens',
      'cache_read_input_tokens',
      'cache_creation_input_tokens',
    ])
      if (typeof u?.[key] === 'number') out[key] = u[key] as number;
    return out;
  };
  if (contentType.includes('text/event-stream')) {
    let record: Omit<UsageRecord, 'at' | 'status'> = {};
    for (const line of body.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const event = jsonFieldsOf<{
        type?: unknown;
        message?: { model?: unknown; usage?: Record<string, unknown> };
        usage?: Record<string, unknown>;
      }>(line.slice(5));
      if (event.type === 'message_start')
        record = { ...record, ...modelOf(event.message?.model, secrets), ...pick(event.message?.usage) };
      if (event.type === 'message_delta') record = { ...record, ...pick(event.usage) };
    }
    return record;
  }
  const json = jsonFieldsOf<{ model?: unknown; usage?: Record<string, unknown>; error?: { type?: unknown } }>(
    body,
  );
  const errorType = errorTypeOf(json.error?.type, secrets);
  return {
    ...modelOf(json.model, secrets),
    ...(errorType !== undefined ? { error_type: errorType } : {}),
    ...pick(json.usage),
  };
}

/** Ce que le relais d'une requête admise partage avec le proxy. */
interface Forward {
  readonly upstream: URL;
  readonly betas: readonly string[];
  readonly scheme: RelayOptions['scheme'];
  readonly credential: CredentialSource;
  readonly log: (record: UsageRecord) => void;
  /** `RelayOptions.onRefusal`: given, the record of a refused answer of the upstream carries its reason. */
  readonly onRefusal: ((record: UsageRecord) => void) | undefined;
}

/**
 * Relaie une requête admise vers l'amont et rend sa réponse au client, en flux ; une ligne d'usage par réponse de
 * l'amont. Un 401 de l'amont refuse l'identifiant lui-même : la source est relue, et si elle en donne un autre la
 * requête est rejouée avec lui, une seule fois. Sinon le refus de l'amont est rendu au client tel quel.
 *
 * The reread is an await: the key may be revoked, granted again to another task or call, or the relay stopped (by the
 * record of that very 401) while it lasts. So the second send is a send like the first: `standing` is asked again in
 * its turn, with no await between its answer and the send, and writes the 401 or the 503 itself (the refusal of the
 * upstream was held, nothing is written to the client yet). `standing` refuses a key that no longer resolves to the
 * grant the request came in under, so each send is recorded with that one grant, never with another. `bound` is not
 * asked again: a replay is the same request of the client, which took its one count when it first left.
 */
function relay(
  relay: Forward,
  standing: () => Grant | null,
  grant: Grant,
  req: IncomingMessage,
  res: ServerResponse,
  body: Buffer,
  token: string,
): void {
  const path = String(req.url);
  const send = relay.upstream.protocol === 'https:' ? httpsRequest : httpRequest;
  // The key the caller presented, its session or task token: a string, or `standing` would have refused it.
  const presented = String(req.headers['x-api-key']);
  /** Sends the request with `token`, for `grant`. `renewable`: a refusal of this token may still be answered by another one. */
  const ask = (token: string, grant: Grant, renewable: boolean): void => {
    const outgoing = send(
      new URL(path, relay.upstream),
      {
        method: 'POST',
        headers: forwardHeaders(req.headers, token, relay),
        signal: relay.credential.federation
          ? AbortSignal.any([req.signal, relay.credential.federation.signal])
          : undefined,
      },
      (up) => {
        const head = () => res.writeHead(up.statusCode ?? 502, withoutHopByHop(up.headers));
        // A refusal that may be answered by a renewed credential is held, not streamed: the client may never see it.
        const held = up.statusCode === 401 && renewable;
        if (up.statusCode === 401) relay.credential.federation?.invalidate(token);
        if (!held) head();
        const status = up.statusCode ?? 0;
        const body = answerBody(status);
        up.on('data', (chunk: Buffer) => {
          body.add(chunk);
          if (!held) res.write(chunk);
        });
        up.on('end', () => {
          // A faithful upstream reflects the credential sent, and the key presented or a part of it: none is kept.
          const secrets = requestSecrets([token, presented]);
          const text = body.text();
          const record: UsageRecord = {
            at: new Date().toISOString(),
            status,
            ...grant,
            route: path.split('?')[0],
            ...usageOf(String(up.headers['content-type']), body.bytes().toString('utf8'), secrets),
            ...(relay.onRefusal !== undefined &&
              status >= 400 &&
              upstreamReason(text, up.headers['request-id'], secrets)),
          };
          relay.log(record);
          if (status >= 400) relay.onRefusal?.(record);
          if (!held) return void res.end();
          // A 401 not read stays a 401, named: a 502 would read as passing, and be retried.
          const refusal = () =>
            text === null
              ? fail(res, 401, 'authentication_error', `upstream error body over ${ERROR_BODY_BOUND} bytes`)
              : void head().end(body.bytes());
          relay.credential(token, req.signal).then((renewed) => {
            if (renewed.accessToken === token) return refusal();
            // The turn of the second send: no await from here to `ask`. The key and the relay, as they stand now.
            const again = standing();
            if (again !== null) ask(renewed.accessToken, again, false);
          }, refusal);
        });
        up.on('error', () => res.destroy());
      },
    );
    // Avant la réponse seulement : passé ses en-têtes, Node signale une coupure sur `up`, pas sur la requête.
    outgoing.on('error', () => fail(res, 502, 'api_error', 'upstream unreachable'));
    outgoing.end(body);
  };
  ask(token, grant, true);
}

/** Whether two grants name the same task and the same call. */
function sameGrant(one: Grant, other: Grant): boolean {
  return one.task === other.task && one.parent === other.parent;
}

export async function startRelay(options: RelayOptions): Promise<Relay> {
  if (
    options.credential.federation &&
    (options.upstream !== 'https://api.anthropic.com' || options.scheme !== 'bearer')
  )
    throw Error('STEP_FEDERATION_TARGET');
  const routes = options.routes.map((r) => new RegExp(r));
  // La cause qui arrête le relais, dite à chaque appelant autorisé ; null tant qu'il sert.
  let stopped: string | null = null;
  // Un enregistrement que le puits ne prend plus arrête le relais : aucune dépense sans sa mesure.
  const log = (record: UsageRecord) => {
    try {
      options.onUsage(record);
    } catch (error) {
      stopped = (error as Error).message;
    }
  };
  const forward: Forward = {
    upstream: new URL(options.upstream),
    betas: options.betas,
    scheme: options.scheme,
    credential: options.credential,
    log,
    onRefusal: options.onRefusal,
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    // Claude Code sous --bare n'envoie qu'une clé d'API, dans x-api-key : c'est là que l'appelant présente son jeton.
    const key = req.headers['x-api-key'];
    // The grant the request came in under. Its body is of that task: a key revoked and granted again to another task
    // or call while the request waits is worth nothing to this request, which is neither sent nor recorded for it.
    let entry: Grant | null = null;
    /** The grant of the key now, or null once its refusal is written: 401 for a key worth nothing, 503 when stopped. */
    const standing = (): Grant | null => {
      const now = typeof key === 'string' ? options.authorize(key) : null;
      const grant = now !== null && entry !== null && !sameGrant(entry, now) ? null : now;
      if (grant === null) fail(res, 401, 'authentication_error', 'session token required');
      else if (stopped !== null) fail(res, 503, 'api_error', stopped);
      else return grant;
      return null;
    };
    entry = standing();
    if (entry === null) return;
    const path = String(req.url);
    if (
      req.method !== 'POST' ||
      !routes.some((r) => r.test(path)) ||
      (options.credential.federation && !/^\/v1\/messages(\/count_tokens)?(\?[^#]*)?$/.test(path))
    )
      return fail(res, 403, 'permission_error', 'route refused by the auth proxy');
    const admitted = await admit(req, options.policy);
    if ('refusal' in admitted) {
      log({
        at: new Date().toISOString(),
        status: 403,
        ...entry,
        route: path.split('?')[0],
        error_type: POLICY_REFUSAL,
      });
      return fail(res, 403, 'permission_error', `refused by the auth proxy: ${admitted.refusal}`);
    }
    let credential: Credential;
    try {
      credential = await options.credential(undefined, req.signal);
    } catch {
      return fail(res, 503, 'api_error', options.credentialUnavailable);
    }
    // The turn of the send: no await from here to `relay`. The key and the relay are judged again, as they stand now.
    const grant = standing();
    if (grant === null) return;
    const bound = options.bound?.(String(key), path, admitted.body) ?? null;
    if (bound !== null) {
      log({
        at: new Date().toISOString(),
        status: 403,
        ...grant,
        route: path.split('?')[0],
        error_type: bound,
      });
      return fail(res, 403, 'permission_error', `refused by the bound of the key: ${bound}`);
    }
    relay(forward, standing, grant, req, res, admitted.bytes, credential.accessToken);
  };

  const server = createServer((req, res) => {
    // Stryker disable next-line ArrowFunction,StringLiteral,BlockStatement: équivalent: seule la lecture du corps rejette ici, quand le client a interrompu sa requête ; il ne lit plus la réponse.
    handle(req, res).catch(() => fail(res, 500, 'api_error', 'auth proxy error'));
  });
  server.listen(options.port ?? 0, '127.0.0.1');
  // events.once rejects when the emitter emits 'error' first (node:events): a port already taken rejects here.
  await once(server, 'listening');
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

/** Le proxy de 1a.0 : un seul jeton de session, révocable, l'identifiant de l'hôte (OAuth ou clé d'API), un journal d'usage. */
export async function startAuthProxy(options: AuthProxyOptions): Promise<AuthProxy> {
  const { usageLog } = options;
  usageLog?.append('');
  let revoked = false;
  let refused: { count: number; last?: string } = { count: 0 };
  const scheme = options.scheme ?? 'bearer';
  const betas = scheme === 'x-api-key' ? options.betas.filter((b) => !b.startsWith('oauth-')) : options.betas;
  const relay = await startRelay({
    upstream: options.upstream,
    routes: options.routes,
    betas,
    policy: options.policy,
    credential: options.credential,
    scheme,
    credentialUnavailable: options.credential.federation
      ? 'federated credential unavailable'
      : scheme === 'x-api-key'
        ? 'host credential unavailable: check the API key command of the host'
        : 'host credential unavailable: sign in with claude on the host',
    authorize: (key) => (!revoked && sameSecret(key, options.sessionToken) ? {} : null),
    onUsage: (record) => {
      if (usageLog === undefined) return;
      try {
        usageLog.append(`${JSON.stringify(record)}\n`);
      } catch {
        throw new Error('usage log unwritable: the auth proxy refuses every request until it restarts');
      }
    },
    onRefusal: (record) => {
      refused = { count: refused.count + 1, last: refusalLine(record, record.status) };
    },
  });
  return {
    port: relay.port,
    revoke: () => {
      revoked = true;
    },
    refusals: () => refused,
    close: () => relay.close(),
  };
}

/**
 * Pourquoi la commande de l'identifiant n'a rien rendu, sans sa sortie : la sortie trop longue, un programme qui n'a
 * pas démarré (le code de `spawn`), un signal (la limite de temps en est un), ou le code de sortie. `security` sort par
 * 44 quand le trousseau ne lui rend pas l'élément : absent, ou caché au processus par une sandbox (journal, §143).
 */
function commandFailure(error: ExecFileException): string {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'output over 64 KiB';
  if (typeof error.code === 'string') return `not started: ${error.code}`;
  if (error.signal) return `ended by signal ${error.signal}`;
  return `exited with code ${error.code}`;
}

/**
 * Les noms que l'enfant d'une commande d'identifiant reçoit de l'hôte, liste fermée ; rien d'autre ne lui parvient, ni
 * `PATH`, ni `HOME`, ni une variable de l'éditeur de liens ou de Node (journal, §197) :
 * - `DBUS_SESSION_BUS_ADDRESS` : sous Linux, un client du service de secrets (`secret-tool`) joint ce service par le
 *   bus de session, dont l'adresse n'est donnée que là.
 * `/usr/bin/security` n'en demande aucun : il trouve le trousseau du compte par la base des comptes.
 */
export const CREDENTIAL_COMMAND_ENVIRONMENT: readonly string[] = ['DBUS_SESSION_BUS_ADDRESS'];

/** Le dossier courant de l'enfant : la racine, jamais celui du lanceur. */
const CREDENTIAL_COMMAND_DIRECTORY = '/';

/**
 * L'environnement de l'enfant : les noms de `CREDENTIAL_COMMAND_ENVIRONMENT`, pris à l'hôte par leur nom. Un nom que
 * l'hôte ne porte pas reste `undefined`, que `child_process` ne transmet pas (`node:child_process`, option `env`).
 */
function credentialCommandEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of CREDENTIAL_COMMAND_ENVIRONMENT) env[name] = process.env[name];
  return env;
}

/**
 * La sortie d'une commande d'identifiant de l'hôte, celle du trousseau comme celle de la clé d'API, lancée sans shell :
 * 10 s au plus, 64 Kio au plus, dans l'environnement fermé de `CREDENTIAL_COMMAND_ENVIRONMENT` et à la racine, jamais
 * dans ceux du lanceur. Sans `PATH`, le programme est un chemin absolu (`CanonicalProgram`). La sortie reste en mémoire,
 * chez l'appelant ; une erreur ne porte jamais la sortie de la commande, seulement pourquoi elle n'a rien rendu, que
 * `execFile` la rappelle ou la lève.
 */
export function credentialCommandOutput(argv: readonly string[]): Promise<string> {
  return new Promise((done, reject) => {
    const [command, ...args] = argv;
    if (command === undefined) return reject(new Error('credential command empty'));
    const options = {
      timeout: 10_000,
      maxBuffer: 64 * 1024,
      env: credentialCommandEnvironment(),
      cwd: CREDENTIAL_COMMAND_DIRECTORY,
    };
    const failed = (error: ExecFileException) =>
      reject(new Error(`credential command ${commandFailure(error)}`));
    try {
      execFile(command, args, options, (error, stdout) => (error ? failed(error) : done(stdout)));
    } catch (error) {
      // `execFile` lève au lieu de rappeler quand le lancement est refusé sur place (un argument qu'il n'accepte pas,
      // un fichier que le système refuse de charger) : le même refus nommé, jamais l'erreur brute.
      failed(error as ExecFileException);
    }
  });
}

/**
 * Garde l'identifiant que `read` rend : relu quand son expiration approche (à moins de `marginMs`), et quand c'est
 * celui que l'amont vient de refuser ; rien n'est écrit. Un identifiant sans expiration n'est relu que refusé.
 */
export function keptCredential(
  read: () => Promise<Credential>,
  marginMs = 60_000,
  now: () => number = Date.now,
): CredentialSource {
  let cached: Credential | undefined;
  const fresh = (c: Credential | undefined): c is Credential =>
    c !== undefined && (c.expiresAt === undefined || c.expiresAt - now() > marginMs);
  return async (refused) => {
    if (fresh(cached) && cached.accessToken !== refused) return cached;
    cached = await read();
    if (!fresh(cached)) throw new Error('host credential expired');
    return cached;
  };
}

/** Le JSON `{ claudeAiOauth: { accessToken, expiresAt } }` que rend la commande du trousseau de Claude Code. */
function oauthCredential(stdout: string): Credential {
  let oauth: { accessToken?: unknown; expiresAt?: unknown } | undefined;
  try {
    oauth = (JSON.parse(stdout) as { claudeAiOauth?: { accessToken?: unknown; expiresAt?: unknown } })
      .claudeAiOauth;
  } catch {
    throw new Error('credential is not JSON');
  }
  // An empty token is no credential: none of the sources of the host gives one (journal 284).
  if (typeof oauth?.accessToken !== 'string' || oauth.accessToken === '')
    throw new Error('credential has no access token');
  return {
    accessToken: oauth.accessToken,
    ...(typeof oauth.expiresAt === 'number' ? { expiresAt: oauth.expiresAt } : {}),
  };
}

/**
 * Lit l'identifiant comme Claude Code sur l'hôte : la commande du trousseau rend le JSON
 * `{ claudeAiOauth: { accessToken, expiresAt } }`. Relu quand l'expiration approche, et quand le jeton gardé est
 * celui que l'amont vient de refuser ; rien n'est écrit.
 * Une erreur ne porte jamais la sortie de la commande.
 */
export function commandCredential(
  argv: readonly string[],
  marginMs = 60_000,
  now: () => number = Date.now,
): CredentialSource {
  return keptCredential(async () => oauthCredential(await credentialCommandOutput(argv)), marginMs, now);
}
