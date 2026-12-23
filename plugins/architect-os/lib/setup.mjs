import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { codebaseOf, engineEnvironment, lockOf, missingOf } from './engine.mjs';

const PLUGIN = join('plugins', 'architect-os');
// source: Claude Code removes the directory of a plugin version nobody uses after 14 days
// (code.claude.com/docs/en/plugins-reference, "Plugin caching"); its engine goes with it.
const UNUSED_MS = 14 * 24 * 60 * 60 * 1000;

/** A process by its number and the time it began: a number alone is given again to another one. */
const processOf = async (run, pid) =>
  `${pid} ${(await run('ps', ['-o', 'lstart=', '-p', String(pid)])).trim()}`;

/** One preparation at a time in a data directory. The lock of a process that is gone is taken over. */
async function lock(file, run) {
  const own = await processOf(run, process.pid);
  for (;;) {
    try {
      writeFileSync(file, own, { flag: 'wx', mode: 0o600 });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const holder = readFileSync(file, 'utf8');
    const [pid] = holder.split(' ');
    // `ps` fails for a number no process has.
    if ((await processOf(run, pid).catch(() => undefined)) === holder)
      throw new Error(`SETUP_RUNNING: process ${pid}`);
    rmSync(file, { force: true });
  }
}

/** The files of a directory, relative to it. */
function filesOf(directory, below = '') {
  return readdirSync(join(directory, below), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesOf(directory, join(below, entry.name)) : [join(below, entry.name)],
  );
}

/** The plugin Claude Code installed is the one of the commit its directory is named by, file by file. */
function requireSamePlugin(pluginRoot, checkout) {
  const committed = join(checkout, PLUGIN);
  const same = (file) =>
    existsSync(join(pluginRoot, file)) &&
    readFileSync(join(pluginRoot, file)).equals(readFileSync(join(committed, file)));
  const other = filesOf(committed).find((file) => !same(file));
  if (other !== undefined) throw new Error(`ENGINE_PLUGIN_MISMATCH: ${other}`);
}

/**
 * The commit of the installed plugin, fetched from its repository. Only the commits of `main` are fetched to read the
 * whole name of twelve digits, so a commit nobody merged is not found. The directory appears under its name whole.
 */
async function fetchEngine({ engine, pluginRoot, run }) {
  const { directory, repository, commit } = engine;
  const [history, staging] = [`${directory}.history`, `${directory}.staging`];
  for (const left of [history, staging]) rmSync(left, { recursive: true, force: true });
  // The line ends of the commit, whatever the account sets: the files are compared byte by byte below.
  const git = (...args) => run('git', ['-c', 'core.autocrlf=false', ...args]);
  try {
    await git('init', '--quiet', '--bare', history);
    await git('-C', history, 'remote', 'add', 'origin', repository);
    await git('-C', history, 'fetch', '--quiet', '--no-tags', '--filter=tree:0', 'origin', 'refs/heads/main');
    const whole = (
      await git('-C', history, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`).catch(() => {
        throw new Error(`ENGINE_COMMIT_NOT_MERGED: ${commit}`);
      })
    ).trim();
    await git('init', '--quiet', staging);
    await git('-C', staging, 'remote', 'add', 'origin', repository);
    await git('-C', staging, 'fetch', '--quiet', '--no-tags', '--depth=1', 'origin', whole);
    await git('-C', staging, 'checkout', '--quiet', '--detach', whole);
    requireSamePlugin(pluginRoot, staging);
    renameSync(staging, directory);
  } finally {
    for (const left of [history, staging]) rmSync(left, { recursive: true, force: true });
  }
}

/** The engine's own Node where Claude Code installed the plugin; elsewhere the operator's, which `./aos` checks. */
async function installRuntime({ engine, dataRoot, env, run }) {
  const { directory } = engine;
  const inside = { cwd: directory, env };
  if (engine.kind === 'installed' && !existsSync(join(directory, '.aos-bundle'))) {
    const downloads = join(dataRoot, 'downloads');
    mkdirSync(downloads, { recursive: true, mode: 0o700 });
    const target = `${process.platform}-${process.arch}`;
    await run('/bin/sh', ['tools/runtime/fetch-node.sh', directory, target, downloads], inside);
  }
  await run('/bin/sh', ['scripts/install-workstation'], inside);
  writeFileSync(engine.record, `${JSON.stringify({ directory, lock: lockOf(engine) })}\n`, { mode: 0o600 });
}

const installSpec = ({ engine, env, run }) =>
  run('./aos', ['--', 'node', '--import', 'tsx', 'scripts/provision-spec.mjs'], {
    cwd: engine.directory,
    env: engineEnvironment(env),
  });

async function installCodebase({ engine, env, run }) {
  const { root } = codebaseOf(engine.directory);
  mkdirSync(dirname(root), { recursive: true, mode: 0o700 });
  const args = ['--', 'sh', 'tools/runtime/provision-codebase.sh', '--pinned', root];
  await run('./aos', args, { cwd: engine.directory, env: engineEnvironment(env) });
}

const STEPS = {
  engine: [fetchEngine, 'Fetching the engine at the commit of the plugin'],
  runtime: [installRuntime, 'Installing the engine and its dependencies'],
  spec: [installSpec, 'Installing the pinned Spec server'],
  codebase: [installCodebase, 'Installing the pinned Codebase binary'],
};

/** An engine in use keeps its record young. One nobody used for as long as Claude Code keeps a version goes. */
export function keepEngine(engine, now = Date.now()) {
  const folder = dirname(engine.record);
  if (existsSync(engine.record)) utimesSync(engine.record, now / 1000, now / 1000);
  if (engine.kind !== 'installed') return [];
  const used = (name) =>
    statSync(join(folder, existsSync(join(folder, `${name}.json`)) ? `${name}.json` : name));
  const old = readdirSync(folder).filter(
    (name) => /^[0-9a-f]{12}$/.test(name) && name !== engine.commit && now - used(name).mtimeMs > UNUSED_MS,
  );
  for (const name of old) {
    // The directory of a Codebase binary is installed read-only: it is opened again so that its files can go.
    const producers = join(folder, name, '.codebase-producer');
    if (existsSync(producers))
      for (const each of readdirSync(producers)) chmodSync(join(producers, each), 0o700);
    rmSync(join(folder, name), { recursive: true, force: true });
    rmSync(join(folder, `${name}.json`), { force: true });
  }
  return old;
}

/**
 * Does what `missingOf` still lists, in its order, and says each part before it starts. A part that fails stops here
 * with its own message; what was done before is kept, so the next call goes on from there.
 */
export async function prepareEngine({ engine, pluginRoot, dataRoot, env, run, say }) {
  mkdirSync(join(dataRoot, 'engine'), { recursive: true, mode: 0o700 });
  const release = await lock(join(dataRoot, 'engine', 'setup.lock'), run);
  try {
    const parts = missingOf(engine, env);
    for (const [index, part] of parts.entries()) {
      const [install, sentence] = STEPS[part];
      say(`${sentence} (${index + 1} of ${parts.length})`);
      await install({ engine, pluginRoot, dataRoot, env, run });
    }
    keepEngine(engine);
    return parts;
  } finally {
    release();
  }
}
