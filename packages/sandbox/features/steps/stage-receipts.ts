// The receipts of the gates (journal §333): the in-memory adapter and the issuer on a real authority directory of the
// scenario, with the host of production but for its authority, which the scenario names.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { InMemoryStageReceipts } from '../../src/in-memory-stage-repository.js';
import type { Stage, StageAuthority, StageReceipt } from '../../src/stage-commit.js';
import { hostStageAuthority } from '../../src/stage-issuer.js';
import { stageReceiptPath } from '../../src/stage-receipts.js';
import { productionAdmissionHost } from '../../src/step-admission-issuer.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

interface ReceiptScene {
  receipts: StageAuthority;
  /** The authority directory, for the issuer's adapter. */
  authority?: string;
  recorded?: StageReceipt;
  refusal?: unknown;
}
const scene = (world: SandboxWorld) => stored<ReceiptScene>(world, 'receiptScene');

/** A commit of the scenario by its letter, forty hexadecimal digits; `<a>` is the commit `a` within a longer name. */
const commitOf = (letter: string) => {
  if (letter === '<sha-256>') return 'c'.repeat(64);
  return letter.length === 1 ? letter.repeat(40) : letter.replaceAll('<a>', 'a'.repeat(40));
};
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

Given('the receipts of the gates {string}', function (adapter: string) {
  if (adapter === 'in memory') {
    this.state['receiptScene'] = { receipts: new InMemoryStageReceipts() } satisfies ReceiptScene;
    return;
  }
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-receipts-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const authority = join(root, 'home', 'authority');
  const worktree = join(root, 'worktree');
  mkdirSync(worktree);
  const host = { ...productionAdmissionHost(), authority: () => authority };
  this.state['receiptScene'] = {
    receipts: hostStageAuthority(worktree, host),
    authority,
  } satisfies ReceiptScene;
});

function record(world: SandboxWorld, stage: Stage, series: string, letter: string) {
  const current = scene(world);
  const receipt: StageReceipt = {
    version: 1,
    series,
    stage,
    sha256: digest(stage),
    commit: commitOf(letter),
  };
  try {
    current.receipts.record(receipt);
    current.recorded ??= receipt;
    current.refusal = undefined;
  } catch (error) {
    current.refusal = error;
  }
}

When(
  'the issuer records the receipt of the gate {string} of the series {string} for the commit {string}',
  function (stage: string, series: string, letter: string) {
    record(this, stage as Stage, series, letter);
  },
);

Then(
  'the receipt of the commit {string} is the one recorded, and the commit {string} has none',
  function (letter: string, other: string) {
    const current = scene(this);
    assert.equal(current.refusal, undefined, String(current.refusal));
    assert.deepEqual(current.receipts.read(commitOf(letter)), current.recorded);
    assert.equal(current.receipts.read(commitOf(other)), undefined);
  },
);

Then('the receipt of the commit {string} is still the first one recorded', function (letter: string) {
  const current = scene(this);
  assert.deepEqual(current.receipts.read(commitOf(letter)), current.recorded);
});

Then('recording is refused with {string}', function (code: string) {
  const { refusal } = scene(this);
  assert.ok(refusal instanceof Error, 'the receipt was recorded');
  assert.equal(refusal.message, code);
});

Then(
  'the authority holds the receipt of the commit {string} alone, as a private file of one line',
  function (letter: string) {
    const { authority, recorded } = scene(this);
    const path = stageReceiptPath(authority!, commitOf(letter));
    assert.deepEqual(readdirSync(authority!), [`stage.${commitOf(letter)}.json`]);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(authority!).mode & 0o777, 0o700);
    assert.equal(readFileSync(path, 'utf8'), `${JSON.stringify(recorded)}\n`);
  },
);

/** The receipt at `receipt` with its commit rewritten by `change`, the rest as written. */
function recommitted(receipt: string, change: (commit: string) => string): void {
  const held = JSON.parse(readFileSync(receipt, 'utf8')) as { commit: string };
  writeFileSync(receipt, JSON.stringify({ ...held, commit: change(held.commit) }) + '\n');
}

const CHANGES: Record<string, (authority: string, receipt: string) => void> = {
  'nothing more': () => undefined,
  'no directory': (authority) => rmSync(authority, { recursive: true }),
  'the receipt of "a" replaced by text': (_, receipt) => writeFileSync(receipt, 'not a receipt\n'),
  'the receipt of "a" with a field more': (_, receipt) =>
    writeFileSync(receipt, JSON.stringify({ ...JSON.parse(readFileSync(receipt, 'utf8')), more: 1 }) + '\n'),
  'the receipt of "a" with a text before its commit': (_, receipt) =>
    recommitted(receipt, (commit) => `x${commit}`),
  'the receipt of "a" with a text after its commit': (_, receipt) =>
    recommitted(receipt, (commit) => `${commit}x`),
  'the receipt of "a" readable by the group': (_, receipt) => chmodSync(receipt, 0o640),
  'the receipt of "a" with a second link': (authority, receipt) =>
    linkSync(receipt, join(authority, 'second')),
  'the receipt of "a" as a link to a copy': (authority, receipt) => {
    copyFileSync(receipt, join(authority, 'copy'));
    rmSync(receipt);
    symlinkSync(join(authority, 'copy'), receipt);
  },
  'its directory writable by the group': (authority) => {
    mkdirSync(authority, { recursive: true });
    chmodSync(authority, 0o770);
  },
};

Given(
  'a copy of the receipt of the commit {string} lies where the name {string} leads',
  function (letter: string, name: string) {
    const { authority } = scene(this);
    const place = stageReceiptPath(authority!, commitOf(name));
    mkdirSync(dirname(place), { recursive: true });
    copyFileSync(stageReceiptPath(authority!, commitOf(letter)), place);
    assert.notEqual(place, stageReceiptPath(authority!, commitOf(letter)));
  },
);

Given(/^the authority has (.+)$/, function (change: string) {
  const { authority } = scene(this);
  const play = CHANGES[change];
  assert.ok(play, `unknown change: ${change}`);
  play(authority!, stageReceiptPath(authority!, commitOf('a')));
});

Then('reading the receipt of the commit {string} gives {string}', function (letter: string, outcome: string) {
  const current = scene(this);
  const read = () => current.receipts.read(commitOf(letter));
  if (outcome === 'the receipt') assert.deepEqual(read(), current.recorded);
  else if (outcome === 'no receipt') assert.equal(read(), undefined);
  else if (outcome === 'no receipt, and no directory made') {
    assert.equal(read(), undefined);
    assert.equal(existsSync(current.authority!), false);
  } else assert.throws(read, (error: unknown) => error instanceof Error && error.message === outcome);
});
