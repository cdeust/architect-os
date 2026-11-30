import { startRelay, type Relay, type RelayOptions, type UsageRecord } from '@architect-os/sandbox';
import type { BrokerConfig } from './config.js';
import { readKeyFile } from './key-file.js';

/**
 * The listener of the broker: the relay of packages/sandbox with the credential of its file sent as `config.scheme`
 * says (an API key in `x-api-key`, or a bearer), read from the file at each request (503 if it cannot be), a key
 * worth what `authorize` says, and a request it may send as far as `bound` admits it, before the credential is read.
 */
export function startBrokerRelay(
  config: BrokerConfig,
  keys: Pick<RelayOptions, 'authorize' | 'bound'>,
  onUsage: (record: UsageRecord) => void,
  port: number = config.port,
): Promise<Relay> {
  return startRelay({
    upstream: config.upstream,
    routes: config.routes,
    betas: config.betas,
    policy: config.policy,
    scheme: config.scheme,
    credential: async () => ({ accessToken: readKeyFile(config.keyFile) }),
    credentialUnavailable: 'broker key unavailable: see the key file of the broker',
    authorize: keys.authorize,
    bound: keys.bound,
    onUsage,
    port,
  });
}
