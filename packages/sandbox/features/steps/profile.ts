import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getDefaultWritePaths } from '@anthropic-ai/sandbox-runtime';
import { generateProxyEnvVars } from '@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js';
import type { DataTable } from '@cucumber/cucumber';
import {
  closedEnv,
  isWritable,
  loadTemplate,
  parseTemplate,
  resolveProfile,
  type ProfileTemplate,
  type ProfileVariables,
  type ResolvedProfile,
} from '../../src/profile.js';
import { Then, When, PKG, assertMatches, messageMatches, stored, type SandboxWorld } from './helpers.js';

const PROFILES = join(PKG, 'profiles');
const committed = (): Record<string, any> =>
  JSON.parse(readFileSync(join(PROFILES, 'builder.json'), 'utf8')) as Record<string, any>;

const VARS: ProfileVariables = {
  home: '/h',
  runtime: '/rt',
  repo: '/r',
  worktree: '/r/.claude/worktrees/w',
  worktreeName: 'w',
  tmp: '/t/aos/tmp',
  config: '/t/aos/config',
  sandboxes: '/t',
  inputs: '/r/.claude/worktrees/w',
  authProxyPort: '4321',
  sessionToken: 'session-token',
};

// Named defects of the committed file, one per row of the "rejects a broken copy" Examples.
const DEFECTS: Record<string, (t: Record<string, any>) => unknown> = {
  'a weakening option': (t) => (t['srt']['enableWeakerNestedSandbox'] = true),
  'a misspelt key [T-01]': (t) => (t['srt']['network']['strictAllowlistt'] = true),
  'filesystem.disabled': (t) => (t['srt']['filesystem']['disabled'] = true),
  allowGitConfig: (t) => (t['srt']['filesystem']['allowGitConfig'] = true),
  'an API key passed through': (t) => t['env']['pass'].push('ANTHROPIC_API_KEY'),
  'a config dir set': (t) => (t['env']['set']['CLAUDE_CONFIG_DIR'] = '/x'),
  'NO_PROXY passed through': (t) => t['env']['pass'].push('NO_PROXY'),
  'a literal token written in the file': (t) =>
    (t['env']['set']['CLAUDE_CODE_OAUTH_TOKEN'] = 'sk-ant-literal'),
  'a base URL to another host': (t) =>
    (t['env']['set']['ANTHROPIC_BASE_URL'] = 'https://evil.example/${authProxyPort}'),
  'a host Claude variable passed through': (t) => t['env']['pass'].push('CLAUDE_CODE_OAUTH_TOKEN'),
  'a literal API key written in the file': (t) => (t['env']['set']['ANTHROPIC_API_KEY'] = 'sk-ant-literal'),
};

const template = (w: SandboxWorld) => stored<ProfileTemplate>(w, 'template');
const resolved = (w: SandboxWorld) => stored<ResolvedProfile>(w, 'resolved');
const column = (table: DataTable) => table.raw().map((row) => row[0] as string);
const pairs = (table: DataTable) =>
  Object.fromEntries(table.raw().map(([k, v]) => [k as string, v as string]));

When('I load the committed {word} profile', function (name: string) {
  this.state['template'] = loadTemplate(PROFILES, name);
});

When('I resolve the profile with the test variables', function () {
  this.state['resolved'] = resolveProfile(template(this), VARS);
});

/** The variables of a platform process: a disposable cwd instead of a worktree, and the ports and token of its launcher. */
const PLATFORM_VARS: ProfileVariables = {
  ...VARS,
  worktree: '/t/aos/work',
  repo: '/p',
  callbackPort: '8080',
  brokerPort: '8084',
  taskToken: 'task-token',
  graph: '/t/aos/graph',
};

When('I resolve the profile with the variables of a platform process', function () {
  this.state['resolved'] = resolveProfile(template(this), PLATFORM_VARS);
});

When('I break a copy of the committed {word} profile with {}', function (name: string, defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = JSON.parse(readFileSync(join(PROFILES, `${name}.json`), 'utf8')) as Record<string, any>;
  breakIt(broken);
  this.state['broken'] = broken;
});

When(
  'I load a copy of the committed {word} profile that no longer closes {string}',
  function (name: string, folder: string) {
    const copy = structuredClone(loadTemplate(PROFILES, name));
    const { filesystem } = copy.srt;
    assert.ok(filesystem.denyWrite.includes(folder));
    filesystem.denyWrite = filesystem.denyWrite.filter((path) => path !== folder);
    this.state['broken'] = copy;
  },
);

/** Every committed profile, by its name: a seventh file is checked too. */
function committedNames(): string[] {
  const names = readdirSync(PROFILES).map((file) => file.replace(/\.json$/, ''));
  assert.ok(names.includes('codebase'));
  return names;
}

/** What srt opens to every process and that keeps nothing: the standard streams and three macOS devices. */
const DEVICES = [
  '/dev/stdout',
  '/dev/stderr',
  '/dev/null',
  '/dev/tty',
  '/dev/dtracehelper',
  '/dev/autofs_nowait',
];

/** The TMPDIR the pinned srt gives a process it starts with this CLAUDE_CODE_TMPDIR in its own environment. */
function tmpdirFromSrt(folder: string | undefined): string | undefined {
  const before = process.env['CLAUDE_CODE_TMPDIR'];
  const set = (value: string | undefined) => {
    if (value === undefined) delete process.env['CLAUDE_CODE_TMPDIR'];
    else process.env['CLAUDE_CODE_TMPDIR'] = value;
  };
  set(folder);
  try {
    const line = generateProxyEnvVars().find((entry) => entry.startsWith('TMPDIR='));
    return line?.slice('TMPDIR='.length);
  } finally {
    set(before);
  }
}

Then('the pinned srt gives each committed profile {string} as its TMPDIR', function (folder: string) {
  for (const name of committedNames()) {
    const { env } = resolveProfile(loadTemplate(PROFILES, name), PLATFORM_VARS);
    assert.equal(tmpdirFromSrt(env.set['CLAUDE_CODE_TMPDIR']), folder, name);
  }
});

Then('the pinned srt gives {string} to a profile that does not name its folder', function (folder: string) {
  assert.equal(tmpdirFromSrt(undefined), folder);
});

When(
  'I load a copy of the committed codebase profile whose CLAUDE_CODE_TMPDIR is {}',
  function (value: string) {
    const copy = structuredClone(loadTemplate(PROFILES, 'codebase'));
    if (value === 'absent') delete copy.env.set['CLAUDE_CODE_TMPDIR'];
    else copy.env.set['CLAUDE_CODE_TMPDIR'] = value;
    this.state['broken'] = copy;
  },
);

Then(
  'each committed profile leaves writable none of the folders the pinned srt opens by itself',
  function () {
    for (const name of committedNames()) {
      const { filesystem } = resolveProfile(loadTemplate(PROFILES, name), {
        ...PLATFORM_VARS,
        home: homedir(),
      }).settings;
      const { denyRead, allowRead, denyWrite } = filesystem;
      const opened = getDefaultWritePaths({ denyRead, ...(allowRead ? { allowRead } : {}) }).filter(
        (path) => !DEVICES.includes(path),
      );
      assert.ok(opened.length > 0, 'the engine names no folder it opens by itself');
      assert.deepEqual(
        opened.filter((path) => !denyWrite.some((root) => path === root || path.startsWith(`${root}/`))),
        [],
        name,
      );
    }
  },
);

Then('the profile grants at least one write path', function () {
  assert.ok(template(this).srt.filesystem.allowWrite.length > 0);
});

Then('the profile allows writing to at least:', function (table: DataTable) {
  const allowed = template(this).srt.filesystem.allowWrite;
  for (const path of column(table)) assert.ok(allowed.includes(path), `${path} is not in allowWrite`);
});

Then('the profile allows writing to nothing under {string}', function (prefix: string) {
  assert.deepEqual(
    template(this).srt.filesystem.allowWrite.filter((p) => p.startsWith(prefix)),
    [],
  );
});

Then('the profile denies writing to exactly:', function (table: DataTable) {
  assert.deepEqual(template(this).srt.filesystem.denyWrite, column(table));
});

Then('the profile denies reading exactly:', function (table: DataTable) {
  assert.deepEqual(template(this).srt.filesystem.denyRead, column(table));
});

Then('the profile denies reading exactly what the committed {word} profile denies', function (other: string) {
  const denied = loadTemplate(PROFILES, other).srt.filesystem.denyRead;
  assert.ok(denied.length > 0);
  assert.deepEqual(template(this).srt.filesystem.denyRead, denied);
});

Then('the profile allows reading exactly:', function (table: DataTable) {
  assert.deepEqual(template(this).srt.filesystem.allowRead, column(table));
});

Then('the profile allows a pseudo-terminal', function () {
  assert.equal(template(this).srt.allowPty, true);
});

Then('the profile allows no pseudo-terminal', function () {
  assert.notEqual(template(this).srt.allowPty, true);
});

Then('the profile sets the variable {string} to {string}', function (name: string, value: string) {
  assert.equal(template(this).env.set[name], value);
});

Then('the profile unsets exactly the variables:', function (table: DataTable) {
  assert.deepEqual(template(this).env.unset, column(table));
});

Then('the profile allows the network domains exactly:', function (table: DataTable) {
  assert.deepEqual(template(this).srt.network.allowedDomains, column(table));
});

Then('the profile sets the variables:', function (table: DataTable) {
  assertMatches(template(this).env.set, pairs(table));
});

Then('the resolved file {string} equals {string}', function (file: string, json: string) {
  assert.deepEqual(resolved(this).files[file], JSON.parse(json));
});

Then('the resolved file {string} contains {string}', function (file: string, json: string) {
  assertMatches(resolved(this).files[file], JSON.parse(json));
});

Then('none of these paths is writable:', function (table: DataTable) {
  const { settings } = resolved(this);
  for (const path of column(table)) assert.equal(isWritable(settings, path), false, path);
});

Then('all of these paths are writable:', function (table: DataTable) {
  const { settings } = resolved(this);
  for (const path of column(table)) assert.equal(isWritable(settings, path), true, path);
});

When('I break a copy of the committed profile with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = committed();
  breakIt(broken);
  this.state['broken'] = broken;
});

Then('parsing the broken profile fails with {string}', function (pattern: string) {
  assert.throws(() => parseTemplate(stored(this, 'broken')), messageMatches(pattern));
});

Then('loading the profile {string} fails with {string}', function (name: string, pattern: string) {
  assert.throws(() => loadTemplate(PROFILES, name), messageMatches(pattern));
});

Then('the resolved profile contains no {string} placeholder', function (marker: string) {
  assert.ok(!JSON.stringify(resolved(this)).includes(marker));
});

Then('the resolved write denials include {string}', function (path: string) {
  assert.ok(resolved(this).settings.filesystem.denyWrite.includes(path));
});

Then('the resolved environment sets {string} to {string}', function (name: string, value: string) {
  assert.equal(resolved(this).env.set[name], value);
});

Then('the resolved network domains include {string}', function (domain: string) {
  assert.ok(resolved(this).settings.network.allowedDomains.includes(domain));
});

/** Resolves a copy of the committed file after `change`; the failure (or null) is kept for the Then step. */
function resolveCopy(world: SandboxWorld, change: (copy: Record<string, any>) => void): void {
  const copy = committed();
  change(copy);
  try {
    resolveProfile(parseTemplate(copy), VARS);
    world.state['resolveError'] = null;
  } catch (error) {
    world.state['resolveError'] = error;
  }
}

When('I resolve a copy of the profile with {string} added to allowWrite', function (path: string) {
  resolveCopy(this, (copy) => copy['srt']['filesystem']['allowWrite'].push(path));
});

When('I resolve a copy of the profile with a file {string} outside allowWrite', function (file: string) {
  resolveCopy(this, (copy) => (copy['files'][file] = {}));
});

Then('resolving it fails with {string}', function (pattern: string) {
  const error = stored<unknown>(this, 'resolveError');
  assert.ok(error !== null, 'resolving did not fail');
  messageMatches(pattern)(error);
});

When('I build the closed environment from the host environment:', function (table: DataTable) {
  this.state['closedEnv'] = closedEnv(resolved(this), pairs(table));
});

Then('the closed environment is exactly:', function (table: DataTable) {
  assert.deepEqual(stored(this, 'closedEnv'), pairs(table));
});

Then('the profile allows writing to exactly:', function (table: DataTable) {
  assert.deepEqual(template(this).srt.filesystem.allowWrite, column(table));
});

Then('the profile passes exactly the variables:', function (table: DataTable) {
  assert.deepEqual(template(this).env.pass, column(table));
});

Then('the profile sets exactly the variables:', function (table: DataTable) {
  assert.deepEqual(template(this).env.set, pairs(table));
});

Then('the resolved network domains are exactly {string}', function (domains: string) {
  assert.deepEqual(resolved(this).settings.network.allowedDomains, domains.split(', '));
});

// I4 (docs/design/exigences-spec.md): the build reads the history of the repository itself, on demand.
Then('the profile lets a session read the history of the repository', function () {
  const { srt, files } = template(this);
  // Only what `git log` reads: the objects, the references and HEAD. A denial of `.git/config`, which can hold a
  // credential of the forge, stays possible.
  const history = ['objects', 'refs', 'HEAD'].flatMap((part) => [
    `\${repo}/.git/${part}`,
    `\${worktree}/.git/${part}`,
  ]);
  const covers = (denied: string, path: string) => path === denied || path.startsWith(`${denied}/`);
  assert.deepEqual(
    srt.filesystem.denyRead.filter((denied: string) => history.some((path) => covers(denied, path))),
    [],
    'a read of the history of the repository is denied',
  );
  const settings = files['${config}/settings.json'] as { permissions: { deny: string[] } };
  const denied = settings.permissions.deny;
  assert.deepEqual(
    denied.filter((rule) => rule.startsWith('Bash(git ')),
    ['Bash(git push *)', 'Bash(git config *)'],
    'a git command other than push and config is refused',
  );
});
