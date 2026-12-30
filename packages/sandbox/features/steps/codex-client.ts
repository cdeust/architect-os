import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codexModels } from '@architect-os/contracts';
import { requireClientServes } from '../../src/codex-client.js';
import type { CodexModel } from '../../src/step-file.js';
import { PKG, Then } from './helpers.js';

Then('the client {string} cannot serve the model {string}', (client: string, model: CodexModel) => {
  assert.throws(() => requireClientServes(model, client), { message: 'NATIVE_SPECIMEN_CLIENT_TOO_OLD' });
});

Then('the client {string} serves the model {string}', (client: string, model: CodexModel) => {
  assert.doesNotThrow(() => requireClientServes(model, client));
});

Then('the client pinned for {string} serves the admitted models', (engine: string) => {
  const { clientVersion } = JSON.parse(readFileSync(join(PKG, engine, 'isolation.json'), 'utf8'));
  for (const model of codexModels) assert.doesNotThrow(() => requireClientServes(model, clientVersion));
});
