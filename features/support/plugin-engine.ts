import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT } from '../steps/helpers.js';
import { PLUGIN } from './plugin-modules.js';
import { writeStubAos } from './stub-aos.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const SPEC_BYTES = 'the Spec server of the scenario\n';
const CODEBASE_BYTES = 'the Codebase binary of the scenario\n';
export const CODEBASE_DIGEST = sha256(CODEBASE_BYTES);
export const SPEC_COMMIT = 'a'.repeat(40);

/** What the scenario plays: an engine, the plugin that drives it and the private data directory Claude Code gives it. */
export interface PluginFixture {
  readonly root: string;
  readonly engine: string;
  readonly plugin: string;
  readonly data: string;
  readonly runtime: string;
  readonly worktree: string;
  readonly target: string;
  readonly log: string;
  readonly env: NodeJS.ProcessEnv;
}

const write = (file: string, text: string, mode = 0o644) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, { mode });
};

/** The files of an engine that say what it is pinned to, as this repository commits them. */
function writePins(engine: string): void {
  write(join(engine, 'package-lock.json'), '{"lockfileVersion":3}\n');
  mkdirSync(join(engine, 'tools', 'plan'), { recursive: true });
  copyFileSync(join(ROOT, 'tools/plan/models.json'), join(engine, 'tools/plan/models.json'));
  const files = { 'mcp-server/index.js': { sha256: sha256(SPEC_BYTES) } };
  write(join(engine, 'tools/define/producer.json'), JSON.stringify({ commit: SPEC_COMMIT, files }));
  const target = `${process.platform}-${process.arch}`;
  const pin = `0.16.0 ${target} codebase.tar.gz ${'b'.repeat(64)} ${CODEBASE_DIGEST}\n`;
  write(join(engine, 'tools/runtime/codebase-pins'), pin);
}

function directories(): Omit<PluginFixture, 'engine' | 'plugin' | 'log' | 'env'> & { home: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-plugin-')));
  const at = (name: string) => {
    mkdirSync(join(root, name), { recursive: true });
    return join(root, name);
  };
  const target = join(root, 'target.json');
  writeFileSync(target, '{}');
  const worktree = at('project/.claude/worktrees/add-widget');
  return { root, home: at('home'), data: at('data'), runtime: at('runtime'), worktree, target };
}

const environment = (home: string, more: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  PATH: process.env['PATH'],
  HOME: home,
  ...more,
});

/** An engine the operator names, already installed, whose `aos` answers as `mode` says. */
export function readyEngine(mode = 'default'): PluginFixture {
  const { home, ...places } = directories();
  const engine = join(places.root, 'engine');
  const log = join(places.root, 'invocations.jsonl');
  writePins(engine);
  writeStubAos(engine, log, mode);
  write(join(engine, '.spec-producer/mcp-server/index.js'), SPEC_BYTES);
  write(join(engine, '.codebase-producer', CODEBASE_DIGEST, 'ai-architect-mcp-codebase'), CODEBASE_BYTES);
  mkdirSync(join(engine, 'node_modules'));
  const lock = sha256(readFileSync(join(engine, 'package-lock.json'), 'utf8'));
  write(join(places.data, 'engine', `${sha256(engine)}.json`), JSON.stringify({ directory: engine, lock }));
  const env = environment(home, {
    CLAUDE_PLUGIN_DATA: places.data,
    ARCHITECT_OS_LAUNCHER: engine,
    ARCHITECT_OS_RUNTIME_ROOT: places.runtime,
  });
  return { ...places, engine, plugin: PLUGIN, log, env };
}

// The `aos` of an engine that is being installed: it does what the two provisioning commands leave behind, and stops
// where the file FAIL_FILE says. The other commands of `setup` are the scripts below.
const INSTALLING_AOS = `#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
fail=$(cat "\${FAIL_FILE:-/dev/null}" 2>/dev/null || :)
printf 'aos %s\\n' "$*" >> "$SETUP_LOG"
case "$*" in
  *provision-spec.mjs)
    if [ "$fail" = spec ]; then echo 'SPEC_PRODUCER_REFUSED' >&2; exit 1; fi
    mkdir -p "$here/.spec-producer/mcp-server"
    printf '%s' '${SPEC_BYTES.replace('\n', '')}
' > "$here/.spec-producer/mcp-server/index.js" ;;
  *provision-codebase.sh*)
    if [ "$fail" = codebase ]; then echo 'download refused' >&2; exit 1; fi
    for root in "$@"; do :; done
    mkdir -p "$root"
    printf '%s' '${CODEBASE_BYTES.replace('\n', '')}
' > "$root/ai-architect-mcp-codebase"
    chmod 0500 "$root" ;;
esac
`;
const INSTALLER = `#!/bin/sh
set -eu
printf 'install-workstation\\n' >> "$SETUP_LOG"
if [ "$(cat "\${FAIL_FILE:-/dev/null}" 2>/dev/null || :)" = runtime ]; then echo 'npm refused' >&2; exit 1; fi
mkdir -p node_modules "\${ARCHITECT_OS_RUNTIME_ROOT-$HOME/.architect-os-runtime}"
`;
const FETCH_NODE = `#!/bin/sh
set -eu
printf 'fetch-node %s\\n' "$2" >> "$SETUP_LOG"
mkdir "$1/.aos-bundle"
`;

/** An engine as a checkout holds it before its installation. */
function writeUninstalled(engine: string): void {
  writePins(engine);
  write(join(engine, 'aos'), INSTALLING_AOS, 0o755);
  write(join(engine, 'scripts/install-workstation'), INSTALLER, 0o755);
  write(join(engine, 'tools/runtime/fetch-node.sh'), FETCH_NODE, 0o755);
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', ...args], {
    encoding: 'utf8',
  }).trim();

/**
 * What Claude Code leaves after `plugin install`: the plugin of one commit of the repository in a directory named by
 * the first twelve digits of that commit, while the main branch has moved on. `merged` false leaves the commit on
 * another branch.
 */
export function installedPlugin(merged = true): PluginFixture {
  const { home, ...places } = directories();
  const source = join(places.root, 'source');
  const origin = join(places.root, 'origin.git');
  mkdirSync(source);
  git(source, 'init', '--quiet', '--initial-branch=main');
  writeUninstalled(source);
  cpSync(PLUGIN, join(source, 'plugins/architect-os'), { recursive: true });
  const manifest = join(source, 'plugins/architect-os/.claude-plugin/plugin.json');
  const declared = JSON.parse(readFileSync(manifest, 'utf8')) as object;
  writeFileSync(manifest, JSON.stringify({ ...declared, repository: origin }));
  git(source, 'add', '--all');
  git(source, 'commit', '--quiet', '--no-gpg-sign', '-m', 'The commit Claude Code installs');
  const commit = git(source, 'rev-parse', 'HEAD');
  const plugin = join(places.root, 'cache', commit.slice(0, 12));
  cpSync(join(source, 'plugins/architect-os'), plugin, { recursive: true });
  // What Claude Code adds to an installed plugin is no file of the commit.
  mkdirSync(join(plugin, '.in_use'));
  if (merged) write(join(source, 'later'), 'later\n');
  else {
    git(source, 'checkout', '--quiet', '--orphan', 'other');
    write(join(source, 'later'), 'later\n');
  }
  git(source, 'add', '--all');
  git(source, 'commit', '--quiet', '--no-gpg-sign', '-m', 'The main branch moves on');
  git(places.root, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(source, 'push', '--quiet', origin, 'HEAD:refs/heads/main', `${commit}:refs/heads/reviewed`);
  // As github.com answers: a commit reachable from a branch by its name, and a fetch without the files.
  git(origin, 'config', 'uploadpack.allowFilter', 'true');
  git(origin, 'config', 'uploadpack.allowReachableSHA1InWant', 'true');
  rmSync(source, { recursive: true });
  const log = join(places.root, 'setup.log');
  writeFileSync(log, '');
  const env = environment(home, {
    CLAUDE_PLUGIN_DATA: places.data,
    ARCHITECT_OS_RUNTIME_ROOT: places.runtime,
    SETUP_LOG: log,
  });
  const engine = join(places.data, 'engine', commit.slice(0, 12));
  return { ...places, engine, plugin, log, env };
}

/** A plugin whose operator named an engine that nobody installed yet. */
export function uninstalledEngine(): PluginFixture {
  const made = installedPlugin();
  const engine = join(made.root, 'named');
  writeUninstalled(engine);
  return { ...made, engine, env: { ...made.env, ARCHITECT_OS_LAUNCHER: engine } };
}

/** The same plugin after an update: Claude Code installs the next version beside the one in use. */
export function renamePlugin(fixture: PluginFixture, name: string): PluginFixture {
  const plugin = join(dirname(fixture.plugin), name);
  renameSync(fixture.plugin, plugin);
  return { ...fixture, plugin };
}
