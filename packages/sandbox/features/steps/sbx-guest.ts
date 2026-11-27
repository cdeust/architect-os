import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, PKG, Then, When, stored, type SandboxWorld } from './helpers.js';

// The reserved binds of the SBX guest, computed by the guest's own function in a host Python: no VM, no client.
const EMPTY = '/var/empty-fixture';

interface Guest {
  work: string;
  outside: string;
  binds?: string[];
  refusal?: string;
}
const guestOf = (world: SandboxWorld) => stored<Guest>(world, 'guest');

Given('a guest worktree holding {string}', function (entries: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-guest-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  mkdirSync(work);
  mkdirSync(join(root, 'outside'));
  for (const name of entries.split(' ')) mkdirSync(join(work, name));
  this.state['guest'] = { work, outside: join(root, 'outside') } satisfies Guest;
});

Given('the guest worktree has nothing more', function () {});

Given('the guest worktree has {string} as a link outside', function (name: string) {
  const guest = guestOf(this);
  symlinkSync(guest.outside, join(guest.work, name));
});

When('the guest computes its reserved binds', function () {
  const guest = guestOf(this);
  const script = [
    'import importlib.util, json, sys',
    'from pathlib import Path',
    'spec = importlib.util.spec_from_file_location("guest", sys.argv[1])',
    'guest = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(guest)',
    'try:',
    '    print(json.dumps({"binds": guest.reserved_binds(Path(sys.argv[2]), sys.argv[3])}))',
    'except ValueError as error:',
    '    print(json.dumps({"refusal": str(error)}))',
  ].join('\n');
  const out = JSON.parse(
    execFileSync(
      'python3',
      ['-I', '-B', '-c', script, join(PKG, 'sbx', 'codex-guest.py'), guest.work, EMPTY],
      {
        encoding: 'utf8',
      },
    ),
  ) as { binds?: string[]; refusal?: string };
  Object.assign(guest, out);
});

/** The binds as triples: option, source, destination. */
const triples = (binds: readonly string[]): string[][] =>
  Array.from({ length: binds.length / 3 }, (_, i) => binds.slice(3 * i, 3 * i + 3));

Then('the guest binds read-only {string} onto themselves', function (names: string) {
  const guest = guestOf(this);
  assert.deepEqual(
    triples(guest.binds!),
    names.split(' ').map((name) => ['--ro-bind', join(guest.work, name), join(guest.work, name)]),
  );
});

Then('the guest binds the empty directory read-only onto {string}', function (names: string) {
  const guest = guestOf(this);
  const bound = triples(guest.binds!);
  for (const name of names.split(' '))
    assert.ok(
      bound.some(
        ([option, source, target]) =>
          option === '--ro-bind' && source === EMPTY && target === join(guest.work, name),
      ),
      `${name} is not bound empty`,
    );
  assert.ok(bound.some(([, , target]) => target === join(guest.work, 'reflection')));
});

Then('the guest refuses with {string}', function (reason: string) {
  assert.equal(guestOf(this).refusal, reason);
});
