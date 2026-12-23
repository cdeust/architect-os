import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, Then, When } from '@cucumber/cucumber';

interface World {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

interface Provision {
  readonly root: string;
  readonly script: string;
  readonly log: string;
  readonly env: Record<string, string>;
  readonly binary: string;
  dest?: string;
  run?: { code: number | null; stdout: string; stderr: string };
}

const ASSET = 'ai-architect-mcp-codebase-scenario.tar.gz';
const BINARY = 'scenario codebase binary\n';

/** curl as the script calls it: the file its address names, copied to `--output`. */
const STAND_IN_CURL = `#!/bin/sh
for url in "$@"; do :; done
printf 'curl %s\\n' "$url" >> "$LOG"
case "$DOWNLOAD" in
  refuse) exit 22 ;;
  "without \${url##*.}") exit 22 ;;
esac
while [ "$#" -gt 0 ]; do [ "$1" = --output ] && output=$2; shift; done
cp "$SERVED/\${url##*/}" "$output"
`;

/** gh as the script calls it: `attestation verify` answers as the scenario says. */
const STAND_IN_GH = `#!/bin/sh
printf 'gh %s\\n' "$*" >> "$LOG"
[ "$1 $2" = "attestation verify" ] || exit 2
[ "$ATTEST" = accept ]
`;

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

type Case =
  | 'the archive differs from its pin'
  | 'the attestation is refused'
  | 'the binary differs from its pin'
  | 'the archive holds another file'
  | 'the pin names another platform'
  | 'the download is refused'
  | 'its attestation is not served'
  | 'the machine has no gh';

function arrange(world: World, change?: Case): Provision {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cb-prov-')));
  world.cleanups.push(() => {
    // The provisioning installs read-only (0500): the folder is opened again so that it can be removed.
    if (existsSync(join(root, 'installed'))) chmodSync(join(root, 'installed'), 0o700);
    rmSync(root, { recursive: true, force: true });
  });
  const runtime = join(root, 'tools', 'runtime');
  mkdirSync(runtime, { recursive: true });
  const script = join(runtime, 'provision-codebase.sh');
  copyFileSync(join('tools', 'runtime', 'provision-codebase.sh'), script);
  const archived = join(root, 'archived');
  mkdirSync(archived);
  writeFileSync(join(archived, 'ai-architect-mcp-codebase'), BINARY);
  if (change === 'the archive holds another file') writeFileSync(join(archived, 'extra'), 'extra');
  const served = join(root, 'served');
  mkdirSync(served);
  const made = spawnSync('tar', ['-czf', join(served, ASSET), '-C', archived, '.'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  writeFileSync(join(served, `${ASSET}.sigstore.json`), '{}');
  const asset =
    change === 'the archive differs from its pin'
      ? 'f'.repeat(64)
      : sha256(readFileSync(join(served, ASSET)));
  const binary = change === 'the binary differs from its pin' ? 'e'.repeat(64) : sha256(BINARY);
  const target =
    change === 'the pin names another platform' ? 'plan9-mips' : `${process.platform}-${process.arch}`;
  writeFileSync(
    join(runtime, 'codebase-pins'),
    `# version target asset asset-sha256 binary-sha256\n0.15.0 ${target} ${ASSET} ${asset} ${binary}\n`,
  );
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'curl'), STAND_IN_CURL, { mode: 0o755 });
  // A machine without the client of GitHub has everything else.
  if (change !== 'the machine has no gh') writeFileSync(join(bin, 'gh'), STAND_IN_GH, { mode: 0o755 });
  const log = join(root, 'calls.log');
  writeFileSync(log, '');
  return {
    root,
    script,
    log,
    binary: BINARY,
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: root,
      TMPDIR: root,
      LOG: log,
      SERVED: served,
      ATTEST: change === 'the attestation is refused' ? 'refuse' : 'accept',
      DOWNLOAD:
        change === 'the download is refused'
          ? 'refuse'
          : change === 'its attestation is not served'
            ? 'without json'
            : 'serve',
    },
  };
}

Given('a Codebase archive pinned for this platform, served by stand-ins', function (this: World) {
  this.state['provision'] = arrange(this);
});

Given(
  /^a Codebase archive pinned for this platform, served by stand-ins, except that (.+)$/,
  function (this: World, change: Case) {
    this.state['provision'] = arrange(this, change);
  },
);

function provision(world: World, dest: string, ...options: string[]): void {
  const p = world.state['provision'] as Provision;
  p.dest = dest;
  const run = spawnSync('/bin/sh', [p.script, ...options, dest], { env: p.env, encoding: 'utf8' });
  p.run = { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

When('the operator provisions Codebase into a new directory', function (this: World) {
  provision(this, join((this.state['provision'] as Provision).root, 'installed'));
});

When('the engine provisions its pinned Codebase', function (this: World) {
  provision(this, join((this.state['provision'] as Provision).root, 'installed'), '--pinned');
});

When('the operator provisions Codebase into a directory that exists', function (this: World) {
  const dest = join((this.state['provision'] as Provision).root, 'existing');
  mkdirSync(dest);
  writeFileSync(join(dest, 'kept'), 'kept');
  provision(this, dest);
});

When('the operator provisions Codebase into a relative directory', function (this: World) {
  provision(this, 'installed');
});

Then(
  'the provisioning prints the path of the installed binary, read-only, equal to the archived one',
  function (this: World) {
    const p = this.state['provision'] as Provision;
    assert.equal(p.run!.code, 0, p.run!.stderr);
    const installed = join(p.dest!, 'ai-architect-mcp-codebase');
    assert.equal(p.run!.stdout, `${installed}\n`);
    assert.equal(readFileSync(installed, 'utf8'), p.binary);
    assert.equal(statSync(installed).mode & 0o777, 0o500);
    assert.equal(statSync(p.dest!).mode & 0o777, 0o500);
  },
);

Then(
  'the attestation was verified for the release workflow of Codebase at tag {string}, after the archive',
  function (this: World, tag: string) {
    const p = this.state['provision'] as Provision;
    const calls = readFileSync(p.log, 'utf8').trim().split('\n');
    const from = `curl https://github.com/cdeust/ai-architect-mcp-codebase/releases/download/${tag}/${ASSET}`;
    assert.deepEqual(calls.slice(0, 2), [from, `${from}.sigstore.json`]);
    const dir = /--bundle (\S+)\/[^/]+$/.exec(calls[2]!)![1]!;
    assert.deepEqual(calls.slice(2), [
      `gh attestation verify ${dir}/${ASSET} --repo cdeust/ai-architect-mcp-codebase --signer-workflow ` +
        `cdeust/ai-architect-mcp-codebase/.github/workflows/release.yml --source-ref refs/tags/${tag} ` +
        `--bundle ${dir}/${ASSET}.sigstore.json`,
    ]);
    assert.equal(existsSync(dir), false, 'the download folder is removed');
  },
);

Then('the archive alone was downloaded, and nothing asked GitHub about it', function (this: World) {
  const p = this.state['provision'] as Provision;
  const calls = readFileSync(p.log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 1);
  assert.ok(calls[0]!.endsWith(`/v0.15.0/${ASSET}`), calls[0]);
});

function failed(world: World, said: string): Provision {
  const p = world.state['provision'] as Provision;
  assert.notEqual(p.run!.code, 0);
  assert.equal(p.run!.stdout, '');
  assert.ok(p.run!.stderr.includes(said), p.run!.stderr);
  return p;
}

Then('the provisioning fails saying {string} and installs nothing', function (this: World, said: string) {
  const p = failed(this, said);
  assert.equal(existsSync(join(p.root, 'installed')), false);
});

Then(
  'the provisioning fails saying {string} and the directory is as it was',
  function (this: World, said: string) {
    const p = failed(this, said);
    assert.equal(readFileSync(join(p.dest!, 'kept'), 'utf8'), 'kept');
    assert.equal(existsSync(join(p.dest!, 'ai-architect-mcp-codebase')), false);
  },
);
