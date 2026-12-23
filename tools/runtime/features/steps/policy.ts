import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AdmissionPolicy } from '../../src/domain/policy.js';
import { decodePolicy, type DecodedPolicy } from '../../src/infrastructure/policy-file.js';
import { Given, kept, POLICY_PATH, Then, When, type RuntimeWorld } from './support.js';

const decoded = (world: RuntimeWorld): DecodedPolicy => kept<DecodedPolicy>(world, 'decodedPolicy');

function accepted(world: RuntimeWorld): AdmissionPolicy {
  const result = decoded(world);
  assert.ok(result.ok, `the policy was rejected at ${result.ok ? '' : result.field}`);
  return result.policy;
}

/** The object holding the last key of a dotted path, and that key. */
function parentOf(copy: Record<string, unknown>, path: string): [Record<string, unknown>, string] {
  const keys = path.split('.');
  const last = keys.pop() as string;
  const parent = keys.reduce((node, key) => node[key] as Record<string, unknown>, copy);
  return [parent, last];
}

When('the committed runtime admission policy is decoded', function () {
  this.state['decodedPolicy'] = decodePolicy(readFileSync(POLICY_PATH, 'utf8'));
});

Then('the runtime admission policy is accepted with version {int}', function (version: number) {
  assert.equal(accepted(this).version, version);
});

Then(
  'the runtime output bound is {string} bytes per channel, provisional, with a basis, and a review that names step 4',
  function (bytes: string) {
    const { outputs } = accepted(this);
    assert.equal(outputs.maxBytesPerChannel, BigInt(bytes));
    assert.equal(outputs.status, 'provisional');
    assert.ok(outputs.basis.trim() !== '');
    assert.match(outputs.review, /step 4/);
  },
);

Then(
  'the runtime retention keeps step states {string} seconds, and the caches npm {string}, xdg {string} and node {string} seconds, provisional, with a basis, and a review that names step 4',
  function (state: string, npm: string, xdg: string, node: string) {
    const { retention } = accepted(this);
    assert.equal(retention.stateSeconds, BigInt(state));
    assert.deepEqual(retention.cacheSeconds, { npm: BigInt(npm), xdg: BigInt(xdg), node: BigInt(node) });
    assert.equal(retention.status, 'provisional');
    assert.ok(retention.basis.trim() !== '');
    assert.match(retention.review, /step 4/);
  },
);

Given('a copy of the committed runtime admission policy', function () {
  this.state['policyCopy'] = JSON.parse(readFileSync(POLICY_PATH, 'utf8')) as Record<string, unknown>;
});

When('the runtime policy copy has {word} set to {}', function (path: string, value: string) {
  const [parent, key] = parentOf(kept(this, 'policyCopy'), path);
  parent[key] = JSON.parse(value) as unknown;
  this.state['decodedPolicy'] = decodePolicy(JSON.stringify(kept(this, 'policyCopy')));
});

When('the runtime policy copy has no {word}', function (path: string) {
  const [parent, key] = parentOf(kept(this, 'policyCopy'), path);
  assert.ok(Object.hasOwn(parent, key), `the committed policy has ${path}`);
  delete parent[key];
  this.state['decodedPolicy'] = decodePolicy(JSON.stringify(kept(this, 'policyCopy')));
});

When('the runtime policy text {string} is decoded', function (text: string) {
  this.state['decodedPolicy'] = decodePolicy(text);
});

Then('the runtime policy copy is rejected at {string}', function (field: string) {
  assert.deepEqual(decoded(this), { ok: false, field });
});

Then(
  'the runtime admission policy copy is accepted, with the output bound {word} bytes',
  function (bound: string) {
    assert.equal(accepted(this).outputs.maxBytesPerChannel, BigInt(bound));
  },
);
