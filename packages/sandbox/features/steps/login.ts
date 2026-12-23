import assert from 'node:assert/strict';
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { hostCredential, loginFile } from '../../src/host-credential.js';
import { loadTemplate } from '../../src/profile.js';
import { Given, PKG, Then, When, stored, type SandboxWorld } from './helpers.js';

// packages/sandbox/features/host-credential.feature: the login of Claude Code, read from the keychain, else from its
// private file. Every keychain is a program of the scenario and every login file is in the scenario's folder: the
// login of the machine that runs this is never read.

function folderOf(world: SandboxWorld): string {
  const known = world.state['loginFolder'] as string | undefined;
  if (known !== undefined) return known;
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'aos-login-')));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  world.state['loginFolder'] = folder;
  return folder;
}

const login = (accessToken: string, expiresAt?: number) =>
  JSON.stringify({ claudeAiOauth: { accessToken, ...(expiresAt !== undefined && { expiresAt }) } });

/** The keychain command of the scenario: a program that prints or refuses, or one that is not there. */
Given(/^a keychain command that (does not exist|exits with \d+|gives .+)$/, function (does: string) {
  const program = join(folderOf(this), 'keychain');
  const token = /^gives "(.+)"$/.exec(does)?.[1];
  const code = /^exits with (\d+)$/.exec(does)?.[1];
  const body =
    token !== undefined ? `echo '${login(token)}'` : code !== undefined ? `exit ${code}` : `echo '{}'`;
  if (does !== 'does not exist') writeFileSync(program, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  this.state['argv'] = [program];
});

const HELD: Readonly<Record<string, string>> = {
  'is not JSON': 'fake-file',
  'holds no login': '{"claudeAiOauth":{}}',
};

Given(/^a login file that (is absent|is not JSON|holds no login|gives .+)$/, function (holds: string) {
  const file = (this.state['loginFile'] = join(folderOf(this), '.credentials.json'));
  if (holds === 'is absent') return;
  const [, token, rest = ''] = /^gives "(.+)"(.*)$/.exec(holds) ?? [];
  const until = /^ until (\d+)/.exec(rest)?.[1];
  let text = HELD[holds] ?? login(token!, until === undefined ? undefined : Number(until));
  if (rest.endsWith(' beside other keys')) text = JSON.stringify({ ...JSON.parse(text), mcpOAuth: {} });
  writeFileSync(file, text);
  chmodSync(file, rest === ', read by others' ? 0o644 : 0o600);
  const second = join(folderOf(this), 'second');
  if (rest === ' under two names') linkSync(file, second);
  if (rest !== ' through a link') return;
  renameSync(file, second);
  symlinkSync(second, file);
});

When('I select the host credential with env {string} and that login file', function (json: string) {
  const { source } = hostCredential(
    JSON.parse(json) as Record<string, string | undefined>,
    stored<string[]>(this, 'argv'),
    undefined,
    stored<string>(this, 'loginFile'),
  );
  this.state['source'] = source;
});

const usualFolder = () => join(realpathSync.native(userInfo().homedir), '.claude');

Then('the login file is .claude\\/.credentials.json under the real home of the account', function () {
  assert.notEqual(process.env['HOME'], dirname(usualFolder()));
  assert.equal(loginFile(), join(usualFolder(), '.credentials.json'));
});

Then('each of the six profiles denies the reading of the folder of the login file', function () {
  const profiles = ['builder', 'checker', 'codebase', 'module', 'reviewer', 'worker'];
  for (const name of profiles) {
    const { denyRead } = loadTemplate(join(PKG, 'profiles'), name).srt.filesystem;
    assert.ok(denyRead.includes('${home}/.claude'), name);
  }
});

Then(
  'selecting the login with CLAUDE_CONFIG_DIR at {string} and the mode {string} gives {string}',
  function (named: string, mode: string, result: string) {
    const folders: Record<string, string | undefined> = {
      unset: undefined,
      empty: '',
      'the usual': usualFolder(),
      'the usual, a slash': usualFolder() + '/',
    };
    const env = {
      ARCHITECT_OS_CLAUDE_AUTH: mode,
      CLAUDE_CONFIG_DIR: named in folders ? folders[named] : named,
    };
    const selected = () =>
      hostCredential(env, stored<string[]>(this, 'argv'), undefined, stored<string>(this, 'loginFile'))
        .scheme;
    if (!result.startsWith('CLAUDE_CONFIG_DIR_UNSUPPORTED')) assert.equal(selected(), result);
    else assert.throws(selected, { message: result.replace('<home>/.claude', usualFolder()) });
  },
);
