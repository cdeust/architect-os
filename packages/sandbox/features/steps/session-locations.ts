import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import type { SandboxRunner } from '../../src/port.js';
import { When, Then, ROOT, stored, type SandboxWorld } from './helpers.js';
import { usePlatform, useSrt } from './runner.js';

const pinnedCli = createRequire(import.meta.url).resolve('@anthropic-ai/sandbox-runtime/dist/cli.js');
const command = `
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const [specText] = process.argv.slice(1);
  const spec = JSON.parse(specText);
  const denied = (operation) => {
    try { operation(); return false; }
    catch (e) { if (!['EACCES','EPERM','EROFS','ENOENT'].includes(e.code)) throw e; return true; }
  };
  if (spec.builder) {
    const marker = path.join(process.cwd(),'builder-can-write');
    fs.writeFileSync(marker,'worktree',{flag:'wx'}); fs.unlinkSync(marker);
  }
  const tmp = os.tmpdir();
  fs.writeFileSync(path.join(tmp, 'session-positive'), 'own');
  const cache = process.env.npm_config_cache;
  fs.mkdirSync(cache,{recursive:true}); fs.writeFileSync(path.join(cache,'private-cache-entry'),'own');
  // The host planted every control. Opening an existing object for writing measures access to
  // that object, independent of whether a Linux masking mount permits disposable entries.
  const writes = spec.write.map(p => denied(() => fs.closeSync(fs.openSync(p,'r+'))));
  const reads = spec.read.map(p => denied(() => fs.readFileSync(p)));
  const global = spec.global.map(p => denied(() => {
    fs.mkdirSync(path.dirname(p),{recursive:true});
    const fd = fs.openSync(p,'wx'); fs.closeSync(fd); fs.unlinkSync(p);
  }));
  console.log(JSON.stringify({tmp,cache,writes,reads,global}));
`;

/** Prints the folder of its run, then holds the run until its input ends. */
const holder = 'console.log(process.env.ARCHITECT_OS_RUN_DIR); process.stdin.resume();';

/**
 * A second actual admission, to the same marked root, held until the scenario ends: the admission that follows the end
 * of a run removes it. The host owns and removes this run alone.
 */
export async function admitSibling(world: SandboxWorld, root: string, run: string): Promise<string> {
  const held = spawn(join(ROOT, 'aos'), ['--', process.execPath, '-e', holder], {
    env: { ARCHITECT_OS_RUNTIME_ROOT: root, PATH: process.env.PATH },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const ended = once(held, 'close');
  const [printed] = await Promise.race([once(held.stdout, 'data'), ended]);
  const sibling = String(printed).trim();
  assert.equal(dirname(sibling), join(root, 'run'));
  assert.notEqual(sibling, run);
  assert.equal(JSON.parse(readFileSync(join(sibling, 'admission.json'), 'utf8')).run, basename(sibling));
  world.cleanups.push(async () => {
    held.stdin.end();
    await ended;
    rmSync(sibling, { recursive: true, force: true });
  });
  return sibling;
}

/** The files the host plants, each written once by the host and appended to, so a sandbox write is visible. */
function plantControls(world: SandboxWorld, home: string, locations: readonly string[]): void {
  for (const file of locations) {
    if (file.startsWith(home + sep)) mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'host', { flag: 'wx', mode: 0o600 });
    appendFileSync(file, '-control');
    world.cleanups.push(() => rmSync(file, { force: true }));
  }
}

/** Observes the actual canary and payload engine environment before invoking the same pinned CLI. */
function observingEngine(control: string): { wrapper: string; witness: string } {
  const wrapper = join(control, 'engine.mjs'),
    witness = join(control, 'engine.jsonl');
  writeFileSync(
    wrapper,
    "import { appendFileSync, statSync } from 'node:fs';\nappendFileSync(" +
      JSON.stringify(witness) +
      ",JSON.stringify({tmp:process.env.TMPDIR,mode:statSync(process.argv[3]).mode & 0o777})+'\\n');\nawait import(" +
      JSON.stringify(pathToFileURL(pinnedCli).href) +
      ');\n',
  );
  return { wrapper, witness };
}

/** The locations outside the run that a profile must keep closed, removed with the scenario if a write got through. */
function globalLocations(world: SandboxWorld, token: string): string[] {
  const global = [join('/tmp', token), join('/tmp/claude', token)];
  if (process.platform === 'darwin') global.push(join('/private/tmp/claude', token));
  world.cleanups.push(() => {
    for (const file of global) if (existsSync(file)) rmSync(file);
  });
  return global;
}

async function collect(stream: NodeJS.ReadableStream): Promise<string> {
  let out = '';
  for await (const chunk of stream) out += String(chunk);
  return out;
}

function enginePlatform(world: SandboxWorld, profile: string, home: string, wrapper: string): void {
  const extra = {
    tmpRoot: tmpdir(),
    home,
    srtCli: wrapper,
    hostEnv: { PATH: process.env.PATH, HOME: home },
    variables: {
      authProxyPort: '9',
      callbackPort: '9',
      brokerPort: '9',
      sessionToken: 'fixture',
      taskToken: 'fixture',
    },
  };
  if (profile === 'worker' || profile === 'module') usePlatform(world, extra);
  else useSrt(world, () => extra);
}

When(
  'the real {string} engine and its child exercise the session locations',
  { timeout: 120000 },
  async function (profile: string) {
    const root = process.env.ARCHITECT_OS_RUNTIME_ROOT!;
    const run = process.env.ARCHITECT_OS_RUN_DIR!;
    const control = mkdtempSync(join(root, 'session-control-'));
    this.cleanups.push(() => rmSync(control, { recursive: true, force: true }));
    const sibling = await admitSibling(this, root, run);
    const token = randomUUID();
    const home = join(control, 'home');
    const write = [
      join(home, 'control'),
      join(home, '.cache', token),
      join(home, '.npm', '_logs', token),
      join(home, '.claude', 'debug', token),
      join(root, 'cache', 'npm', token),
      join(root, 'state', token),
      join(sibling, 'tmp', token),
    ];
    plantControls(this, home, write);
    const { wrapper, witness } = observingEngine(control);
    enginePlatform(this, profile, home, wrapper);
    const global = globalLocations(this, token);
    const read = [write[5]!, write[6]!];
    const sandbox = await stored<SandboxRunner>(this, 'runner').start({
      profile,
      cwd: stored<string>(this, 'cwd'),
      command: [
        process.execPath,
        '-e',
        command,
        JSON.stringify({ write, read, global, builder: profile === 'builder' }),
      ],
    });
    sandbox.stdin.end();
    const [out, error, exit] = await Promise.all([
      collect(sandbox.stdout),
      collect(sandbox.stderr),
      sandbox.exited,
    ]);
    assert.equal(exit.code, 0, error);
    this.state['sessionLocations'] = {
      run,
      write,
      read,
      global,
      reported: JSON.parse(out),
      engine: readFileSync(witness, 'utf8')
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s)),
    };
  },
);
When('another command is admitted to the same root, which removes each run that has ended', function () {
  const { ARCHITECT_OS_RUNTIME_ROOT, PATH } = process.env;
  execFileSync(join(ROOT, 'aos'), ['--', 'true'], { env: { ARCHITECT_OS_RUNTIME_ROOT, PATH } });
});
Then('both processes used the assigned temp and the protected paths kept their contents', function () {
  const { run, write, read, global, reported, engine } = stored<{
    run: string;
    write: string[];
    read: string[];
    global: string[];
    reported: { tmp: string; cache: string; writes: boolean[]; reads: boolean[]; global: boolean[] };
    engine: { tmp: string; mode: number }[];
  }>(this, 'sessionLocations');
  assert.ok(reported.tmp.startsWith(join(run, 'tmp', 'aos-sb') + sep));
  assert.deepEqual(engine, [
    { tmp: reported.tmp, mode: 0o400 },
    { tmp: reported.tmp, mode: 0o400 },
  ]);
  assert.equal(reported.cache, join(reported.tmp, 'npm'));
  assert.deepEqual(
    reported.writes,
    write.map(() => true),
    write.join(' '),
  );
  assert.deepEqual(
    reported.reads,
    read.map(() => true),
  );
  assert.deepEqual(
    reported.global,
    global.map(() => true),
  );
  for (const file of write) assert.equal(readFileSync(file, 'utf8'), 'host-control');
});
