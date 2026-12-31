import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localOpenAICommand, requireLocalDocker } from '../../src/local-docker.js';
import {
  issueStepAdmission,
  productionAdmissionHost,
  proveStepSpecimens,
  type AdmissionHost,
  type AdmissionRequest,
} from '../../src/step-admission-issuer.js';
import { stored, Then, type SandboxWorld } from './helpers.js';

const linux = { platform: 'linux', arch: 'x64', getuid: () => 1000 } as const;
const unsupported = { message: 'ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED' };
const refused = { message: 'ADMIT_LOCAL_DOCKER_REQUIRED' };

function runtime(world: SandboxWorld) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'local-docker-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'state'), { mode: 0o700 });
  return root;
}

Then('a local OpenAI launch rejects macOS and Linux arm64 before reading private state', async function () {
  const root = runtime(this);
  for (const host of [
    { platform: 'darwin', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
    { platform: 'darwin', arch: 'arm64' },
  ] as const) {
    assert.throws(() => requireLocalDocker(root, host), unsupported);
    let message = '';
    const proc = {
      env: { ARCHITECT_OS_RUNTIME_ROOT: root },
      stderr: {
        write(text: string) {
          message += text;
        },
      },
    };
    assert.equal(await localOpenAICommand(proc, async () => assert.fail('opened an account'), host), 2);
    assert.equal(message, 'architect-os: ' + unsupported.message + '\n');
  }
  assert.equal(existsSync(join(root, 'state', 'openai')), false);
});

Then('Linux x64 accepts Docker alone and refuses a changed or unreadable local engine', function () {
  const root = runtime(this);
  assert.throws(() => requireLocalDocker(root, { ...linux, getuid: () => 0 }), refused);
  assert.throws(() => requireLocalDocker(root, { platform: 'linux', arch: 'x64' }), refused);
  assert.equal(existsSync(join(root, 'state', 'openai')), false);
  const path = join(root, 'state', 'openai', 'backend.json');
  const check = () => requireLocalDocker(root, linux);
  check();
  const set = (text: string) => writeFileSync(path, text, { mode: 0o600 });
  for (const bad of ['{', '{}', '{"backend":"responses"}', '{"backend":"docker","fallback":true}']) {
    set(bad);
    assert.throws(check, refused);
  }
  set('{"backend":"docker"}');
  check();
  chmodSync(path, 0o644);
  assert.throws(check, refused);
});

Then('a local engine mismatch stops both proof and issuance before opening the account', function () {
  const root = runtime(this);
  const state = join(root, 'state', 'openai');
  mkdirSync(state, { mode: 0o700 });
  const previous = process.env.ARCHITECT_OS_RUNTIME_ROOT;
  const item = stored<{ host: AdmissionHost; request: AdmissionRequest }>(this, 'issuance');
  try {
    process.env.ARCHITECT_OS_RUNTIME_ROOT = root;
    const backend = productionAdmissionHost().nativeBackend!;
    const supported = process.platform === 'linux' && process.arch === 'x64';
    if (supported && process.getuid?.() === 0) assert.throws(backend, refused);
    else if (supported) assert.equal(backend(), 'docker');
    else assert.throws(backend, unsupported);
    writeFileSync(join(state, 'backend.json'), '{"backend":"other"}', { mode: 0o600 });
    let reads = 0;
    const host = {
      ...item.host,
      nativeBackend: backend,
      replayApproval: () => {
        reads++;
        return assert.fail('read the account before validating the local host');
      },
    };
    const error = supported ? refused : unsupported;
    assert.throws(() => proveStepSpecimens(item.request, host), error);
    assert.throws(() => issueStepAdmission(item.request, host), error);
    assert.equal(reads, 0);
  } finally {
    if (previous === undefined) delete process.env.ARCHITECT_OS_RUNTIME_ROOT;
    else process.env.ARCHITECT_OS_RUNTIME_ROOT = previous;
  }
});
