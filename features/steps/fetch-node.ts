import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

interface Fetch {
  readonly root: string;
  readonly engine: string;
  readonly downloads: string;
  readonly served: string;
  readonly archive: string;
  readonly env: Record<string, string>;
}

const VERSION = '26.0.0';
const TARGET = `${process.platform}-${process.arch}`;
const NODE = '#!/bin/sh\necho scenario node\n';
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

/** curl as the script calls it: it goes on from what the output holds (`--continue-at -`), and stops where CUT says. */
const STAND_IN_CURL = `#!/bin/sh
set -eu
for url in "$@"; do :; done
case " $* " in *" --continue-at - "*) ;; *) exit 2 ;; esac
while [ "$#" -gt 0 ]; do [ "$1" = --output ] && output=$2; shift; done
from=0
if [ -f "$output" ]; then from=$(wc -c < "$output"); fi
printf '%s from %d\\n' "$url" "$from" >> "$LOG"
if [ "$from" = 0 ] && [ -n "$CUT" ]; then
  head -c "$CUT" "$SERVED" >> "$output"
  exit 28
fi
tail -c "+$((from + 1))" "$SERVED" >> "$output"
`;

function arrange(world: ArchitectWorld, change = ''): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-node-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const [engine, downloads, bin] = ['engine', 'downloads', 'bin'].map((name) => join(root, name)) as [
    string,
    string,
    string,
  ];
  for (const folder of [join(engine, 'tools/runtime'), downloads, bin])
    mkdirSync(folder, { recursive: true });
  const top = join(root, `node-v${VERSION}-${TARGET}`);
  mkdirSync(join(top, 'bin'), { recursive: true });
  if (change === 'node is a link') symlinkSync('/bin/sh', join(top, 'bin/node'));
  else writeFileSync(join(top, 'bin/node'), NODE, { mode: 0o755 });
  if (change !== 'npm is missing') writeFileSync(join(top, 'bin/npm'), '', { mode: 0o755 });
  if (change !== 'the licence is missing') writeFileSync(join(top, 'LICENSE'), 'licence');
  const archive = `node-v${VERSION}-${TARGET}.tar.gz`;
  const served = join(root, 'served.tar.gz');
  const made = spawnSync('tar', ['-czf', served, '-C', root, `node-v${VERSION}-${TARGET}`]);
  assert.equal(made.status, 0);
  const named = change === 'the pin names another archive' ? 'node.zip' : archive;
  const pinned =
    change === 'the archive differs from its pin' ? 'f'.repeat(64) : sha256(readFileSync(served));
  const binary = change === 'the binary differs from its pin' ? 'e'.repeat(64) : sha256(NODE);
  writeFileSync(
    join(engine, 'tools/runtime/node-bundle-pins'),
    [VERSION, TARGET, named, pinned, binary].join(' ') + '\n',
  );
  writeFileSync(join(engine, '.nvmrc'), change === 'the version has no pin' ? '27.0.0\n' : `${VERSION}\n`);
  copyFileSync(join(ROOT, 'tools/runtime/fetch-node.sh'), join(engine, 'tools/runtime/fetch-node.sh'));
  writeFileSync(join(bin, 'curl'), STAND_IN_CURL, { mode: 0o755 });
  const log = join(root, 'curl.log');
  writeFileSync(log, '');
  const half = Math.floor(statSync(served).size / 2);
  const cut = change === 'cut' ? String(half) : '';
  const env = { PATH: `${bin}:/usr/bin:/bin`, LOG: log, SERVED: served, CUT: cut };
  world.state['fetch'] = { root, engine, downloads, served, archive, env } satisfies Fetch;
}

function run(world: ArchitectWorld, ...args: string[]): void {
  const { engine, env } = stored<Fetch>(world, 'fetch');
  const script = join(engine, 'tools/runtime/fetch-node.sh');
  const { status, stderr } = spawnSync('/bin/sh', [script, ...args], { env, encoding: 'utf8' });
  world.state['ran'] = { status, stderr };
}

const calls = (world: ArchitectWorld) => readFileSync(stored<Fetch>(world, 'fetch').env['LOG']!, 'utf8');

Given('a Node archive pinned for this platform', function () {
  arrange(this);
});

Given('a Node archive pinned for this platform, whose transfer is cut in the middle', function () {
  arrange(this, 'cut');
});

Given(/^a Node archive pinned for this platform, except that (.+)$/, function (change: string) {
  arrange(this, change);
});

When(/^the script puts Node in the engine(?: again)?$/, function () {
  const { engine, downloads } = stored<Fetch>(this, 'fetch');
  run(this, engine, TARGET, downloads);
});

When(
  /^the script is called with (another system|an engine that has a Node already|no directory for the download)$/,
  function (call: string) {
    const { engine, downloads } = stored<Fetch>(this, 'fetch');
    if (call === 'an engine that has a Node already') mkdirSync(join(engine, '.aos-bundle'));
    if (call === 'no directory for the download') run(this, engine, TARGET);
    else run(this, engine, call === 'another system' ? 'win32-x64' : TARGET, downloads);
  },
);

Then('the engine has the Node of the archive with its npm and its licence', function () {
  const { engine } = stored<Fetch>(this, 'fetch');
  const { status, stderr } = stored<{ status: number; stderr: string }>(this, 'ran');
  assert.equal(status, 0, stderr);
  const bundle = join(engine, '.aos-bundle');
  assert.equal(readFileSync(join(bundle, 'bin/node'), 'utf8'), NODE);
  assert.deepEqual(readdirSync(bundle).sort(), ['LICENSE', 'bin']);
  assert.ok(existsSync(join(bundle, 'bin/npm')));
  // Whole before it has its name: no other directory of the installation is left.
  assert.deepEqual(readdirSync(engine).sort(), ['.aos-bundle', '.nvmrc', 'tools']);
});

Then('nothing that was downloaded is left', function () {
  assert.deepEqual(readdirSync(stored<Fetch>(this, 'fetch').downloads), []);
});

Then('it stops saying {string} and the engine has no Node', function (said: string) {
  const { status, stderr } = stored<{ status: number; stderr: string }>(this, 'ran');
  assert.equal(status, 2, stderr);
  assert.ok(stderr.includes(said), stderr);
  assert.deepEqual(readdirSync(stored<Fetch>(this, 'fetch').engine).sort(), ['.nvmrc', 'tools']);
});

Then('it stops saying {string} and nothing was downloaded', function (said: string) {
  const { status, stderr } = stored<{ status: number; stderr: string }>(this, 'ran');
  assert.deepEqual([status, stderr.includes(said), calls(this)], [2, true, ''], stderr);
});

Then('the first half of the archive is kept', function () {
  const { downloads, archive, served, env } = stored<Fetch>(this, 'fetch');
  const kept = readFileSync(join(downloads, archive));
  assert.deepEqual(kept, readFileSync(served).subarray(0, Number(env['CUT'])));
});

Then('the second transfer brought the other half alone', function () {
  const { archive, env } = stored<Fetch>(this, 'fetch');
  const from = `https://nodejs.org/dist/v${VERSION}/${archive} from`;
  assert.equal(calls(this), `${from} 0\n${from} ${env['CUT']}\n`);
});
