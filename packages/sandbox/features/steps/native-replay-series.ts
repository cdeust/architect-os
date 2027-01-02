import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import type { BuildOutcome, BuildRequest } from '../../src/builder.js';
import { measureSession } from '../../src/measure.js';
import { nativeSpecimenPorts, runNativeSpecimens } from '../../src/native-specimens.js';
import { specimenDependencies, specimenSources, type SpecimenProcess } from '../../src/specimen-tool.js';
import { Given, stored, Then, When, type SandboxWorld } from './helpers.js';
import { approver, replayHost } from './native-backends.js';

type Engine = 'docker';
const [BUILD, REVIEW] = codexModels;
const ARCHIVE = 'offline client fixture';

/** A host whose decisions, reservations and witnesses are real, with the engine and the model played. */
interface Host {
  engine: Engine;
  base: Pick<ReturnType<typeof replayHost>, 'root' | 'dir' | 'snapshot'>;
  readonly decisions: string[];
  /** What the committed evidence holds. */
  readonly records: Map<string, string>;
  /** The network drops the session once it started. */
  lost: boolean;
  sessions: number;
  ended?: { code: number; said: string };
}
const reservations = ({ base }: Host) => {
  const folder = join(base.dir, 'native-specimen-reservations');
  return existsSync(folder) ? readdirSync(folder) : [];
};

/** The sources of the launcher, but the digest of an archive that this scenario has. */
function sourcesOf(engine: Engine) {
  const original = specimenSources();
  const policy =
    engine + (process.platform === 'darwin' && process.arch === 'arm64' ? '/arm64.json' : '/isolation.json');
  const pin = JSON.parse(original.readLauncher(policy));
  pin.archiveSha512 = createHash('sha512').update(ARCHIVE).digest('base64');
  const text = JSON.stringify(pin);
  return {
    pin,
    source: {
      ...original,
      readLauncher: (file: string) => (file === policy ? text : original.readLauncher(file)),
    },
  };
}

/** The session of the model: it writes what the case expects, or is lost. */
async function session(host: Host, request: BuildRequest): Promise<BuildOutcome> {
  host.sessions++;
  if (host.lost) throw Error('OPENAI_COMMAND_FAILED');
  const target = join(request.worktree, 'packages/sandbox/src/clamp.ts');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, 'export function clamp() {}');
  const { pin } = sourcesOf(host.engine);
  return {
    provider: 'openai',
    backend: 'docker' as const,
    exitCode: 0,
    stopped: false,
    client: { version: pin.clientVersion, sha256: pin.clientSha256 },
    receipts: [{ model: BUILD, request: 1, terminal: 'completed', inputTokens: 2, outputTokens: 3 }],
    measure: { ...measureSession(''), completed: true, durationSeconds: 1 },
  };
}

async function replayCase(host: Host, installed = false) {
  const { root, snapshot } = host.base;
  const { pin, source } = sourcesOf(host.engine);
  mkdirSync(join(root, 'cache', 'openai'), { recursive: true });
  if (!installed) writeFileSync(join(root, 'cache', 'openai', pin.archive), ARCHIVE);
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const proc: SpecimenProcess = {
    ...process,
    env: { ARCHITECT_OS_RUNTIME_ROOT: root },
    argv: ['node', 'native-specimens', 'replay', 'build-anchor', BUILD, host.engine],
    execPath: process.execPath,
    cwd: () => root,
    stdin: new PassThrough(),
    stdout,
    stderr,
  };
  const real = nativeSpecimenPorts();
  const code = await runNativeSpecimens(proc, {
    ...real,
    prebuilt: installed || real.prebuilt === true,
    committed: () => source,
    launcher: (file, read) => read(file),
    replayHostContext: (engine, _launcher, runtime) => real.replayHostContext(engine, snapshot, runtime),
    ready: async () => true,
    inspectReplayHost: async () => {},
    replayModels: async () => [BUILD, REVIEW],
    build: (request) => session(host, request),
    dependencies: () => ({
      ...specimenDependencies(proc),
      ...source,
      readEvidence: (file) => host.records.get(file),
      writeEvidence: (file, text) => void host.records.set(file, text),
      run: () => 'r00000' + (host.sessions + 1),
      admitSpecimen: () => 'a'.repeat(64),
      check: () => async () => ({ exitCode: 0, stopped: false, output: '', cut: false }),
      readSource: (work) => (file) => readFileSync(join(work, file), 'utf8'),
      workspace: {
        open: (_name, commit) => {
          const work = mkdtempSync(join(root, 'work-'));
          return {
            root: work,
            commit,
            changes: () => ['packages/sandbox/src/clamp.ts'],
            dispose: () => rmSync(work, { recursive: true, force: true }),
          };
        },
      },
    }),
  });
  host.ended = { code, said: String(stderr.read() ?? '') + String(stdout.read() ?? '') };
}

function hostOf(world: SandboxWorld, engine: Engine) {
  const base = replayHost(world, engine);
  const host: Host = { engine, base, decisions: [], records: new Map(), lost: false, sessions: 0 };
  world.state['replayHost'] = host;
  return host;
}
const approve = async (host: Host) =>
  void host.decisions.push(await approver(host.base)('yes', host.decisions.at(-1) ?? null, BUILD, REVIEW));

Given('a host that selected {string} and has no decision of the operator', function (engine: Engine) {
  hostOf(this, engine);
});
Given('the operator approved a pair of replay series on {string}', async function (engine: Engine) {
  await approve(hostOf(this, engine));
});
Given('a native session was lost after its observation was reserved', async function () {
  const host = stored<Host>(this, 'replayHost');
  host.lost = true;
  await replayCase(host);
  host.lost = false;
  assert.deepEqual(host.ended, { code: 2, said: 'architect-os native specimens: OPENAI_COMMAND_FAILED\n' });
  assert.deepEqual([host.sessions, reservations(host).length, host.records.size], [1, 1, 0]);
});
Given('the runtime root now ends with {}', function (end: string) {
  const host = stored<Host>(this, 'replayHost');
  const { root, dir, snapshot } = host.base;
  const moved = root + end;
  renameSync(root, moved);
  this.cleanups.push(() => rmSync(moved, { recursive: true, force: true }));
  host.base = {
    root: moved,
    dir: join(moved, relative(root, dir)),
    snapshot: join(moved, relative(root, snapshot)),
  };
});
When('the same case is replayed', async function () {
  await replayCase(stored<Host>(this, 'replayHost'));
});
When('the case is replayed with the prebuilt client and an empty cache', async function () {
  await replayCase(stored<Host>(this, 'replayHost'), true);
});
Then('one observation is recorded using the installed client', function () {
  const host = stored<Host>(this, 'replayHost');
  assert.equal(host.ended!.code, 0, host.ended!.said);
  assert.deepEqual([host.sessions, reservations(host).length, host.records.size], [1, 1, 1]);
  assert.deepEqual(readdirSync(join(host.base.root, 'cache', 'openai')), []);
});
When('the operator approves another pair of replay series', async function () {
  await approve(stored<Host>(this, 'replayHost'));
});
Then('the replay is refused with {string} and no session starts', function (code: string) {
  const host = stored<Host>(this, 'replayHost');
  assert.deepEqual(host.ended, { code: 2, said: `architect-os native specimens: ${code}\n` });
  assert.equal(host.sessions, reservations(host).length);
  assert.equal(host.records.size, 0);
});
Then('no observation is reserved', function () {
  assert.deepEqual(reservations(stored<Host>(this, 'replayHost')), []);
});
Then('the first observation of the new series is recorded and the lost one keeps its slot', function () {
  const host = stored<Host>(this, 'replayHost');
  const { code, said } = host.ended!;
  assert.equal(code, 0, said);
  const { attempt, state } = JSON.parse(said);
  assert.deepEqual([attempt, state, host.sessions], [1, 'recorded', 2]);
  const [[file, text]] = [...host.records] as [[string, string]];
  assert.equal(JSON.parse(text).host.host_policy_sha256, host.decisions[1]);
  const slots = reservations(host);
  assert.equal(slots.length, 2);
  assert.ok(slots.includes(file));
});
