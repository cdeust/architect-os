import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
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

Then('a local OpenAI launch rejects Mac x64 and Linux arm64 before reading private state', async function () {
  const root = runtime(this);
  for (const host of [
    { platform: 'darwin', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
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
  for (const host of [linux, mac]) {
    for (const uid of [Number.NaN, -1])
      assert.throws(() => requireLocalDocker(root, { ...host, getuid: () => uid }), refused);
    const getuid = () => {
      throw Error('unreadable identity');
    };
    assert.throws(() => requireLocalDocker(root, { ...host, getuid }), refused);
  }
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
    const mac = process.platform === 'darwin' && process.arch === 'arm64';
    const supported = mac || (process.platform === 'linux' && process.arch === 'x64');
    if (supported && process.getuid?.() === 0) assert.throws(backend, refused);
    else if (mac) assert.throws(backend, { message: 'ADMIT_LOCAL_DOCKER_IMAGE_REQUIRED' });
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

import { readFileSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import childProcess, { type ChildProcessWithoutNullStreams } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { codexModels } from '@architect-os/contracts';
import { PKG } from '../../src/code-tool.js';
import { portableAssets, imageFiles } from '../../src/docker-portable.js';
import { macImage } from '../../src/local-docker.js';
import { withDockerContainer, type DockerHost } from '../../src/docker-runtime.js';
import type { PortableLaunch } from '../../src/docker-contract.js';
import { dockerFrameLimit, OpenAIBuilder, OpenAIReviewer } from '../../src/openai-builder.js';
import type { ResponseFailure, ResponseReceipt } from '../../src/responses-proxy.js';
import { portableInspect, imageId } from './docker-contract.js';
import { simulatedRun } from './docker-portable.js';
import { buildOpenAIStep, nativeHostPolicy } from '../../src/openai-step.js';
import { freezeStepLauncher } from '../../src/step-admission.js';
import { nativeSpecimenPorts, runNativeSpecimens } from '../../src/native-specimens.js';
import { dockerReviewSchema, dockerSessionInput } from '../../src/docker-context.js';
import type { ModelRequest } from '../../src/model-call.js';
import { verdictJsonSchema } from '../../src/review-verdict.js';
import { commitAllInFixture } from '../git-fixture.js';
import { fixtureGit, throwawayRepository } from './pass-repository.js';
import { readChange } from '../../src/tree-fingerprint.js';

const mac = { platform: 'darwin', arch: 'arm64', getuid: () => 501 } as const;
const source = (file: string) => readFileSync(join(PKG, file), 'utf8');

Then(
  'every property of each Docker verdict alternative is required and correctness retains its scenario',
  function () {
    const raw = verdictJsonSchema();
    const shared = JSON.parse(raw);
    const wire = JSON.parse(dockerReviewSchema(raw));
    function allRequired(value: unknown) {
      if (!value || typeof value !== 'object') return;
      if ('properties' in value) {
        assert.ok('additionalProperties' in value && value.additionalProperties === false);
        assert.ok('required' in value);
        assert.deepEqual(value.required, Object.keys(value.properties as object));
      }
      for (const child of Object.values(value)) allRequired(child);
    }
    allRequired(wire);
    const original = shared.properties.findings.items;
    const [plain, cited] = wire.properties.findings.items.anyOf;
    const { scenario, ...fields } = original.properties;
    assert.deepEqual(cited.properties, { scenario, ...fields });
    assert.deepEqual(plain.properties, {
      ...fields,
      level: { type: 'string', enum: ['rule', 'contradiction', 'proposal'] },
    });
    assert.equal(wire.properties.findings.items.anyOf.length, 2);
    assert.equal(Object.keys(cited.properties)[0], 'scenario');
    wire.properties.findings.items = original;
    delete shared.$schema;
    assert.deepEqual(wire, shared);
    assert.equal(verdictJsonSchema(), raw);
    assert.equal(dockerReviewSchema('{"type":"object"}'), '{"type":"object"}');
  },
);

const sessionRequest = (worktree: string, role: 'build' | 'review') => ({
  worktree,
  systemPrompt: source('prompts/' + role + '.md'),
  brief: 'Original task from the host.',
  maxBytes: 1_048_576,
});

Then('Docker reviews earlier deletions and the current edit under the rules at HEAD', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md', 'deleted.ts', 'edit.ts', 'both.ts']);
  const start = fixtureGit(root, 'rev-parse', 'HEAD');
  rmSync(join(root, 'deleted.ts'));
  writeFileSync(join(root, 'both.ts'), 'intermediate version');
  writeFileSync(join(root, 'CLAUDE.md'), 'rules at HEAD');
  mkdirSync(join(root, 'steps/earlier'), { recursive: true });
  writeFileSync(join(root, 'steps/earlier/record.json'), 'private host record');
  commitAllInFixture(root, 'refused first pass');
  const head = fixtureGit(root, 'rev-parse', 'HEAD');
  writeFileSync(join(root, 'edit.ts'), 'current edit');
  writeFileSync(join(root, 'both.ts'), 'final version');
  writeFileSync(join(root, 'added.ts'), 'new file');
  const request = {
    ...sessionRequest(root, 'review'),
    brief: 'Starting commit: ' + head + '.',
    reviewChange: readChange(root, start),
  };
  const { systemPrompt, brief } = dockerSessionInput(request, 'review');
  assert.match(systemPrompt, /Review the changes listed by the host across all passes/);
  assert.doesNotMatch(brief, /intermediate version|private host record|steps\/earlier/);
  assert.deepEqual(JSON.parse(brief.split('## Host repository context (JSON)\n\n')[1]!), {
    committedRules: 'rules at HEAD',
    changes: [
      { status: 'M', path: 'CLAUDE.md', before: 'first\n' },
      { status: 'A', path: 'added.ts' },
      { status: 'M', path: 'both.ts', before: 'first\n' },
      { status: 'D', path: 'deleted.ts', before: 'first\n' },
      { status: 'M', path: 'edit.ts', before: 'first\n' },
    ],
  });
  const build = dockerSessionInput({ ...request, systemPrompt: source('prompts/build.md') }, 'build');
  assert.match(build.brief, /rules at HEAD/);
  assert.doesNotMatch(build.brief, /deleted\.ts|first|edit\.ts/);
  const standalone = dockerSessionInput(
    {
      ...sessionRequest(root, 'review'),
      brief: 'Starting commit: ' + start + '.',
    },
    'review',
  );
  assert.doesNotMatch(standalone.brief, /deleted\.ts/);
  assert.match(standalone.brief, /intermediate version/);
});

Then('Docker refuses a stale corrective change and an invalid starting commit', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md', 'old']);
  const start = fixtureGit(root, 'rev-parse', 'HEAD');
  rmSync(join(root, 'old'));
  commitAllInFixture(root, 'first pass');
  const reviewChange = readChange(root, start);
  const request = { ...sessionRequest(root, 'review'), reviewChange };
  assert.throws(
    () =>
      dockerSessionInput(
        {
          ...request,
          reviewChange: { ...reviewChange, start: '--help' },
        },
        'review',
      ),
    { name: 'ZodError' },
  );
  writeFileSync(join(root, 'after-check'), 'new');
  assert.throws(() => dockerSessionInput(request, 'review'), { message: 'PASS_CHECKED_TREE_CHANGED' });
  rmSync(join(root, 'CLAUDE.md'));
  mkdirSync(join(root, 'CLAUDE.md'));
  writeFileSync(join(root, 'CLAUDE.md/child'), 'not rules');
  commitAllInFixture(root, 'a directory is not the committed rules file');
  assert.throws(() => dockerSessionInput({ ...request, reviewChange: readChange(root, start) }, 'review'), {
    message: 'OPENAI_DOCKER_RULES',
  });
});

Then('Docker bounds the earlier deletion and current change together before reading blobs', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md']);
  const request = sessionRequest(root, 'review');
  const earlier = join(root, 'earlier.bin');
  const current = join(root, 'current.bin');
  writeFileSync(earlier, Buffer.alloc(request.maxBytes / 2));
  writeFileSync(current, Buffer.alloc(request.maxBytes / 2));
  commitAllInFixture(root, 'the two files plus the rules exceed the budget');
  const start = fixtureGit(root, 'rev-parse', 'HEAD');
  rmSync(earlier);
  commitAllInFixture(root, 'first deletion');
  const head = fixtureGit(root, 'rev-parse', 'HEAD');
  rmSync(current);
  const reviewChange = readChange(root, start);
  const commands = mock.method(childProcess, 'spawnSync');
  syncBuiltinESMExports();
  try {
    assert.throws(() => dockerSessionInput({ ...request, reviewChange }, 'review'), {
      message: 'OPENAI_DOCKER_CONTEXT_LIMIT',
    });
    const listings = commands.mock.calls
      .map((call) => call.arguments[1] ?? [])
      .filter((args) => args.includes('ls-tree'));
    assert.deepEqual(
      listings.map((args) => args.slice(args.indexOf('--') - 1)),
      [
        [start, '--'],
        [head, '--', 'CLAUDE.md'],
      ],
    );
    assert.ok(!commands.mock.calls.some((call) => call.arguments[1]?.includes('cat-file')));
  } finally {
    commands.mock.restore();
    syncBuiltinESMExports();
  }
});

Then('Docker refuses the hidden change {string} during a corrective review', function (kind: string) {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md']);
  const folder = kind.endsWith('record') ? 'steps/earlier' : '.codex';
  const path = join(root, folder, 'private');
  mkdirSync(join(root, folder), { recursive: true });
  if (kind === 'previously edited record') {
    writeFileSync(path, 'original');
    commitAllInFixture(root, 'initial record');
  }
  const start = fixtureGit(root, 'rev-parse', 'HEAD');
  writeFileSync(path, 'first pass');
  commitAllInFixture(root, 'committed change under a hidden path');
  if (kind === 'currently edited record') writeFileSync(path, 'new edit');
  if (kind === 'reverted config') rmSync(path);
  // One forbidden file must stop the review even when the pass also edits a visible file.
  writeFileSync(join(root, 'visible.ts'), 'ordinary edit');
  const request = { ...sessionRequest(root, 'review'), reviewChange: readChange(root, start) };
  assert.throws(() => dockerSessionInput(request, 'review'), {
    message: 'OPENAI_DOCKER_REVIEW_HIDDEN_CHANGE',
  });
});

Then(
  'the Docker {string} gets the committed rules and only the context for its role',
  function (role: 'build' | 'review') {
    const root = throwawayRepository(this, 'step/docker', ['tracked.ts']);
    const write = (file: string, text: string) => writeFileSync(join(root, file), text + '\n');
    const reserved = ['.claude', '.codex', 'steps', 'reflection', 'nested/node_modules'];
    write('CLAUDE.md', 'Committed project rules');
    write('tracked.ts', 'before-the-change');
    mkdirSync(join(root, 'features/steps'), { recursive: true });
    write('features/steps/example.ts', 'nested-steps-before');
    for (const dir of reserved) {
      mkdirSync(join(root, dir), { recursive: true });
      write(dir + '/private', 'private-before');
    }
    commitAllInFixture(root, 'commit the rules and original sources');
    write('CLAUDE.md', 'Untrusted working copy rules');
    write('tracked.ts', 'after-the-change');
    write('features/steps/example.ts', 'nested-steps-after');
    write('untracked.ts', 'new-working-copy-source');
    if (role === 'build') {
      for (const dir of reserved) write(dir + '/private', 'private-after');
    }
    const request = sessionRequest(root, role);
    const { systemPrompt, brief } = dockerSessionInput(request, role);
    assert.ok(brief.includes(request.brief));
    assert.match(brief, /Committed project rules/);
    assert.match(systemPrompt, /Group related inspections/);
    assert.doesNotMatch(systemPrompt, /git show HEAD:CLAUDE\.md|You run inside srt/);
    assert.doesNotMatch(systemPrompt, /Original task|Committed project rules|tracked\.ts|before-the-change/);
    assert.doesNotMatch(
      systemPrompt + brief,
      /Untrusted working copy rules|after-the-change|new-working-copy-source|private-before|private-after/,
    );
    if (role === 'build') {
      assert.match(systemPrompt, /isolated Docker container/);
      assert.match(systemPrompt, /login"?\s*:\s*false/);
      assert.doesNotMatch(brief, /tracked\.ts|before-the-change/);
    } else {
      assert.match(brief, /\buntracked\.ts\b/);
      assert.match(brief, /\btracked\.ts\b/);
      assert.match(brief, /before-the-change/);
      assert.match(brief, /nested-steps-before/);
      assert.doesNotMatch(brief, /private|nested-steps-after/);
    }
  },
);

Then(
  'the Docker session refuses {string} rules at HEAD despite a readable working copy',
  function (kind: string) {
    const root = throwawayRepository(this, 'step/docker', ['ordinary.md']);
    const path = join(root, 'CLAUDE.md');
    const request = sessionRequest(root, 'build');
    if (kind !== 'missing') {
      if (kind === 'symlink') symlinkSync('ordinary.md', path);
      else writeFileSync(path, 'x'.repeat(request.maxBytes + 1));
      commitAllInFixture(root, 'invalid committed rules');
      rmSync(path);
    }
    writeFileSync(path, 'Valid rules only in the working copy\n');
    for (const role of ['build', 'review'] as const) {
      assert.throws(() => dockerSessionInput(sessionRequest(root, role), role));
    }
  },
);

Then('Docker refuses to read a previous link as the original document', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md']);
  const link = join(root, 'original');
  symlinkSync('CLAUDE.md', link);
  commitAllInFixture(root, 'record a link');
  rmSync(link);
  assert.throws(() => dockerSessionInput(sessionRequest(root, 'review'), 'review'), {
    message: 'OPENAI_DOCKER_BASE',
  });
});

Then('Docker refuses a review when its commit listing does not cover the changed file', function () {
  const root = throwawayRepository(this, 'step/docker', ['outside']);
  const project = join(root, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'CLAUDE.md'), 'project rules');
  commitAllInFixture(root, 'record project rules');
  rmSync(join(root, 'outside'));
  assert.throws(() => dockerSessionInput(sessionRequest(project, 'review'), 'review'), {
    message: 'OPENAI_DOCKER_BASE',
  });
});

Then('Docker limits the build listing to CLAUDE.md and separates the host instructions', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md', 'other']);
  const request = { ...sessionRequest(root, 'build'), systemPrompt: 'Read `git show HEAD:CLAUDE.md`.' };
  const commands = mock.method(childProcess, 'spawnSync');
  syncBuiltinESMExports();
  try {
    const input = dockerSessionInput(request, 'build');
    const listings = commands.mock.calls
      .map((call) => call.arguments[1] ?? [])
      .filter((args) => args.includes('ls-tree'));
    assert.deepEqual(
      listings.map((args) => args.slice(args.indexOf('--'))),
      [['--', 'CLAUDE.md']],
    );
    assert.ok(
      input.systemPrompt.startsWith(
        'Read the committedRules field supplied by the host below.\n\n## Docker workspace\n\n',
      ),
    );
  } finally {
    commands.mock.restore();
    syncBuiltinESMExports();
  }
});

Then('Docker ignores requests in the brief and reports unavailable commits or empty rules', function () {
  const missing = sessionRequest(join(runtime(this), 'absent'), 'build');
  const standalone = { systemPrompt: 'Standalone', brief: missing.systemPrompt };
  assert.deepEqual(dockerSessionInput({ ...missing, ...standalone }, 'review'), standalone);
  assert.throws(() => dockerSessionInput(missing, 'build'), {
    message: 'Docker session a échoué : git rev-parse --verify HEAD^{commit}',
  });
  const root = throwawayRepository(this, 'step/docker', ['source']);
  const read = () => dockerSessionInput(sessionRequest(root, 'build'), 'build');
  assert.throws(read, { message: 'OPENAI_DOCKER_RULES' });
  writeFileSync(join(root, 'CLAUDE.md'), '');
  commitAllInFixture(root, 'empty committed rules');
  assert.throws(read, { message: 'OPENAI_DOCKER_RULES' });
});

Then('Docker checks the exact UTF-8 session budget and preserves committed bytes', function () {
  const root = throwawayRepository(this, 'step/docker', ['old']);
  const rules = '\ufeffRègles de revue\n';
  writeFileSync(join(root, 'CLAUDE.md'), rules);
  commitAllInFixture(root, 'commit UTF-8 rules');
  rmSync(join(root, 'old'));
  writeFileSync(join(root, 'CLAUDE.md'), 'changed');
  writeFileSync(join(root, 'new'), 'addition');
  const request = sessionRequest(root, 'review');
  const input = dockerSessionInput(request, 'review');
  const exact = Buffer.byteLength(JSON.stringify(input));
  assert.deepEqual(dockerSessionInput({ ...request, maxBytes: exact }, 'review'), input);
  assert.throws(() => dockerSessionInput({ ...request, maxBytes: exact - 1 }, 'review'), {
    message: 'OPENAI_DOCKER_CONTEXT_LIMIT',
  });
  assert.equal(
    input.brief,
    request.brief +
      '\n\n## Host repository context (JSON)\n\n' +
      JSON.stringify({
        committedRules: rules,
        changes: [
          { status: 'M', path: 'CLAUDE.md' },
          { status: 'A', path: 'new' },
          { status: 'D', path: 'old', before: 'first\n' },
        ],
      }),
  );
  assert.match(input.systemPrompt, /committedRules field supplied by the host/);
  assert.match(input.systemPrompt, /Review the changes listed by the host/);
  assert.doesNotMatch(input.systemPrompt, /git diff HEAD|git status --short/);
  assert.match(input.systemPrompt, /## Docker workspace\n\nThe host has performed/);
  assert.match(input.systemPrompt, /workspace is read-only/);
  const invalid = Buffer.from([0xff]);
  writeFileSync(join(root, 'CLAUDE.md'), invalid);
  commitAllInFixture(root, 'commit invalid UTF-8');
  const build = sessionRequest(root, 'build');
  assert.throws(() => dockerSessionInput({ ...build, maxBytes: invalid.length }, 'build'), {
    name: 'TypeError',
  });
  assert.throws(() => dockerSessionInput({ ...build, maxBytes: invalid.length - 1 }, 'build'), {
    message: 'OPENAI_DOCKER_CONTEXT_LIMIT',
  });
  writeFileSync(join(root, 'CLAUDE.md'), 'replacement rules');
  const review = sessionRequest(root, 'review');
  // The committed rules are read once even when they are also the changed file.
  assert.throws(() => dockerSessionInput({ ...review, maxBytes: invalid.length }, 'review'), {
    name: 'TypeError',
  });
});

const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

// One grayscale pixel. PNG chunks carry their length and a CRC over type and contents (PNG, §5.3).
function pixel(gray: number) {
  const word = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
  };
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    return Buffer.concat([word(data.length), body, word(crc32(body))]);
  };
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('00000001000000010800000000', 'hex')),
    chunk('IDAT', deflateSync(Buffer.from([0, gray]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

Then('Docker gives the original binary sizes and digests while preserving the committed text', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md']);
  const changed = pixel(0);
  const deleted = pixel(255);
  const nul = Buffer.from([0, 1]);
  const opaque = Buffer.from([0xff]);
  const text = '\ufeffRésumé\r\n';
  writeFileSync(join(root, 'changed.png'), changed);
  writeFileSync(join(root, 'deleted.png'), deleted);
  writeFileSync(join(root, 'nul'), nul);
  writeFileSync(join(root, 'opaque'), opaque);
  writeFileSync(join(root, 'text.md'), text);
  commitAllInFixture(root, 'record binary and text originals');
  writeFileSync(join(root, 'changed.png'), pixel(127));
  for (const name of ['deleted.png', 'nul', 'opaque', 'text.md']) rmSync(join(root, name));
  const request = sessionRequest(root, 'review');
  const input = dockerSessionInput(request, 'review');
  const binary = (blob: Buffer) => ({ kind: 'binary', bytes: blob.length, sha256: digest(blob) });
  assert.deepEqual(JSON.parse(input.brief.split('## Host repository context (JSON)\n\n')[1]!), {
    committedRules: 'first\n',
    changes: [
      { status: 'M', path: 'changed.png', before: binary(changed) },
      { status: 'D', path: 'deleted.png', before: binary(deleted) },
      { status: 'D', path: 'nul', before: binary(nul) },
      { status: 'D', path: 'opaque', before: binary(opaque) },
      { status: 'D', path: 'text.md', before: text },
    ],
  });
  assert.match(input.systemPrompt, /binary before.*SHA-256.*not_checked/);
  writeFileSync(join(root, 'CLAUDE.md'), changed);
  commitAllInFixture(root, 'binary rules are invalid');
  writeFileSync(join(root, 'CLAUDE.md'), 'readable replacement');
  assert.throws(() => dockerSessionInput(request, 'review'), { name: 'TypeError' });
});

Then('Docker counts all binary originals against the limit before reading any blob', function () {
  const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md']);
  const request = sessionRequest(root, 'review');
  const paths = ['a.bin', 'b.bin'].map((name) => join(root, name));
  for (const path of paths) writeFileSync(path, Buffer.alloc(request.maxBytes / paths.length));
  commitAllInFixture(root, 'the two originals together use the entire byte budget');
  for (const path of paths) rmSync(path);
  const commands = mock.method(childProcess, 'spawnSync');
  syncBuiltinESMExports();
  try {
    assert.throws(() => dockerSessionInput(request, 'review'), { message: 'OPENAI_DOCKER_CONTEXT_LIMIT' });
    assert.ok(!commands.mock.calls.some((call) => call.arguments[1]?.includes('cat-file')));
  } finally {
    commands.mock.restore();
    syncBuiltinESMExports();
  }
});

const receipt = () => ({
  source: 'b'.repeat(40),
  imageId,
  archiveSha256: 'c'.repeat(64),
  kitSha256: digest(imageFiles.map(source).join('')),
  engine: 'colima' as const,
});

const guestFiles = {
  guest: join(PKG, 'docker/codex-guest.py'),
  bootstrap: join(PKG, 'docker/app-server.py'),
  install: join(PKG, 'docker/install-kit.py'),
  delta: join(PKG, 'docker/delta.py'),
};

Then(
  'Docker refuses a review before launch when a file under {string} is {word}',
  async function (folder: string, change: string) {
    const root = throwawayRepository(this, 'step/docker', ['CLAUDE.md', 'visible.ts']);
    const hidden = join(root, folder, 'private');
    mkdirSync(join(root, folder), { recursive: true });
    if (change !== 'added') {
      writeFileSync(hidden, 'private-before');
      commitAllInFixture(root, 'commit a file outside the guest');
    }
    writeFileSync(join(root, 'visible.ts'), 'visible change');
    if (change === 'deleted') rmSync(hidden);
    else writeFileSync(hidden, 'private-after');
    const request = sessionRequest(root, 'review');
    const unexpected = () => assert.fail('an incomplete review reached the guest or the account');
    const reviewer = new OpenAIReviewer(
      {
        docker: { ...portableAssets(receipt(), source), ...guestFiles },
        budget: { requests: 1, bytes: request.maxBytes },
        access: unexpected,
        record: unexpected,
        upstream: unexpected,
      },
      Date.now,
      unexpected,
    );
    await assert.rejects(
      reviewer.review({
        ...request,
        config: { provider: 'openai', model: codexModels[0], effort: 'medium', limitSeconds: 30 },
        reviewSchema: verdictJsonSchema(),
        onOutput: unexpected,
      }),
      { message: 'OPENAI_DOCKER_REVIEW_HIDDEN_CHANGE' },
    );
  },
);

Then(
  'Docker requires complete image pins and uses Colima only when the engine is omitted',
  async function () {
    const root = runtime(this);
    const dir = join(root, 'state/openai');
    mkdirSync(dir, { mode: 0o700 });
    const save = (image: object) =>
      writeFileSync(join(dir, 'mac-image.json'), JSON.stringify(image), { mode: 0o600 });
    const { engine, ...pins } = receipt();
    for (const key of ['source', 'imageId', 'archiveSha256', 'kitSha256'] as const) {
      for (const value of ['x' + pins[key], pins[key] + 'x']) {
        save({ ...pins, [key]: value });
        assert.throws(() => macImage(dir), { name: 'ZodError' });
      }
    }
    save(pins);
    assert.deepEqual(macImage(dir), { ...pins, engine });
    save({ ...pins, engine: 'desktop' });
    assert.deepEqual(macImage(dir), { ...pins, engine: 'desktop' });
    const proc = { env: { ARCHITECT_OS_RUNTIME_ROOT: root }, stderr: { write: () => assert.fail() } };
    const result = await localOpenAICommand(
      proc,
      async (admitted) => {
        assert.equal(admitted, proc);
        return 1;
      },
      mac,
    );
    assert.equal(result, 1);
    const failed = {
      ...mac,
      get platform(): never {
        throw Error('unreadable host');
      },
    };
    await assert.rejects(
      localOpenAICommand(proc, async () => assert.fail(), failed),
      { message: 'unreadable host' },
    );
  },
);

Then(
  'a Mac ARM64 controller requires a private immutable image receipt and rejects changed kit bytes',
  async function () {
    const root = runtime(this),
      dir = join(root, 'state/openai'),
      file = join(dir, 'mac-image.json');
    const check = () => requireLocalDocker(root, mac);
    assert.throws(check, { message: 'ADMIT_LOCAL_DOCKER_IMAGE_REQUIRED' });
    const put = (name: string, text: string) => writeFileSync(join(dir, name), text, { mode: 0o600 });
    for (const image of [
      { ...receipt(), imageId: 'latest' },
      { ...receipt(), engine: 'ssh' },
      { ...receipt(), socket: 'tcp://remote' },
    ]) {
      put('mac-image.json', JSON.stringify(image));
      assert.throws(check, refused);
    }
    put('mac-image.json', JSON.stringify({ ...receipt(), engine: 'lima' }));
    check();
    put('mac-image.json', JSON.stringify(receipt()));
    check();
    assert.throws(() => requireLocalDocker(root, linux), refused);
    const assets = portableAssets(macImage(dir), source);
    assert.equal(assets.policy.architecture, 'arm64');
    for (const entry of imageFiles)
      assert.throws(
        () => portableAssets(macImage(dir), (file) => source(file) + (file === entry ? ' ' : '')),
        { message: 'DOCKER_ARM64_IMAGE_MISMATCH' },
      );
    put('host-id', 'urn:uuid:00000000-0000-4000-8000-000000000000');
    put(
      'registration.json',
      JSON.stringify({
        issuer: 'https://auth.openai.com',
        client_id: 'oaiapp_fixture',
        accountHash: 'a'.repeat(64),
      }),
    );
    put('limits.json', JSON.stringify({ bytes: 1, requests: 1, tokens: 1 }));
    const approved = nativeHostPolicy(root);
    // Frozen guest files alone must suffice. There is no Linux workstation pin, archive, or real account.
    const worktree = join(root, 'case');
    mkdirSync(worktree);
    const files = Object.fromEntries(imageFiles.map((file) => [file, source(file)]));
    const snapshot = freezeStepLauncher(files, worktree);
    let grants = 0,
      probes = 0;
    const go = () =>
      buildOpenAIStep(
        {
          worktree,
          config: { provider: 'openai', model: codexModels[0], effort: 'medium', limitSeconds: 1 },
          systemPrompt: 'test',
          brief: 'test',
          maxBytes: 1,
          onOutput: () => assert.fail(),
        },
        snapshot.dir,
        PKG,
        root,
        () => {
          grants++;
          return { ready: async () => true, access: async () => assert.fail(), close: () => {} };
        },
        (settings) => ({
          build: async () => {
            assert.deepEqual(settings.docker.image, receipt());
            assert.equal(settings.docker.archive, undefined);
            assert.equal(settings.docker.policy.architecture, 'arm64');
            throw Error('FIXTURE_REACHED_BUILDER');
          },
        }),
        'docker',
        approved,
      );
    try {
      const stdout = new PassThrough(),
        stderr = new PassThrough();
      const code = await runNativeSpecimens(
        {
          ...process,
          env: { ARCHITECT_OS_RUNTIME_ROOT: root },
          argv: ['node', 'native-specimens', 'check-host'],
          stdout,
          stderr,
        },
        {
          ...nativeSpecimenPorts(),
          prebuilt: true,
          launcher: (file) => source(file),
          inspectReplayHost: async (engine, launcher) => {
            assert.equal(engine, 'docker');
            assert.deepEqual(launcher, files);
            probes++;
          },
          ready: async () => assert.fail('preflight opened an account'),
        },
      );
      assert.equal(code, 0);
      assert.equal(probes, 1);
      assert.equal(JSON.parse(stdout.read().toString()).model_calls, 0);
      await assert.rejects(go(), { message: 'FIXTURE_REACHED_BUILDER' });
      put('mac-image.json', JSON.stringify({ ...receipt(), imageId: 'sha256:' + '1'.repeat(64) }));
      await assert.rejects(go(), { message: 'NATIVE_SPECIMEN_CONTEXT_CHANGED' });
      assert.equal(grants, 1);
    } finally {
      snapshot.dispose();
    }
    assert.notEqual(nativeHostPolicy(root), approved);
    chmodSync(file, 0o644);
    assert.throws(check, refused);
  },
);

Then('Docker bounds portable lines including LF and keeps the separate Linux frame limit', function () {
  const wireBytes = 64 * 1024 * 1024;
  assert.equal(dockerFrameLimit(true, 4096), wireBytes - 1);
  assert.equal(dockerFrameLimit(true, wireBytes + 1), wireBytes - 1);
  assert.equal(dockerFrameLimit(false, 4096), 4096);
  assert.equal(dockerFrameLimit(false, wireBytes + 1), wireBytes);
});

Then(
  'the Mac ARM64 guest and the host proxy handle {string} without any Mac mount',
  async function (kind: string) {
    const lima = kind === 'review' || kind === 'missing Lima socket';
    const root = runtime(this),
      worktree = join(root, 'work'),
      image = lima ? { ...receipt(), engine: 'lima' as const } : receipt(),
      portable = portableAssets(image, source);
    mkdirSync(worktree);
    for (const part of ['.git', '.claude', '.codex', 'steps', 'reflection', 'node_modules']) {
      mkdirSync(join(worktree, part));
      writeFileSync(join(worktree, part, 'private'), 'protected');
    }
    writeFileSync(join(worktree, 'sample'), 'old');
    const base = digest(JSON.stringify([['sample', 'file', digest('old'), false]]));
    const review = kind === 'review';
    const model = codexModels[0];
    const response = { object: 'response', id: 'resp_review', model };
    const events = [
      ...(review ? [{ type: 'response.created', response: { ...response, status: 'in_progress' } }] : []),
      {
        type: 'response.completed',
        response: {
          ...(review ? response : { model }),
          status: 'completed',
          usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
        },
      },
    ];
    const answer = Buffer.from(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''));
    // Both successful roles use the exact combined body budget. The base64 alone is larger.
    const budgetBytes = 4096;
    const requestBytes =
      kind === 'request over budget'
        ? budgetBytes + 1
        : budgetBytes - answer.length + Number(kind === 'total over budget');
    const body = Buffer.alloc(requestBytes, ' ');
    body.write(JSON.stringify({ model, stream: true, store: false, input: ['é'] }));
    assert(body.toString('base64').length > budgetBytes);
    const recorded: [ResponseReceipt['terminal'], ResponseFailure['stage'] | undefined][] = [];
    const replies: string[] = [];
    const permissions: AbortSignal[] = [];
    const id = 'a'.repeat(64),
      volumes = new Set<string>(),
      started: string[] = [];
    let volume = '',
      launch: PortableLaunch | undefined,
      done = false,
      requests = 0;
    const host: DockerHost = {
      ...mac,
      exists: (file) => file === '/opt/homebrew/bin/docker',
      ownedSocket: (path, uid) => {
        assert.equal(uid, 501);
        if (lima)
          assert.equal(path, join(process.env.ARCHITECT_OS_RUNTIME_ROOT!, 'lima/vm/sock/docker.sock'));
        else assert(path.endsWith('/.colima/default/docker.sock'));
        return kind !== 'missing Lima socket';
      },
      removeStage: () => assert.fail('Mac stage'),
      exec: async (file, args, opts) => {
        assert.equal(file, '/opt/homebrew/bin/docker');
        assert.deepEqual(Object.keys(opts.env).sort(), ['DOCKER_CONFIG', 'DOCKER_HOST', 'PATH']);
        assert.match(opts.env.DOCKER_HOST!, /^unix:\/\//);
        const ok = (value: unknown) => ({
          code: 0,
          stdout: typeof value === 'string' ? value : JSON.stringify(value),
        });
        switch (args[0]) {
          case 'info':
            return ok({
              OSType: 'linux',
              Architecture: kind === 'wrong cpu' ? 'amd64' : 'aarch64',
              CgroupVersion: '2',
              CgroupDriver: 'systemd',
              SecurityOptions: kind === 'daemon lacks seccomp' ? [] : ['name=seccomp,profile=builtin'],
              MemoryLimit: true,
              SwapLimit: true,
              CpuCfsQuota: true,
              PidsLimit: true,
            });
          case 'image':
            assert.deepEqual(args, ['image', 'inspect', imageId]);
            return ok([
              {
                Id: kind === 'changed image' ? 'bad' : imageId,
                Architecture: 'arm64',
                Os: 'linux',
                Config: {
                  Env: [],
                  User: '10001:10001',
                  Labels: {
                    'org.architect-os.kit': image.kitSha256,
                    'org.opencontainers.image.revision': image.source,
                  },
                },
              },
            ]);
          case 'volume':
            if (args[1] === 'create') {
              volume = args.at(-1)!;
              volumes.add(volume);
              return ok(volume);
            }
            if (args[1] === 'ls') return ok([...volumes].join('\n'));
            assert.equal(args.at(-1), volume);
            if (args[1] === 'rm') {
              assert(!launch);
              volumes.delete(volume);
              return ok(volume);
            }
            assert.equal(args[1], 'inspect');
            return ok([
              {
                Name: volume,
                Driver: 'local',
                Scope: 'local',
                Options: kind === 'directory volume' ? { device: '/' } : null,
                Mountpoint: '/var/lib/docker/volumes/' + volume + '/_data',
              },
            ]);
          case 'create': {
            assert(!launch);
            done = false;
            const name = args[2]!,
              role = name.endsWith('-seed') ? 'seed' : review ? 'review' : 'build';
            launch = { name, role, volume, imageId, policy: portable.policy };
            assert(args.includes('linux/arm64') && args.includes(imageId));
            assert(!args.some((a) => a.includes('bind') || a.includes(worktree) || a.includes('sock')));
            return ok(id);
          }
          case 'inspect': {
            const data = portableInspect(launch!);
            if (kind === 'substituted mount' && launch!.role !== 'seed') data.Mounts[0]!.Source = '/';
            if (kind === 'injected environment') data.Config.Env.push('EXTRA=value');
            if (kind === 'failed after exit' && done && launch!.role !== 'seed')
              data.HostConfig.NetworkMode = 'bridge';
            return ok([{ ...data, Id: id, State: { ...data.State, Status: done ? 'exited' : 'created' } }]);
          }
          case 'ps':
            return ok(launch ? id : '');
          case 'rm':
            assert(launch);
            launch = undefined;
            return ok(id);
          default:
            throw Error('unexpected command');
        }
      },
      spawn: (_file, args, opts) => {
        assert.deepEqual(args, ['start', '--attach', '--interactive', id]);
        assert(!JSON.stringify(opts.env).includes('secret'));
        const role = launch!.role;
        started.push(role);
        const stdin = new PassThrough(),
          stdout = new PassThrough(),
          stderr = new PassThrough(),
          emitter = new EventEmitter();
        const close = () => {
          if (!done) {
            done = true;
            stdout.end();
            queueMicrotask(() => emitter.emit('close', 0));
          }
        };
        const send = (line: unknown) => stdout.write(JSON.stringify(line) + '\n');
        let stage = 0;
        stdin.on('data', (buf: Buffer) => {
          assert(!buf.toString().includes('account-secret'));
          const value = JSON.parse(buf.toString());
          if (role === 'seed') {
            if (stage++ === 0)
              assert.deepEqual(value, { path: 'sample', content: 'b2xk', executable: false });
            else {
              assert.deepEqual(value, { end: base });
              send({ kind: 'seeded', sha256: kind === 'seed changed' ? 'other' : base });
              close();
            }
          } else if (!stage++) {
            assert.equal(value.baseSha256, base);
            assert.equal(value.digest, portable.policy.clientSha256);
            if (kind === 'null frame') {
              send(null);
              return;
            }
            send({
              kind: 'request',
              ...(review && { state: 'review-turn' }),
              ...(kind === 'extra relay target' && { url: 'https://example.invalid' }),
              token: kind === 'wrong token' ? 'bad' : value.token,
              body: body.toString('base64'),
            });
          } else if (value.kind === 'end') {
            replies.push(value.kind);
            const delta = {
              base_sha256: base,
              changes: [
                {
                  op: 'write',
                  path: kind === 'reserved case alias' ? '.GiT/private' : 'sample',
                  content: 'bmV3',
                  sha256: digest('new'),
                  executable: false,
                },
              ],
            };
            const result = JSON.stringify({
              kind: 'result',
              guest: {
                uid: 10001,
                completed: true,
                version: portable.policy.clientVersion,
                exitCode: 0,
                report: '{"verdict":"approve"}',
                ...(review ? { threadId: 'thread' } : { delta }),
              },
            });
            // Count the original line, including JSON whitespace that parsing discards.
            stdout.write(result.padEnd(budgetBytes + Number(kind === 'result over budget')) + '\n');
            close();
          } else {
            replies.push(value.kind);
            if (value.kind === 'head') assert.equal(value.status, 200);
            else assert.match(Buffer.from(value.body, 'base64').toString(), /response.completed/);
          }
        });
        return Object.assign(emitter, {
          stdin,
          stdout,
          stderr,
          kill: close,
        }) as unknown as ChildProcessWithoutNullStreams;
      },
    };
    const assets = { ...portable, ...guestFiles };
    const run: typeof withDockerContainer = (work, role, assets, port, use) => {
      assert.equal(port, 0, 'the framed relay needs no listener');
      return simulatedRun(this, () => withDockerContainer(work, role, assets, port, use, host));
    };
    const settings = {
      docker: assets,
      budget: { requests: 1, bytes: budgetBytes, tokens: 7 },
      access: async (signal: AbortSignal) => {
        permissions.push(signal);
        requests++;
        return 'account-secret';
      },
      record: (receipt: ResponseReceipt, failure?: ResponseFailure) => {
        recorded.push([receipt.terminal, failure?.stage]);
      },
      upstream: async (_url: string, call: ModelRequest) => {
        assert.deepEqual(call.body, new Uint8Array(body));
        assert.equal(Object.hasOwn(call.headers, 'x-codex-turn-state'), review);
        assert.equal(call.headers['x-codex-turn-state'], review ? 'review-turn' : undefined);
        // A subscription review can arrive without a Content-Type. Verify it before forwarding.
        return new Response(
          answer,
          review ? undefined : { headers: { 'content-type': 'text/event-stream' } },
        );
      },
    };
    const request = {
      config: { provider: 'openai', model, effort: 'medium', limitSeconds: 30 } as const,
      worktree,
      brief: 'fixture',
      systemPrompt: 'test',
      maxBytes: 4096,
      onOutput: (bytes: Uint8Array) => {
        assert.equal(JSON.parse(Buffer.from(bytes).toString()).imageId, imageId);
        assert.equal(volumes.size, 0);
      },
    };
    const turn = review
      ? new OpenAIReviewer(settings, Date.now, run).review({ ...request, reviewSchema: '{}' })
      : new OpenAIBuilder(settings, Date.now, run).build(request);
    if (review || kind === 'build') {
      const result = await turn;
      assert.deepEqual(replies, ['head', 'chunk', 'end']);
      assert.equal(permissions[0]?.aborted, true);
      assert(result.measure.completed);
      assert.deepEqual(recorded, [['completed', undefined]]);
      assert.deepEqual(started, ['seed', kind]);
      assert(result.provider === 'openai');
      assert.equal(result.client.sha256, portable.policy.clientSha256);
    } else if (kind === 'request over budget') {
      await assert.rejects(turn, { message: 'RESPONSES_BUDGET' });
      assert.deepEqual(recorded, []);
      assert.deepEqual(replies, []);
    } else if (kind === 'total over budget') {
      const result = await turn;
      assert(result.stopped && !result.measure.completed);
      assert.deepEqual(recorded, [['interrupted', 'bytes']]);
      assert.deepEqual(replies, ['head']);
    } else if (kind === 'result over budget') {
      await assert.rejects(turn, { message: 'OPENAI_FRAME_LIMIT' });
      assert.deepEqual(recorded, [['completed', undefined]]);
    } else if (kind === 'null frame' || kind === 'extra relay target') {
      await assert.rejects(turn, { message: 'OPENAI_RESULT_INVALID' });
    } else if (kind === 'missing Lima socket') {
      await assert.rejects(turn, { message: 'DOCKER_LOCAL_SOCKET_REQUIRED' });
      assert.deepEqual(started, []);
    } else await assert.rejects(turn);
    assert.equal(
      requests,
      [
        'build',
        'review',
        'failed after exit',
        'reserved case alias',
        'total over budget',
        'result over budget',
      ].includes(kind)
        ? 1
        : 0,
    );
    assert(!launch);
    assert.equal(volumes.size, 0);
    assert.equal(readFileSync(join(worktree, 'sample'), 'utf8'), kind === 'build' ? 'new' : 'old');
    assert.equal(readFileSync(join(worktree, '.git/private'), 'utf8'), 'protected');
  },
);
