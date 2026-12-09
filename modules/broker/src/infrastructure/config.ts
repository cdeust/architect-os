import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** `broker.json`: what the broker relays, where, and where its key is. */
export const BrokerConfigSchema = z.strictObject({
  description: z.string().min(1),
  upstream: z.url({ protocol: /^https$/ }),
  routes: z.array(z.string().min(2).startsWith('^')).min(1),
  betas: z.array(z.string().min(1)),
  policy: z.strictObject({
    bodyFields: z.array(z.string().min(1)).min(1),
    maxBodyBytes: z.number().int().positive(),
  }),
  /**
   * What a task token may spend (src/domain/bounds.ts): a fuse against the abuse of a credential, not a cost cap. Each
   * field is required, so that no broker relays without its bound.
   */
  bounds: z.strictObject({
    models: z.array(z.string().min(1)).min(1),
    maxTokens: z.number().int().positive(),
    requestsPerToken: z.number().int().positive(),
    routesWithoutMaxTokens: z.array(z.string().min(2).startsWith('^')),
  }),
  /** The one listener, on 127.0.0.1; the worker profile allows this port only. */
  port: z.number().int().min(1024).max(65535),
  /** `${home}` alone is resolved, to the home its loader is given: the account's in production (`accountHome`). */
  keyFile: z.string().min(1),
  /**
   * Where the credential of the file goes upstream: an API key in `x-api-key`, the default, or a bearer. A short-lived
   * access token obtained by identity federation is accepted as a bearer only.
   */
  scheme: z.enum(['x-api-key', 'bearer']).default('x-api-key'),
});
export type BrokerConfig = z.infer<typeof BrokerConfigSchema>;

export const parseBrokerConfig = (raw: unknown, home: string): BrokerConfig => {
  const config = BrokerConfigSchema.parse(raw);
  return { ...config, keyFile: config.keyFile.replaceAll('${home}', home) };
};

export const loadBrokerConfig = (file: string, home: string): BrokerConfig =>
  // Stryker disable next-line StringLiteral: équivalent: sans encodage, readFileSync rend un Buffer, que JSON.parse lit en UTF-8.
  parseBrokerConfig(JSON.parse(readFileSync(file, 'utf8')), home);
