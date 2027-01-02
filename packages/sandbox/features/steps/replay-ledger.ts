import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { chmodSync, existsSync, readdirSync, readFileSync, truncateSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeSpecimenPorts } from '../../src/native-specimens.js';
import { Then, withFs, type SandboxWorld } from './helpers.js';
import { approver, replayHost } from './native-backends.js';

const [ASTRA, SOL] = codexModels;

Then('an interrupted approval costs no earlier decision and no later one', async function () {
  const host = replayHost(this);
  const { root, ledger } = host;
  const approve = approver(host);
  const ports = nativeSpecimenPorts();
  const write = fs.writeFileSync;
  // The disk fills after half of the bytes: what an interrupted write leaves is on the disk, as after a crash.
  const full = (previous: string | null) =>
    withFs(
      {
        writeFileSync: (path, data, options) => {
          if (!String(path).startsWith(ledger)) return write(path, data, options);
          write(path, String(data).slice(0, String(data).length / 2), options);
          throw Object.assign(Error('no space'), { code: 'ENOSPC' });
        },
      },
      () => assert.rejects(approve('yes', previous), { code: 'ENOSPC' }),
    );
  // The process ends once the bytes are staged, before they take their name.
  const cut = (previous: string | null) =>
    withFs(
      {
        renameSync: () => {
          throw Error('interrupted');
        },
      },
      () => assert.rejects(approve('yes', previous), { message: 'interrupted' }),
    );
  await full(null);
  await cut(null);
  assert.deepEqual(readdirSync(ledger), []);
  const a = await approve('yes', null);
  assert.equal(ports.replayApproval(root).host_policy_sha256, a);
  await full(a);
  await cut(a);
  assert.deepEqual(readdirSync(ledger), ['first.json']);
  assert.equal(ports.replayApproval(root).host_policy_sha256, a);
  const b = await approve('yes', a);
  assert.deepEqual(readdirSync(ledger).sort(), [a + '.json', 'first.json'].sort());
  assert.equal(existsSync(ledger + '.next'), false);
  assert.equal(ports.replayApproval(root).host_policy_sha256, b);
});

Then('an approval that ended is on the disk under its name', async function () {
  const host = replayHost(this);
  const { ledger } = host;
  const events: string[] = [];
  const opened = new Map<number, string>();
  const { openSync, fsyncSync, closeSync, renameSync } = fs;
  await withFs(
    {
      openSync: (path, flags, mode) => {
        const descriptor = openSync(path, flags, mode);
        opened.set(descriptor, String(path));
        return descriptor;
      },
      fsyncSync: (descriptor) => {
        if (opened.get(descriptor) === ledger) events.push('sync');
        fsyncSync(descriptor);
      },
      closeSync: (descriptor) => {
        if (opened.get(descriptor) === ledger) events.push('close');
        opened.delete(descriptor);
        closeSync(descriptor);
      },
      renameSync: (from, to) => {
        assert.deepEqual([from, to], [ledger + '.next', join(ledger, 'first.json')]);
        events.push('rename');
        renameSync(from, to);
      },
    },
    () => approver(host)('yes', null),
  );
  assert.deepEqual(events, ['rename', 'sync', 'close']);
});

Then(
  'a decision whose file lost its end refuses the replay and the approval, and stays as it is',
  async function () {
    const host = replayHost(this);
    const { root, ledger } = host;
    const approve = approver(host);
    const first = await approve('yes', null);
    await approve('yes', first);
    const file = join(ledger, 'first.json');
    truncateSync(file, readFileSync(file).length / 2);
    const damaged = readFileSync(file, 'utf8');
    // The later decision is whole, yet nothing proves any more that it succeeds this one.
    const refused = { message: 'OPENAI_INVALID_SETTING' };
    assert.throws(() => nativeSpecimenPorts().replayApproval(root), refused);
    await assert.rejects(approve('yes', first), refused);
    assert.equal(readFileSync(file, 'utf8'), damaged);
    assert.deepEqual(readdirSync(ledger).sort(), [first + '.json', 'first.json'].sort());
  },
);

/** Another process of this host that holds the lock of the pair; the result kills it. */
async function holder(world: SandboxWorld, ledger: string) {
  const child = spawn(
    process.execPath,
    [
      '-e',
      `const { DatabaseSync } = require('node:sqlite');
       const db = new DatabaseSync(process.argv[1]);
       db.exec('BEGIN EXCLUSIVE');
       process.stdout.write('held');
       setInterval(() => db.isOpen, 1000);`,
      ledger + '.lock',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  world.cleanups.push(() => void child.kill('SIGKILL'));
  const [first] = await once(child.stdout, 'data');
  assert.equal(String(first), 'held');
  return async () => {
    const ended = once(child, 'exit');
    child.kill('SIGKILL');
    await ended;
  };
}
const waiting = (work: Promise<unknown>) => Promise.race([work, delay(300, 'waiting')]);

Then('two approvals of one predecessor publish exactly one complete decision', async function () {
  const host = replayHost(this);
  const { root, ledger } = host;
  const approve = approver(host);
  const first = await approve('yes', null);
  const kill = await holder(this, ledger);
  // Both operators confirmed against the same predecessor, and neither publishes while the lock is held.
  const both = Promise.allSettled([approve('yes', first), approve('yes', first, SOL, ASTRA)]);
  assert.equal(await waiting(both), 'waiting');
  assert.deepEqual(readdirSync(ledger), ['first.json']);
  await kill();
  const results = await both;
  const published = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const refused = results.flatMap((result) => (result.status === 'rejected' ? [result.reason.message] : []));
  assert.equal(published.length, 1);
  assert.deepEqual(refused, ['NATIVE_SPECIMEN_CONTEXT_CHANGED']);
  assert.deepEqual(readdirSync(ledger).sort(), [first + '.json', 'first.json'].sort());
  assert.equal(nativeSpecimenPorts().replayApproval(root).host_policy_sha256, published[0]);
});

Then(
  'a reservation waits for the command that holds the pair and takes over from a killed one',
  async function () {
    const { root, ledger } = replayHost(this);
    const { whileReplaysHold } = nativeSpecimenPorts();
    const events: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const first = whileReplaysHold(root, async () => {
      events.push('first in');
      await held;
      events.push('first out');
    });
    const second = whileReplaysHold(root, () => {
      events.push('second in');
      return 'reserved';
    });
    assert.equal(await waiting(second), 'waiting');
    release();
    await first;
    assert.equal(await second, 'reserved');
    assert.deepEqual(events, ['first in', 'first out', 'second in']);
    const kill = await holder(this, ledger);
    const third = whileReplaysHold(root, () => 'reserved');
    assert.equal(await waiting(third), 'waiting');
    await kill();
    assert.equal(await third, 'reserved');
    // The ledger holds decisions alone: its lock is beside it.
    assert.deepEqual(readdirSync(ledger), []);
    chmodSync(ledger + '.lock', 0o644);
    await assert.rejects(
      whileReplaysHold(root, () => assert.fail('ran without the lock')),
      { message: 'NATIVE_SPECIMEN_LOCK' },
    );
  },
);

Then(
  'a recorded decision on a retired model stays readable, and only admitted models succeed it',
  async function () {
    const host = replayHost(this);
    const { root, ledger } = host;
    const approve = approver(host);
    const ports = nativeSpecimenPorts();
    // What this host recorded while the model was admitted: the same decision, under the name it had then.
    await approve('yes', null);
    const file = join(ledger, 'first.json');
    const { value } = JSON.parse(readFileSync(file, 'utf8'));
    const past = { ...value, build: 'gpt-6.2-astra' };
    const digest = createHash('sha256').update(JSON.stringify(past)).digest('hex');
    fs.writeFileSync(file, JSON.stringify({ value: past, digest }) + '\n');
    assert.equal(ports.replayApproval(root).build, 'gpt-6.2-astra');
    // The name opens no new series, in either role.
    await assert.rejects(approve('yes', digest, 'gpt-6.2-astra', SOL), { name: 'ZodError' });
    await assert.rejects(approve('yes', digest, SOL, 'gpt-6.2-astra'), { name: 'ZodError' });
    assert.deepEqual(readdirSync(ledger), ['first.json']);
    const next = await approve('yes', digest);
    const { build, review, host_policy_sha256 } = ports.replayApproval(root);
    assert.deepEqual([build, review, host_policy_sha256], [ASTRA, SOL, next]);
  },
);
