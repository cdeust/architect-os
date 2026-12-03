import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { Given, ROOT, Then, When, stored } from './helpers.js';

const SCRIPT = 'scripts/cloud-setup.sh';
const HOOK = 'bash "$CLAUDE_PROJECT_DIR/scripts/cloud-setup.sh" session-start';
const PINNED = [
  'NODE_VERSION',
  'NODE_ARCHIVE',
  'NODE_ARCHIVE_SHA256',
  'NODE_SHA256',
  'NODE_PREFIX',
  'RUNTIME_ENVIRONMENT',
] as const;

/**
 * The reader of a marker and the policy of the admission, from the sources `aos` runs (tools/runtime, built-ins only,
 * outside the TypeScript projects of the suite): loaded at run time, through the loader cucumber registers.
 */
interface Admission {
  readMarker(bytes: Uint8Array): { kind: string; name?: string };
  environmentOf(name: string): string | undefined;
}
async function admission(): Promise<Admission> {
  const load = (path: string): Promise<Record<string, unknown>> =>
    import(pathToFileURL(join(ROOT, 'tools/runtime/src', path)).href) as Promise<Record<string, unknown>>;
  const marker = (await load('domain/marker.ts')) as Pick<Admission, 'readMarker'>;
  const { reserveOf } = (await load('domain/policy.ts')) as {
    reserveOf(policy: unknown, name: string): { name: string } | undefined;
  };
  const { decodePolicy } = (await load('infrastructure/policy-file.ts')) as {
    decodePolicy(source: string): { ok: boolean; policy?: unknown };
  };
  const decoded = decodePolicy(readFileSync(join(ROOT, 'tools/runtime/admission.json'), 'utf8'));
  assert.ok(decoded.ok, 'the committed admission policy decodes');
  return { readMarker: marker.readMarker, environmentOf: (name) => reserveOf(decoded.policy, name)?.name };
}

/** The values a script assigns at the start of a line, `NAME=value`, by name: every assignment, in order. */
function assignments(text: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [, name, value] of text.matchAll(/^([A-Z][A-Z0-9_]*)=(\S*)$/gm)) {
    found.set(name!, [...(found.get(name!) ?? []), value!]);
  }
  return found;
}

/** The linux-x64 row of the Node bundle pins for a version: archive, archive digest, binary digest. */
function linuxPin(version: string): { archive: string; archiveSha: string; nodeSha: string } {
  const rows = readFileSync(join(ROOT, 'tools/runtime/node-bundle-pins'), 'utf8')
    .split('\n')
    .filter((line) => !line.startsWith('#') && line.trim() !== '')
    .map((line) => line.split(' '))
    .filter(([v, target]) => v === version && target === 'linux-x64');
  assert.equal(rows.length, 1, `one linux-x64 pin for Node ${version}`);
  const [, , archive, archiveSha, nodeSha] = rows[0]!;
  return { archive: archive!, archiveSha: archiveSha!, nodeSha: nodeSha! };
}

/** The reasons a text of the setup script is refused; none for the committed one. */
async function defects(text: string): Promise<string[]> {
  const values = assignments(text);
  const reasons: string[] = [];
  for (const name of PINNED) {
    const count = values.get(name)?.length ?? 0;
    if (count !== 1) reasons.push(`${name} is assigned ${count} times, not once`);
  }
  if (reasons.length > 0) return reasons;
  const one = (name: (typeof PINNED)[number]): string => values.get(name)![0]!;
  const nvmrc = readFileSync(join(ROOT, '.nvmrc'), 'utf8').trim();
  if (one('NODE_VERSION') !== nvmrc) reasons.push('NODE_VERSION is not the version of .nvmrc');
  const pin = linuxPin(nvmrc);
  if (one('NODE_ARCHIVE') !== pin.archive) reasons.push('NODE_ARCHIVE is not the archive of the linux-x64 pin');
  if (one('NODE_ARCHIVE_SHA256') !== pin.archiveSha)
    reasons.push('NODE_ARCHIVE_SHA256 is not the archive digest of the linux-x64 pin');
  if (one('NODE_SHA256') !== pin.nodeSha) reasons.push('NODE_SHA256 is not the binary digest of the linux-x64 pin');
  // `aos` takes the first trusted location that holds a node: the Node the image runs from /usr/local/bin comes later.
  const [first] = readFileSync(join(ROOT, 'tools/runtime/node-locations'), 'utf8').split('\n');
  if (`${one('NODE_PREFIX').replaceAll('$NODE_VERSION', nvmrc)}/bin` !== first)
    reasons.push('the bin of NODE_PREFIX is not the first trusted location of tools/runtime/node-locations');
  const { readMarker, environmentOf } = await admission();
  const marker = readMarker(Buffer.from(`architect-os-runtime-root/v2\nenvironment=${one('RUNTIME_ENVIRONMENT')}\n`));
  if (marker.kind !== 'environment' || environmentOf(marker.name ?? '') === undefined)
    reasons.push('the marker it writes names no environment of tools/runtime/admission.json');
  // Every address the script names: the pinned archive of nodejs.org, by its variables, and nothing else.
  const urls = [...text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"')]+/g)].map(([url]) => url);
  if (urls.some((url) => url !== 'https://nodejs.org/dist/v$NODE_VERSION/$NODE_ARCHIVE'))
    reasons.push('it downloads something other than the pinned archive from https://nodejs.org');
  return reasons;
}

Given('the committed cloud setup script', function () {
  this.state['cloud setup'] = readFileSync(join(ROOT, SCRIPT), 'utf8');
});

Then(
  'its Node pins are the version of .nvmrc and the linux-x64 row of tools\\/runtime\\/node-bundle-pins, under the first trusted location of the admission',
  async function () {
    assert.deepEqual(await defects(stored<string>(this, 'cloud setup')), []);
  },
);

Then('it downloads only the pinned archive, over https, from nodejs.org', function () {
  const text = stored<string>(this, 'cloud setup');
  assert.deepEqual(
    [...text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"')]+/g)].map(([url]) => url),
    ['https://nodejs.org/dist/v$NODE_VERSION/$NODE_ARCHIVE'],
  );
});

/** Replaces the one assignment of `name` in a text that holds it once. */
function reassign(text: string, name: string, value: string): string {
  const pattern = new RegExp(`^${name}=\\S*$`, 'm');
  assert.match(text, pattern);
  return text.replace(pattern, `${name}=${value}`);
}

const BROKEN: Readonly<Record<string, (text: string) => string>> = {
  'NODE_VERSION set to 26.11.0': (text) => reassign(text, 'NODE_VERSION', '26.11.0'),
  'NODE_ARCHIVE_SHA256 set to 64 zeros': (text) => reassign(text, 'NODE_ARCHIVE_SHA256', '0'.repeat(64)),
  'NODE_SHA256 set to 64 zeros': (text) => reassign(text, 'NODE_SHA256', '0'.repeat(64)),
  'NODE_ARCHIVE set to the gz archive': (text) =>
    reassign(text, 'NODE_ARCHIVE', assignments(text).get('NODE_ARCHIVE')![0]!.replace(/\.tar\.xz$/, '.tar.gz')),
  'NODE_VERSION assigned twice': (text) => {
    const line = /^NODE_VERSION=\S*$/m.exec(text)![0];
    return text.replace(line, `${line}\n${line}`);
  },
  'NODE_PREFIX set to /usr/local': (text) => reassign(text, 'NODE_PREFIX', '/usr/local'),
  'RUNTIME_ENVIRONMENT set to workstaton': (text) => reassign(text, 'RUNTIME_ENVIRONMENT', 'workstaton'),
  'a download over http': (text) => text.replace('https://nodejs.org/dist/', 'http://nodejs.org/dist/'),
};

When(/^a copy of the cloud setup script has (.+)$/, function (defect: string) {
  const broken = BROKEN[defect];
  assert.ok(broken, `no broken copy named ${defect}`);
  const copy = broken(stored<string>(this, 'cloud setup'));
  assert.notEqual(copy, stored<string>(this, 'cloud setup'), 'the copy differs from the committed script');
  this.state['cloud setup copy'] = copy;
});

Then('that copy of the cloud setup script is refused, because {string}', async function (reason: string) {
  assert.deepEqual(await defects(stored<string>(this, 'cloud setup copy')), [reason]);
});

Then(
  'the marker it writes is read by the admission as the environment {string}, which tools\\/runtime\\/admission.json holds',
  async function (name: string) {
    const text = stored<string>(this, 'cloud setup');
    // The very format string the script hands to printf, with its one %s.
    const format = /printf '(architect-os-runtime-root\/v2\\nenvironment=%s\\n)'/.exec(text)?.[1];
    assert.ok(format, 'the setup writes the marker with printf');
    const bytes = format.replaceAll('\\n', '\n').replace('%s', assignments(text).get('RUNTIME_ENVIRONMENT')![0]!);
    const { readMarker, environmentOf } = await admission();
    assert.deepEqual(readMarker(Buffer.from(bytes)), { kind: 'environment', name });
    assert.equal(environmentOf(name), name);
  },
);

/** A scratch checkout holding what the hook reads: the script under scripts/, and .nvmrc. */
function hookCheckout(world: { cleanups: (() => void)[] }, nvmrc: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'aos-cloud-hook-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(ROOT, SCRIPT), join(dir, SCRIPT));
  writeFileSync(join(dir, '.nvmrc'), `${nvmrc}\n`);
  writeFileSync(join(dir, 'env-file'), '');
  return dir;
}

Given('a copy of the checkout files the cloud hook reads, with the .nvmrc of the repository', function () {
  this.state['cloud hook checkout'] = hookCheckout(this, readFileSync(join(ROOT, '.nvmrc'), 'utf8').trim());
});

Given('a copy of the checkout files the cloud hook reads, with a .nvmrc that names Node {string}', function (v: string) {
  this.state['cloud hook checkout'] = hookCheckout(this, v);
});

/** Runs the hook as .claude/settings.json does, from another directory, with a closed environment. */
function runHook(dir: string, remote: string | undefined): SpawnSyncReturns<string> {
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    CLAUDE_PROJECT_DIR: dir,
    CLAUDE_ENV_FILE: join(dir, 'env-file'),
  };
  if (remote !== undefined) env['CLAUDE_CODE_REMOTE'] = remote;
  return spawnSync('/bin/bash', ['-c', HOOK], { cwd: tmpdir(), env, encoding: 'utf8', timeout: 30_000 });
}

When('the cloud hook runs there without CLAUDE_CODE_REMOTE', function () {
  this.state['cloud hook run'] = runHook(stored<string>(this, 'cloud hook checkout'), undefined);
});

When('the cloud hook runs there with CLAUDE_CODE_REMOTE {string}', function (remote: string) {
  this.state['cloud hook run'] = runHook(stored<string>(this, 'cloud hook checkout'), remote);
});

Then('the cloud hook exits 0, prints nothing and leaves its environment file empty', function () {
  const run = stored<SpawnSyncReturns<string>>(this, 'cloud hook run');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, '');
  assert.equal(readFileSync(join(stored<string>(this, 'cloud hook checkout'), 'env-file'), 'utf8'), '');
});

Then(
  'the cloud hook exits 0, says the cloud setup is missing or stale for Node {string}, and leaves its environment file empty',
  function (version: string) {
    const run = stored<SpawnSyncReturns<string>>(this, 'cloud hook run');
    assert.equal(run.status, 0, run.stderr);
    assert.equal(
      run.stdout,
      `Architect OS cloud setup missing or stale (Node of .nvmrc ${version}): paste scripts/cloud-setup.sh again as the setup script of this environment (docs/cloud.md).\n`,
    );
    assert.equal(readFileSync(join(stored<string>(this, 'cloud hook checkout'), 'env-file'), 'utf8'), '');
  },
);

When('the cloud setup script runs with the argument {string}', function (argument: string) {
  this.state['cloud setup run'] = spawnSync('/bin/bash', [join(ROOT, SCRIPT), argument], {
    cwd: tmpdir(),
    env: { PATH: '/usr/bin:/bin' },
    encoding: 'utf8',
    timeout: 30_000,
  });
});

Then('it exits 2 with its usage on stderr', function () {
  const run = stored<SpawnSyncReturns<string>>(this, 'cloud setup run');
  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, 'cloud-setup: usage: bash scripts/cloud-setup.sh [session-start]\n');
});

/**
 * The hooks of the project settings (code.claude.com/docs/en/hooks, "Configuration"): SessionStart holds one matcher
 * group with one command hook, the cloud hook; no other event is configured.
 */
const HooksSchema = z.object({
  hooks: z.strictObject({
    SessionStart: z
      .array(
        z.strictObject({
          matcher: z.string().optional(),
          hooks: z.array(z.strictObject({ type: z.literal('command'), command: z.literal(HOOK) })).length(1),
        }),
      )
      .length(1),
  }),
});

const committedSettings = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')) as Record<string, unknown>;

Then('the committed .claude\\/settings.json runs exactly {string} at SessionStart', function (command: string) {
  assert.equal(command, HOOK);
  HooksSchema.parse(committedSettings());
});

Then('a .claude\\/settings.json whose SessionStart hook runs another command is refused', function () {
  const settings = committedSettings();
  const text = JSON.stringify(settings).replace('session-start', 'setup');
  assert.notEqual(text, JSON.stringify(settings));
  assert.equal(HooksSchema.safeParse(JSON.parse(text)).success, false);
});

Then('a .claude\\/settings.json with a second SessionStart hook is refused', function () {
  const settings = HooksSchema.parse(committedSettings());
  const [group] = settings.hooks.SessionStart;
  const doubled = { ...settings, hooks: { SessionStart: [{ ...group, hooks: [...group!.hooks, ...group!.hooks] }] } };
  assert.equal(HooksSchema.safeParse(doubled).success, false);
});
