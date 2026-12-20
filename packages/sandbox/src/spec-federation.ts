import { addAbortListener } from 'node:events';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { readCapped } from './capped.js';
import type { CredentialSource } from './auth-proxy.js';

const audience = 'https://api.anthropic.com';
const visible = z.string().regex(/^[!-~]+$/);
const identity = z.object({
  ACTIONS_ID_TOKEN_REQUEST_URL: visible,
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: visible,
  RULE: visible,
  ORGANIZATION: visible,
  ACCOUNT: visible,
  WORKSPACE: visible,
});
const assertion = z.object({ value: visible });
const credential = z.object({ access_token: visible, expires_in: z.number().int().positive() });

function refused() {
  return Error('SPEC_FEDERATION_REFUSED');
}

/** Snapshot just the six settings supplied by the trusted job. Never retain the environment. */
function configuration(env: Readonly<Record<string, string | undefined>>) {
  try {
    const settings = identity.parse(env);
    const url = new URL(settings.ACTIONS_ID_TOKEN_REQUEST_URL);
    if (
      url.protocol !== 'https:' ||
      !url.host.endsWith('.actions.githubusercontent.com') ||
      url.username ||
      url.password ||
      url.hash
    )
      throw refused();
    url.searchParams.set('audience', audience);
    return { settings, endpoint: url.href };
  } catch {
    throw refused();
  }
}

/** Same 64 KiB ceiling as the host's credentialCommandOutput. Do not read refused bodies. */
async function reply(response: Response, signal: AbortSignal): Promise<unknown> {
  const body = response.body;
  if (!body) throw refused();
  if (response.status !== 200) {
    await body.cancel();
    throw refused();
  }
  const bytes = await readCapped(Readable.fromWeb(body, { signal }), 64 * 1024);
  return JSON.parse(bytes);
}

interface Lease {
  token: string;
  expires: number;
}

/** One exchange per provider, shared only by callers whose individual turn is still live. */
function federation(
  env: Readonly<Record<string, string | undefined>>,
  transport: typeof fetch = fetch,
  now: () => number = performance.now.bind(performance),
) {
  const { settings, endpoint } = configuration(env);
  let cached: Lease | undefined;
  let rejectedToken: string | undefined;
  let pending: { controller: AbortController; result: Promise<Lease>; users: number } | undefined;

  async function exchange(signal: AbortSignal): Promise<Lease> {
    const oidc = await transport(endpoint, {
      method: 'GET',
      redirect: 'error',
      signal,
      headers: { authorization: 'Bearer ' + settings.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
    });
    const { value } = assertion.parse(await reply(oidc, signal));
    const start = now();
    signal.throwIfAborted();
    const response = await transport(audience + '/v1/oauth/token', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: value,
        federation_rule_id: settings.RULE,
        organization_id: settings.ORGANIZATION,
        service_account_id: settings.ACCOUNT,
        workspace_id: settings.WORKSPACE,
      }),
    });
    const { access_token, expires_in } = credential.parse(await reply(response, signal));
    return { token: access_token, expires: start + expires_in * 1000 };
  }

  const token = async (signal: AbortSignal): Promise<string> => {
    try {
      signal.throwIfAborted();
      if (cached && now() < cached.expires) return cached.token;
      if (!pending) {
        const controller = new AbortController();
        pending = { controller, result: exchange(controller.signal), users: 0 };
      }
      const current = pending;
      current.users++;
      let abort!: Disposable;
      try {
        const lease = await new Promise<Lease>((resolve, reject) => {
          abort = addAbortListener(signal, reject);
          void current.result.then(resolve, reject);
        });
        signal.throwIfAborted();
        // All waiters, including a new request sharing the refresh, must reject the same refused lease.
        if (now() >= lease.expires || lease.token === rejectedToken) throw refused();
        rejectedToken = undefined;
        cached = lease;
        return lease.token;
      } finally {
        abort[Symbol.dispose]();
        if (--current.users === 0) {
          pending = undefined;
          current.controller.abort();
        }
      }
    } catch {
      // Transport errors, cancellation reasons and schema diagnostics may all contain secrets.
      throw refused();
    }
  };
  // A 401 for a previous lease must not evict the replacement another request has already obtained.
  function invalidate(rejected?: string) {
    if (cached && cached.token === rejected) {
      rejectedToken = rejected;
      cached = undefined;
    }
  }
  return { token, invalidate };
}

export function specFederation(
  env: Readonly<Record<string, string | undefined>>,
  transport?: typeof fetch,
  now?: () => number,
) {
  return federation(env, transport, now).token;
}

/** The trusted launcher supplies the session deadline, including preflight. No checkout or local login selects it. */
export function stepFederation(
  env: Readonly<Record<string, string | undefined>>,
  signal: AbortSignal,
  transport?: typeof fetch,
  now?: () => number,
): CredentialSource {
  const { token, invalidate } = federation(env, transport, now);
  const read = async (rejected?: string, request?: AbortSignal) => {
    invalidate(rejected);
    const accessToken = await token(request ? AbortSignal.any([signal, request]) : signal);
    return { accessToken };
  };
  return Object.assign(read, { federation: { signal, invalidate } });
}
