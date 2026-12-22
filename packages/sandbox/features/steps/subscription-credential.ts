import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import type { CodeProcess } from '../../src/code-tool.js';
import { toolDependencies } from '../../src/step-tool.js';
import { subscriptionCredential } from '../../src/subscription-credential.js';
import { Then } from './helpers.js';

Then(/^the subscription token (.+) is (accepted|refused)$/, async (written: string, outcome: string) => {
  const token = (JSON.parse(written) as string | null) ?? undefined;
  if (outcome === 'refused') {
    assert.throws(() => subscriptionCredential(token), { message: 'LOOP_SUBSCRIPTION_TOKEN_INVALID' });
    return;
  }
  const read = subscriptionCredential(token);
  assert.deepEqual(await read(), { accessToken: token });
  // Read again after a 401 on it: the same token, which the relay does not send twice.
  assert.deepEqual(await read(token), { accessToken: token });
});

/** A host whose own Claude mode cannot be read: a tool that consults it fails. */
const host = (): CodeProcess => ({
  env: { ARCHITECT_OS_CLAUDE_AUTH: 'no mode of a host' },
  argv: [process.execPath, 'step'],
  execPath: process.execPath,
  cwd: () => process.cwd(),
  stdin: new PassThrough(),
  stdout: new PassThrough(),
  stderr: new PassThrough(),
});

Then('the dependencies of {string} carry the subscription of the launcher as a bearer', (tool: string) => {
  const credential = subscriptionCredential('fixture');
  const given = toolDependencies(host(), credential)(tool as 'spec.json');
  assert.equal(given.credential, credential);
  assert.equal(given.scheme, 'bearer');
  assert.throws(() => toolDependencies(host())(tool as 'spec.json'));
});
