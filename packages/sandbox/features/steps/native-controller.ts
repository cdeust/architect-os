import assert from 'node:assert/strict';
import fs, { mkdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock } from 'node:test';
import { imageFiles } from '../../src/docker-portable.js';
import { nativeSpecimenBinding } from '../../src/native-specimen-evidence.js';
import {
  buildOpenAIStep,
  inspectReplayHost,
  nativeHostPolicy,
  provenNativeHost,
  replayHostContext,
} from '../../src/openai-step.js';
import { specimenSources, specimensFileSchema } from '../../src/specimen-tool.js';
import { Then } from './helpers.js';
import { fixture } from './native-backends.js';

// Keep the real host and account out of controller selection, including on Linux CI.
async function controller(arch: 'arm64' | 'x64', run: () => Promise<void>) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const cpu = Object.getOwnPropertyDescriptor(process, 'arch')!;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    Object.defineProperty(process, 'arch', { ...cpu, value: arch });
    await run();
  } finally {
    Object.defineProperty(process, 'arch', cpu);
    Object.defineProperty(process, 'platform', platform);
  }
}

function install(dir: string) {
  writeFileSync(join(dir, 'host-id'), 'urn:uuid:00000000-0000-4000-8000-000000000000', { mode: 0o600 });
  // Even a broken host guard cannot reach a keyring in these scenarios.
  mkdirSync(join(dir, 'rotation.lock'));
}

Then('a single foreign observation invalidates a batch of local proofs in either order', function () {
  const { root, dir } = fixture(this);
  install(dir);
  const policy = nativeHostPolicy(root);
  const known = { native_backend: 'docker', host_policy_sha256: policy };
  assert.equal(replayHostContext('responses', root, root), undefined);
  assert.deepEqual(provenNativeHost(root, [known, known]), { backend: 'docker', policy });
  for (const foreign of [
    { ...known, native_backend: 'other' },
    { ...known, host_policy_sha256: 'changed' },
    {},
  ]) {
    assert.equal(provenNativeHost(root, [known, foreign]), undefined);
    assert.equal(provenNativeHost(root, [foreign, known]), undefined);
  }
  for (const invalid of ['{}', '{', Buffer.from([0xff])]) {
    writeFileSync(join(dir, 'limits.json'), invalid);
    assert.equal(provenNativeHost(root, [known]), undefined);
  }
  const defective = {
    native_backend: 'docker',
    get host_policy_sha256(): string {
      throw new TypeError('unexpected proof failure');
    },
  };
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ requests: 2, bytes: 4096, tokens: 14 }));
  assert.throws(() => provenNativeHost(root, [defective]), TypeError);
});

Then('a default Build on an unsupported controller refuses before the account lock', async function () {
  const { root, dir, snapshot, request } = fixture(this);
  install(dir);
  await controller('x64', async () => {
    await assert.rejects(buildOpenAIStep(request, snapshot, snapshot, root), {
      message: 'ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED',
    });
  });
});

Then('a change of the local image between resolution and grant lookup stops the Build', async function () {
  const { root, dir, snapshot, request } = fixture(this);
  install(dir);
  // Reading the model separates the first lookup of the image from the final identity check.
  const changed = {
    ...request,
    get config() {
      const digest = 'a'.repeat(64);
      writeFileSync(
        join(dir, 'mac-image.json'),
        JSON.stringify({
          source: 'b'.repeat(40),
          imageId: 'sha256:' + digest,
          kitSha256: digest,
          archiveSha256: digest,
        }),
        { mode: 0o600 },
      );
      return request.config;
    },
  };
  await assert.rejects(
    buildOpenAIStep(changed, snapshot, snapshot, root, () => assert.fail('opened an account')),
    { message: 'NATIVE_SPECIMEN_CONTEXT_CHANGED' },
  );
});

Then(
  'ARM64 inspection reads the same image kit as the native specimen and fails closed without a receipt',
  async function () {
    const { root, dir, request } = fixture(this);
    const source = specimenSources();
    const specimen = specimensFileSchema()
      .parse(JSON.parse(source.readSpecimens()))
      .specimens.find((s) => s.id === 'build-anchor')!;
    const inputs = { brief: source.readInput(specimen.brief), patch: undefined };
    const pin = JSON.parse(source.readLauncher('docker/arm64.json'));
    await controller('arm64', async () => {
      const bound = nativeSpecimenBinding(
        specimen,
        inputs,
        source.readLauncher,
        request.config.model,
        'docker',
      );
      assert.deepEqual(bound.client, { version: pin.clientVersion, sha256: pin.clientSha256 });
      assert.equal(bound.archive, pin.archive);
      const reads: string[] = [];
      const kit = new Proxy(bound.launcher, {
        get(target, key: string) {
          reads.push(key);
          return target[key];
        },
      });
      const saved = process.env.ARCHITECT_OS_RUNTIME_ROOT;
      const open = mock.method(fs, 'openSync');
      syncBuiltinESMExports();
      try {
        process.env.ARCHITECT_OS_RUNTIME_ROOT = root;
        await assert.rejects(inspectReplayHost('docker', kit), {
          message: 'NATIVE_SPECIMEN_DOCKER_UNAVAILABLE',
        });
        assert.deepEqual(reads, ['docker/arm64.json', ...imageFiles]);
        assert.ok(open.mock.calls.some((c) => c.arguments[0] === join(dir, 'mac-image.json')));
      } finally {
        if (saved === undefined) delete process.env.ARCHITECT_OS_RUNTIME_ROOT;
        else process.env.ARCHITECT_OS_RUNTIME_ROOT = saved;
        open.mock.restore();
        syncBuiltinESMExports();
      }
    });
  },
);
