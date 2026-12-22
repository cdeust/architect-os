import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ARCHITECTURE_DIR } from '../support/architecture-files.js';
import { MODEL_DIR } from '../support/diagram-model.js';
import { ISOLATION_FILE, PROFILES_DIR } from '../support/isolation-image.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The two commands that write the views, each started as its line of package.json starts it, on a copy one of whose
// files is broken (features/arch/isolation-diagram.feature).

type Json = Record<string, unknown>;

/** What each command reads, copied under a root of its own. */
const COPIES: Record<string, (root: string) => void> = {
  'diagram:isolation': (root) => {
    cpSync(join(ROOT, PROFILES_DIR), join(root, PROFILES_DIR), { recursive: true });
    mkdirSync(join(root, dirname(ISOLATION_FILE)), { recursive: true });
    cpSync(join(ROOT, ISOLATION_FILE), join(root, ISOLATION_FILE));
  },
  'diagram:architecture': (root) => cpSync(join(ROOT, MODEL_DIR), root, { recursive: true }),
};

function edit(path: string, change: (file: Json) => void): void {
  const file = JSON.parse(readFileSync(path, 'utf8')) as Json;
  change(file);
  writeFileSync(path, JSON.stringify(file));
}

const DEFECTS: Record<string, (root: string) => void> = {
  'a last card without its title': (root) =>
    edit(join(root, ISOLATION_FILE), (file) => void ((file['common'] as Json)['title'] = '')),
  'a frame without its kicker': (root) =>
    edit(join(root, ARCHITECTURE_DIR, 'frame.json'), (file) => void delete file['kicker']),
  'no words of the view': (root) => rmSync(join(root, ISOLATION_FILE)),
};

Given('a temporary copy of the files of {string}, with {}', function (command: string, defect: string) {
  const root = mkdtempSync(join(tmpdir(), 'aos-diagram-command-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  COPIES[command]!(root);
  DEFECTS[defect]!(root);
  this.state['commandRoot'] = root;
});

When('the command {string} is run on the copy', function (command: string) {
  const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const run = spawnSync('sh', ['-c', `${scripts[command]!} "$0"`, stored<string>(this, 'commandRoot')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.ifError(run.error);
  this.state['command'] = run;
});

const TRACE = /^ {4}at /m;

interface Ended {
  status: number | null;
  stdout: string;
  stderr: string;
}

Then(/^the command exits with 2, says "(.*)" and shows no trace of the code$/, function (reason: string) {
  const { status, stdout, stderr } = stored<Ended>(this, 'command');
  assert.equal(status, 2, stderr);
  assert.equal(stdout, '');
  assert.ok(stderr.split('\n').includes(reason), stderr);
  assert.doesNotMatch(stderr, TRACE);
});

Then('the command exits with 1 and shows the trace of {string}', function (code: string) {
  const { status, stderr } = stored<Ended>(this, 'command');
  assert.equal(status, 1, stderr);
  assert.ok(stderr.includes(code), stderr);
  assert.match(stderr, TRACE);
});
