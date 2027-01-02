// Second process for the offline account fixture. Only the production SQLite lock is native.
import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isHeld } from '../src/host-lock.js';
import { storedAccount } from '../src/openai-keychain.js';

const dir = process.argv[2]!;
const host = {
  hostId: 'fixture',
  previous: {
    issuer: 'https://auth.openai.com' as const,
    client_id: 'oaiapp_fixture',
    accountHash: createHash('sha256').update('fixture').digest('hex'),
  },
  registered: () => assert.fail('unexpected consent'),
};
const account = storedAccount(
  host,
  codexModels[0],
  dir,
  () => ({
    getPassword: () => readFileSync(join(dir, 'fixture.json'), 'utf8'),
    setPassword: () => assert.fail('duplicate write'),
    deletePassword: () => assert.fail('unexpected deletion'),
  }),
  async () => assert.fail('the peer must reuse the already verified grant'),
);
try {
  assert.ok(isHeld(join(dir, 'rotation.lock')));
  const pending = account.access(AbortSignal.timeout(10_000));
  process.send!('waiting');
  assert.equal(await pending, 'rotated');
} finally {
  account.close();
}
