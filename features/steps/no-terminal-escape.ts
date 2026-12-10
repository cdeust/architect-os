import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/** A text file that must hold an ESC byte, and why. None does: a fixture composes its sequence at run time. */
const ALLOWED: Readonly<Record<string, string>> = {};

const ESC = 0x1b;
const NUL = 0x00;

const gitEnv = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };

/**
 * The regular text files git tracks or would track (not ignored) under `root` that hold an ESC byte. A file with a NUL
 * byte is binary, as git judges it, and is not read: an image may hold 0x1b as data.
 */
function escapesOf(root: string): string[] {
  const names = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: root,
    env: gitEnv,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
    .split('\0')
    .filter((name) => name !== '');
  const found: string[] = [];
  for (const name of names) {
    const stat = lstatSync(join(root, name), { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const bytes = readFileSync(join(root, name));
    if (bytes.includes(NUL)) continue;
    if (bytes.includes(ESC)) found.push(name);
  }
  return found;
}

When(
  'I read every text file git tracks or would track in the repository for terminal control bytes',
  function () {
    this.state['terminal escapes'] = escapesOf(ROOT);
  },
);

When(
  'I read every text file git tracks or would track in that repository for terminal control bytes',
  function () {
    this.state['terminal escapes'] = escapesOf(stored<string>(this, 'escape repository'));
  },
);

Then('no text file holds an ESC byte outside the allow-list', function () {
  const outside = stored<string[]>(this, 'terminal escapes').filter((name) => !Object.hasOwn(ALLOWED, name));
  assert.deepEqual(outside, []);
});

Then('the allow-list of terminal control bytes is empty', function () {
  assert.deepEqual(ALLOWED, {});
});

Given(
  'a repository whose file {string} holds a colour code of a terminal, beside a binary file that holds one',
  function (file: string) {
    const root = mkdtempSync(join(tmpdir(), 'aos-escapes-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: root, env: gitEnv });
    mkdirSync(dirname(join(root, file)), { recursive: true });
    // Composed at run time: this source holds no ESC byte.
    const esc = String.fromCharCode(ESC);
    writeFileSync(join(root, file), `${esc}[32m12:00:00 INFO${esc}[39m Done\n`);
    writeFileSync(join(root, 'image.bin'), Buffer.from([0x89, NUL, ESC, 0x41]));
    writeFileSync(join(root, 'clean.txt'), 'nothing here\n');
    this.state['escape repository'] = root;
  },
);

Then('only the file {string} is found to hold an ESC byte', function (file: string) {
  assert.deepEqual(stored<string[]>(this, 'terminal escapes'), [file]);
});
