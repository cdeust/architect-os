import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tokenConfiguration } from '../../src/infrastructure/git-repository.js';
import { FORK, logText, scene, type Scene } from './fork-command.js';
import { Given, Then } from './support.js';

// The credentials of a delivery from a fork, and the access to both repositories (fork-command.feature).

/** The shape of no credential: what the host would give the client of the forge. */
const TOKEN = 'offline-token-of-the-scenario';

Given('the host of the fork delivery gives a token to the client of the forge', function () {
  scene(this).env['GH_TOKEN'] = TOKEN;
});

const remoteCalls = (s: Scene): string[] =>
  readFileSync(`${s.gitProgram}.calls`, 'utf8').trimEnd().split('\n');

Then(
  'git received the token for {string} with every call to the fork, and with no other',
  function (served: string) {
    const given = tokenConfiguration({ token: TOKEN, address: served });
    const count = Number(given['GIT_CONFIG_COUNT']);
    const entries = Array.from(
      { length: count },
      (_, index) => `${given[`GIT_CONFIG_KEY_${index}`]}=${given[`GIT_CONFIG_VALUE_${index}`]}|`,
    ).join('');
    const calls = remoteCalls(scene(this));
    const toFork = calls.filter((call) => / fork( |$)/.test(call));
    assert.ok(toFork.length > 2 && calls.length > toFork.length);
    for (const call of calls)
      assert.equal(
        call.startsWith(`${entries} `),
        toFork.includes(call),
        call.replaceAll(entries, '<token>'),
      );
  },
);

Then('git received no token', function () {
  for (const call of remoteCalls(scene(this))) assert.ok(call.startsWith(' '), call);
});

Then('the token is in no argument, no output, no log and no file of the fork delivery', function () {
  const s = scene(this);
  const encoded = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  const calls = remoteCalls(s).map((call) => call.slice(call.indexOf('| ') + 1));
  const seen = [
    s.stdout,
    s.stderr,
    logText(s),
    readFileSync(`${s.answers}.argv`, 'utf8'),
    ...calls,
    readFileSync(join(s.work, '.git/config'), 'utf8'),
  ].join('\n');
  assert.ok(!seen.includes(TOKEN) && !seen.includes(encoded));
});

// What `--access` finds.

Given('the client of the forge cannot read the fork', function () {
  const { answers } = scene(this);
  writeFileSync(answers, JSON.stringify({ [`repos/${FORK}`]: { exit: 1, stdout: '{}' } }));
});

Given('git cannot reach the fork', function () {
  rmSync(scene(this).fork, { recursive: true });
});

Given('the remote of the fork is {string}', function (url: string) {
  const { work, git } = scene(this);
  git(work, 'remote', 'set-url', 'fork', url);
});

Given('the target of the fork delivery is missing', function () {
  rmSync(scene(this).target);
});

Given('the descriptive file of the fork delivery is missing', function () {
  const s = scene(this);
  s.config = join(s.home, 'missing.json');
});

Given('the configuration handed to the fork delivery is malformed', function () {
  scene(this).env['ARCHITECT_OS_HOST_XDG_CONFIG_HOME'] = 'other';
});

Given('the git of the fork delivery cannot be run', function () {
  scene(this).gitProgram = '/no/such/git';
});
