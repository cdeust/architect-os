import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireClientServesModels } from '../../src/codex-client.js';
import { PKG, Then } from './helpers.js';

Then('the client {string} cannot serve the admitted models', (client: string) => {
  assert.throws(() => requireClientServesModels(client), { message: 'NATIVE_SPECIMEN_CLIENT_TOO_OLD' });
});

Then('the client {string} serves the admitted models', (client: string) => {
  assert.doesNotThrow(() => requireClientServesModels(client));
});

Then('the client pinned for {string} serves the admitted models', (engine: string) => {
  const { clientVersion } = JSON.parse(readFileSync(join(PKG, engine, 'isolation.json'), 'utf8'));
  assert.doesNotThrow(() => requireClientServesModels(clientVersion));
});
