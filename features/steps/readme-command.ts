import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// features/repository/readme-command.feature: the last command of the block of the README, as a reader copies it, run
// before an ./aos that writes down the root and the arguments it received.

/** The folder the installer makes under the home (scripts/install-workstation). */
const RUNTIME = '.architect-os-runtime';

interface Reader {
  home: string;
  runtime: string;
  folder: string;
}

Given(
  /^a home that is (a folder|a symbolic link), where the installer made the runtime$/,
  function (kind: string) {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'aos-readme-')));
    this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    const [physical, folder] = [join(base, 'home'), join(base, 'architect-os')];
    mkdirSync(join(physical, RUNTIME), { recursive: true });
    mkdirSync(folder);
    symlinkSync(join(ROOT, 'docs'), join(folder, 'docs'));
    writeFileSync(
      join(folder, 'aos'),
      '#!/bin/sh\nprintf \'%s\\n\' "$ARCHITECT_OS_RUNTIME_ROOT" "$@" > received\n',
    );
    chmodSync(join(folder, 'aos'), 0o755);
    const home = kind === 'a folder' ? physical : join(base, 'linked-home');
    if (home !== physical) symlinkSync(physical, home);
    this.state['reader'] = { home, runtime: join(physical, RUNTIME), folder } satisfies Reader;
  },
);

/** The command of the README that sets the runtime, from its first line to the end of its block. */
function planCommand(): string {
  const command = /^ARCHITECT_OS_RUNTIME_ROOT=[\s\S]*?(?=^```$)/m.exec(
    readFileSync(join(ROOT, 'README.md'), 'utf8'),
  )?.[0];
  assert.ok(command, 'the README holds no command that sets ARCHITECT_OS_RUNTIME_ROOT');
  return command;
}

When(/^(\/bin\/\w+) runs the command of the README that shows a first Plan$/, function (shell: string) {
  const { home, folder } = stored<Reader>(this, 'reader');
  const run = spawnSync(shell, ['-c', planCommand()], {
    cwd: folder,
    encoding: 'utf8',
    env: { HOME: home, PATH: '/usr/bin:/bin' },
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  this.state['received'] = readFileSync(join(folder, 'received'), 'utf8').trimEnd().split('\n');
});

Then(/^\.\/aos received the physical path of that runtime as ARCHITECT_OS_RUNTIME_ROOT$/, function () {
  assert.equal(stored<string[]>(this, 'received')[0], stored<Reader>(this, 'reader').runtime);
});

Then(
  /^\.\/aos received "(.+)" and three JSON files of the tree: define, proposal, policy$/,
  function (words: string) {
    const { folder } = stored<Reader>(this, 'reader');
    const [, ...received] = stored<string[]>(this, 'received');
    const command = words.split(' ');
    assert.deepEqual(received.slice(0, command.length), command);
    const files = received.slice(command.length);
    assert.deepEqual(
      files,
      ['define', 'proposal', 'policy'].map((name) => `docs/examples/first-plan/${name}.json`),
    );
    for (const file of files) JSON.parse(readFileSync(join(folder, file), 'utf8'));
  },
);
