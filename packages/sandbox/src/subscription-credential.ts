import type { CredentialSource } from './auth-proxy.js';

/**
 * The Claude subscription of a hosted job: the token `claude setup-token` prints, valid for one year, which the job
 * reads from its GitHub environment and only its trusted launcher receives (journal 420). It has no refresh: a source
 * read again after a 401 gives the same token, so the relay hands the refusal of the upstream to the session without
 * a second send. The refusal never quotes the value.
 * source: https://code.claude.com/docs/en/authentication (« Generate a long-lived token »), read on 22 December 2026.
 */
export function subscriptionCredential(token: string | undefined): CredentialSource {
  if (token === undefined || !/^[!-~]+$/.test(token)) throw Error('LOOP_SUBSCRIPTION_TOKEN_INVALID');
  return async () => ({ accessToken: token });
}
