import type { Entry } from '@napi-rs/keyring';
import { createRequire } from 'node:module';
import { platform } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { accountHome } from './account-home.js';
import { exclusive, isHeld } from './host-lock.js';
import {
  hasPlanScopes,
  hostAccountSession,
  savedGrantSchema,
  visibleSubscriptionModels,
  type HostAccount,
  type SavedGrant,
} from './openai-account.js';

// macOS resolves the default Keychain at each synchronous operation (§470). A volume run gives the
// host a disposable HOME. Restore it before returning to the event loop, including on an OS error.
function withKeychainHome<T>(operation: () => T): T {
  const saved = process.env.HOME;
  try {
    process.env.HOME = accountHome();
    return operation();
  } finally {
    if (saved === undefined) delete process.env.HOME;
    else process.env.HOME = saved;
  }
}

export function keychainEntry(id: string): Pick<Entry, 'getPassword' | 'setPassword' | 'deletePassword'> {
  const { Entry } = createRequire(import.meta.url)('@napi-rs/keyring') as typeof import('@napi-rs/keyring');
  const entry = new Entry('architect-os.siwc', id, { linux: { store: 'secret-service' } });
  if (platform() !== 'darwin') return entry;
  return {
    getPassword: () => withKeychainHome(() => entry.getPassword()),
    setPassword: (value) => withKeychainHome(() => entry.setPassword(value)),
    deletePassword: () => withKeychainHome(() => entry.deletePassword()),
  };
}

const signInOpen =
  'Waiting for the ChatGPT sign-in that another command left open. Finish it in the browser, or stop that command.\n';

/**
 * Each operation reads the latest OS item after acquiring the interprocess lock. The other operations end by
 * themselves; a sign-in lasts until the operator answers, so it also holds its own lock, and whoever waits for it says
 * so on stderr. It is not refused: a Step may be waiting in the middle of a session already paid for.
 */
export function storedAccount(
  host: HostAccount,
  model: string,
  dir: string,
  entry = keychainEntry,
  io: typeof fetch = fetch,
) {
  const life = new AbortController();
  const signInLock = join(dir, 'sign-in.lock');
  const locked = <T>(signal: AbortSignal, operation: () => Promise<T>) => {
    let said = false;
    return exclusive(join(dir, 'rotation.lock'), 'OPENAI_ACCOUNT_LOCK', operation, signal, () => {
      if (said || !isHeld(signInLock)) return;
      said = true;
      process.stderr.write(signInOpen);
    });
  };
  const authorized = (grant: SavedGrant) => hasPlanScopes(new Set(grant.scope.split(' ')));
  // Only explicit consent can replace an identity-only grant. The old ID token is a hint.
  // hostAccountSession binds the previous client and subject before consent and verifies the
  // replacement's complete scopes, identity and model before saving or returning access.
  const parseGrant = (value: string | null) => savedGrantSchema.parse(JSON.parse(z.string().parse(value)));
  const access = (session: ReturnType<typeof hostAccountSession>, active: AbortSignal) =>
    session.access(active);
  async function use<T>(
    signal: AbortSignal,
    signIn: boolean,
    consume: (session: ReturnType<typeof hostAccountSession>, active: AbortSignal) => Promise<T>,
  ) {
    const active = AbortSignal.any([life.signal, signal]);
    return locked(active, async () => {
      let item, grant;
      try {
        item = entry(host.hostId);
        const value = item.getPassword();
        grant = value === null ? undefined : parseGrant(value);
      } catch {
        throw Error('OPENAI_KEYCHAIN_UNAVAILABLE');
      }
      const session = hostAccountSession(host, model, io, undefined, Date.now, grant, {
        saved(g) {
          item.setPassword(JSON.stringify(g));
        },
        revoked() {
          item.deletePassword();
        },
      });
      try {
        // The stored client and subject now match. Refuse missing plan permissions before silent use or renewal.
        if (signIn) await exclusive(signInLock, 'OPENAI_ACCOUNT_LOCK', () => session.signIn(active), active);
        else if (grant && !authorized(grant)) throw Error('OPENAI_SIGN_IN_REQUIRED');
        return await consume(session, active);
      } finally {
        session.close();
      }
    });
  }
  return {
    close: () => life.abort(),
    // A planning batch must not start other paid turns just because a route has a syntactically valid account name.
    // Read the bound credential locally; don't refresh, sign in, or contact the provider during preflight.
    ready: () =>
      locked(life.signal, async () => {
        if (!host.previous) return false;
        try {
          // Unlike installation, readiness requires an existing, well-formed grant.
          const grant = parseGrant(entry(host.hostId).getPassword());
          return (
            authorized(grant) &&
            grant.binding.id === host.previous.client_id &&
            grant.binding.subject === host.previous.accountHash
          );
        } catch {
          return false;
        }
      }),
    access: (signal: AbortSignal) => use(signal, false, access),
    // Scope and identity are checked by the same installed host transaction before the read-only catalogue call.
    catalogue: () =>
      use(life.signal, false, async (session, active) =>
        visibleSubscriptionModels(await session.access(active), io, active),
      ),
    signIn: async (signal: AbortSignal) => {
      await use(signal, true, access);
    },
  };
}
