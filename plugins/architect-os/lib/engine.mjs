import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';

const SPEC_PINS = 'tools/define/producer.json';
const SPEC_BUNDLE = 'mcp-server/index.js';
const CODEBASE_PINS = 'tools/runtime/codebase-pins';
const COMMIT = /^[0-9a-f]{12}$/;

const digest = (value) => createHash('sha256').update(value).digest('hex');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** An executable `aos` that is a file of the directory itself: the engine, never a link to another one. */
function holdsEngine(directory) {
  const aos = lstatSync(join(directory, 'aos'), { throwIfNoEntry: false });
  return aos?.isFile() === true && (aos.mode & 0o111) !== 0;
}

/**
 * The engine this plugin drives (docs/design/journal/428.md), one of three, never chosen from the project it works on:
 * - `named`: the checkout the operator names in ARCHITECT_OS_LAUNCHER, before the session;
 * - `checkout`: the plugin was added from a checkout, which is its own engine;
 * - `installed`: Claude Code installed the plugin from the marketplace, in a directory named by the first twelve
 *   digits of its commit. The engine is that same commit, which `setup` fetches in the data directory of the plugin.
 */
export function engineOf({ pluginRoot, dataRoot, env }) {
  const { repository } = json(join(pluginRoot, '.claude-plugin', 'plugin.json'));
  const found = (kind, directory, name) => ({
    kind,
    directory,
    repository,
    record: join(dataRoot, 'engine', `${name}.json`),
  });
  const named = env.ARCHITECT_OS_LAUNCHER;
  if (named) {
    if (!isAbsolute(named) || !holdsEngine(named)) throw new Error('ENGINE_NAMED_INVALID');
    const directory = realpathSync(named);
    return found('named', directory, digest(directory));
  }
  const around = resolve(realpathSync(pluginRoot), '..', '..');
  if (holdsEngine(around)) return found('checkout', around, digest(around));
  const commit = basename(pluginRoot);
  if (!COMMIT.test(commit)) throw new Error('ENGINE_COMMIT_UNKNOWN');
  return { ...found('installed', join(dataRoot, 'engine', commit), commit), commit };
}

/** The runtime root of `scripts/install-workstation`: the operator's, or the one it makes in the home directory. */
export function runtimeRoot(env) {
  if (env.ARCHITECT_OS_RUNTIME_ROOT) return env.ARCHITECT_OS_RUNTIME_ROOT;
  return join(realpathSync(env.HOME || homedir()), '.architect-os-runtime');
}

/** The Spec server the engine drives, from the one pin it carries: its revision, its digest and where it is installed. */
export function specOf(directory) {
  const { commit, files } = json(join(directory, SPEC_PINS));
  return { commit, sha256: files[SPEC_BUNDLE].sha256, root: join(directory, '.spec-producer') };
}

/** The Codebase binary the engine drives, from its pin for this platform, in a directory named by its digest. */
export function codebaseOf(directory, platform = `${process.platform}-${process.arch}`) {
  const rows = readFileSync(join(directory, CODEBASE_PINS), 'utf8')
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([, target]) => target === platform);
  if (rows.length !== 1) throw new Error('ENGINE_PLATFORM_UNSUPPORTED');
  const [version, , , , sha256] = rows[0];
  const root = join(directory, '.codebase-producer', sha256);
  return { version, sha256, root, binary: join(root, 'ai-architect-mcp-codebase') };
}

const holds = (file, sha256) => existsSync(file) && digest(readFileSync(file)) === sha256;

/** What an engine was installed from: its dependencies change with this digest alone. */
export const lockOf = (engine) => digest(readFileSync(join(engine.directory, 'package-lock.json')));

/** What `setup` still has to do, in its order. An empty list is an engine ready to work. */
export function missingOf(engine, env) {
  if (!holdsEngine(engine.directory)) return ['engine', 'runtime', 'spec', 'codebase'];
  const { record, directory } = engine;
  const [spec, codebase] = [specOf(directory), codebaseOf(directory)];
  const installed =
    existsSync(record) && json(record).lock === lockOf(engine) && existsSync(join(directory, 'node_modules'));
  return [
    ...(installed && existsSync(runtimeRoot(env)) ? [] : ['runtime']),
    ...(holds(join(spec.root, SPEC_BUNDLE), spec.sha256) ? [] : ['spec']),
    ...(holds(codebase.binary, codebase.sha256) ? [] : ['codebase']),
  ];
}

/** The environment of every command of the engine: the caller's, and the runtime root the installer uses. */
export const engineEnvironment = (env) => ({ ...env, ARCHITECT_OS_RUNTIME_ROOT: runtimeRoot(env) });
