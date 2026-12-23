import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { ArchitectWorld } from '../support/world.js';
import { SPEC_COMMIT, installedPlugin, uninstalledEngine } from '../support/plugin-engine.js';
import type { PluginFixture } from '../support/plugin-engine.js';
import { Given, Then, When, stored } from './helpers.js';

interface Status {
  readonly engine: { from: string; commit?: string; directory: string };
  readonly pins: { spec?: string; codebase?: string };
  readonly runtime_root: string;
  readonly missing: string[];
  readonly next: string;
}

const fixture = (world: ArchitectWorld) => stored<PluginFixture>(world, 'plugin');
const installers = (world: ArchitectWorld) =>
  readFileSync(fixture(world).log, 'utf8').split('\n').filter(Boolean);

function keep(world: ArchitectWorld, made: PluginFixture): void {
  world.state['plugin'] = made;
  world.cleanups.push(() => {
    // The directory of a Codebase binary is read-only, as its installer leaves it.
    execFileSync('chmod', ['-R', 'u+w', made.root]);
    rmSync(made.root, { recursive: true, force: true });
  });
}

/** The environment of the server that connects next, with some names changed or, when undefined, taken out. */
function change(world: ArchitectWorld, env: NodeJS.ProcessEnv): void {
  const made = fixture(world);
  const entries = Object.entries({ ...made.env, ...env }).filter(([, value]) => value !== undefined);
  world.state['plugin'] = { ...made, env: Object.fromEntries(entries) };
}

async function call(world: ArchitectWorld, name: string): Promise<{ text: string; isError: boolean }> {
  const heard: string[] = [];
  const onprogress = ({ message }: { message?: string }) => heard.push(message!);
  const result = await stored<Client>(world, 'client').callTool({ name, arguments: {} }, undefined, {
    onprogress,
  });
  const [content] = result.content as { text: string }[];
  world.state['heard'] = heard;
  return { text: content!.text, isError: result.isError === true };
}

const statusOf = async (world: ArchitectWorld) => JSON.parse((await call(world, 'status')).text) as Status;

Given('a plugin installed from the marketplace', function () {
  keep(this, installedPlugin());
});

Given('a plugin whose operator named an engine that is not installed', function () {
  keep(this, uninstalledEngine());
});

Given(/^a plugin installed from the marketplace, (.+)$/, function (described: string) {
  keep(this, installedPlugin(!described.startsWith('at a commit')));
  const { plugin, root } = fixture(this);
  if (described === 'whose server was changed') appendFileSync(join(plugin, 'libexec/mcp-entry.mjs'), '\n');
  if (described === 'that lost a skill') rmSync(join(plugin, 'skills/verify/SKILL.md'));
  if (described === 'whose repository does not answer')
    renameSync(join(root, 'origin.git'), join(root, 'gone.git'));
});

// The stand-in of the installer reads the file FAIL names: a part that is written there fails.
Given('its installation of {string} fails', function (part: string) {
  const file = join(fixture(this).root, 'fail');
  writeFileSync(file, part);
  change(this, { FAIL_FILE: file });
});

Given('the operator chose no runtime root', function () {
  change(this, { ARCHITECT_OS_RUNTIME_ROOT: undefined });
});

const startOf = (pid: number) =>
  `${pid} ${execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim()}`;

Given('another process is installing it', function () {
  mkdirSync(join(fixture(this).data, 'engine'));
  // The process that runs the scenarios plays the other session.
  writeFileSync(join(fixture(this).data, 'engine', 'setup.lock'), startOf(process.pid));
});

When(/^(?:it|the installation works again and it) calls setup$/, async function () {
  const file = join(fixture(this).root, 'fail');
  if (this.state['answer'] !== undefined && existsSync(file)) rmSync(file);
  writeFileSync(fixture(this).log, '');
  this.state['answer'] = await call(this, 'setup');
});

When('that other process is gone and it calls setup', async function () {
  // The number of a process that ended is given to another one: the time it began tells them apart.
  const lock = join(fixture(this).data, 'engine', 'setup.lock');
  writeFileSync(lock, `${process.pid} Thu Jan  1 00:00:00 1970`);
  this.state['answer'] = await call(this, 'setup');
});

Then('the client was told each part before it started:', function (table: DataTable) {
  assert.deepEqual(stored<string[]>(this, 'heard'), table.raw().flat());
});

Then('the engine is the commit of the plugin, not the head of the main branch', function () {
  const { engine, plugin } = fixture(this);
  const head = execFileSync('git', ['-C', engine, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  assert.equal(head.slice(0, 12), basename(plugin));
  assert.equal(existsSync(join(engine, 'later')), false);
  assert.deepEqual(readdirSync(join(engine, '..')).sort(), [basename(plugin), `${basename(plugin)}.json`]);
});

Then('the installers received their own Node, then the installation, Spec and Codebase', function () {
  const { engine } = fixture(this);
  const [node, workstation, spec, codebase, ...more] = installers(this);
  assert.equal(node, `fetch-node ${process.platform}-${process.arch}`);
  assert.equal(workstation, 'install-workstation');
  assert.equal(spec, 'aos -- node --import tsx scripts/provision-spec.mjs');
  const place = `${engine}/.codebase-producer/`;
  assert.ok(codebase!.startsWith(`aos -- sh tools/runtime/provision-codebase.sh --pinned ${place}`));
  assert.deepEqual(more, []);
});

Then(
  'setup and status both say that nothing is missing and that prepare_project comes next',
  async function () {
    const { text, isError } = stored<{ text: string; isError: boolean }>(this, 'answer');
    assert.equal(isError, false, text);
    const said = await statusOf(this);
    assert.deepEqual(JSON.parse(text), said);
    const { engine, plugin, runtime } = fixture(this);
    assert.deepEqual(said, {
      engine: { from: 'installed', commit: basename(plugin), directory: engine },
      pins: { spec: SPEC_COMMIT, codebase: '0.16.0' },
      runtime_root: runtime,
      missing: [],
      next: 'prepare_project',
    });
  },
);

Then('a second setup starts nothing', async function () {
  writeFileSync(fixture(this).log, '');
  const { isError } = await call(this, 'setup');
  assert.deepEqual([isError, installers(this), stored(this, 'heard')], [false, [], []]);
});

Then(/^status says that (.+) is missing and that setup comes next$/, async function (missing: string) {
  const said = await statusOf(this);
  assert.deepEqual([said.missing.join(', '), said.next], [missing, 'setup']);
});

const PART_OF: [RegExp, string][] = [
  [/^install-workstation$/, 'runtime'],
  [/provision-spec/, 'spec'],
  [/provision-codebase/, 'codebase'],
];

Then(/^only (.+) was installed$/, async function (parts: string) {
  const installed = installers(this).map((line) => PART_OF.find(([form]) => form.test(line))?.[1]);
  assert.deepEqual(
    installed.filter((part) => part !== undefined),
    parts.split(', '),
  );
  assert.deepEqual((await statusOf(this)).missing, []);
});

Then('no engine is left in the data directory', function () {
  assert.deepEqual(readdirSync(join(fixture(this).data, 'engine')), []);
});

Then(
  'the runtime root is the private directory of the home, for the engine as for the command of the person',
  async function () {
    const root = join(fixture(this).env['HOME']!, '.architect-os-runtime');
    const said = await statusOf(this);
    assert.deepEqual([said.runtime_root, said.missing], [root, []]);
    assert.ok(existsSync(root));
  },
);

Then('the engine the operator named was installed in place, without a Node of its own', async function () {
  const { engine } = fixture(this);
  const { from, directory } = (await statusOf(this)).engine;
  assert.deepEqual([from, directory], ['named', engine]);
  assert.equal(installers(this)[0], 'install-workstation');
  assert.equal(existsSync(join(engine, '.aos-bundle')), false);
  assert.equal(existsSync(join(engine, '.git')), false);
});

const DAY_SECONDS = 24 * 60 * 60;

Given('these other engines are in the data directory:', function (table: DataTable) {
  const folder = join(fixture(this).data, 'engine');
  for (const { engine, 'last used': used, installed } of table.hashes()) {
    const directory = join(folder, engine!);
    const codebase = join(directory, '.codebase-producer', 'digest');
    mkdirSync(codebase, { recursive: true });
    writeFileSync(join(codebase, 'ai-architect-mcp-codebase'), '');
    chmodSync(codebase, 0o500);
    const record = `${directory}.json`;
    if (installed === 'yes') writeFileSync(record, '{}');
    const last = Date.now() / 1000 - Number.parseInt(used!, 10) * DAY_SECONDS;
    utimesSync(installed === 'yes' ? record : directory, last, last);
  }
});

When('the plugin uses its engine', async function () {
  const { isError, text } = await call(this, 'verify');
  assert.equal(isError, false, text);
});

Then('the engines left are its own, {string} and {string}', function (one: string, two: string) {
  const { data, plugin } = fixture(this);
  const left = readdirSync(join(data, 'engine')).map((name) => name.replace(/\.json$/, ''));
  assert.deepEqual([...new Set(left)].sort(), [basename(plugin), one, two].sort());
});

When('the lockfile of the engine changes and it calls setup', async function () {
  appendFileSync(join(fixture(this).engine, 'package-lock.json'), '\n');
  writeFileSync(fixture(this).log, '');
  this.state['answer'] = await call(this, 'setup');
});
