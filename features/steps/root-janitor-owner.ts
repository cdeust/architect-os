// The owner FIFO of tools/runtime/features/janitor.feature: on the host, made by /usr/bin/mkfifo and held by a shell that
// opens it on descriptor 9, as `aos` does; in memory, a FIFO node held or released. Making a FIFO takes a process,
// which the runtime component's scenarios do not start: these two steps live here. spawn: node_modules/@types/node/
// child_process.d.ts.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { Given, stored, When } from './helpers.js';

/** Structural view of the fixture of tools/runtime/features/steps/janitor.ts; a project cannot import another's. */
interface JanitorFixture {
  readonly root: string;
  janitor: unknown;
  readonly memory?: { fifo(path: string, held: boolean, foreign?: boolean): unknown };
}

/** On the host, a shell that makes the FIFO and holds it on descriptor 9, as `aos` does; once it holds it. */
async function hold(world: { cleanups: (() => unknown)[] }, fifo: string): Promise<ChildProcess> {
  // The shell prints once it holds the FIFO, then waits until it is stopped.
  const holder = spawn(
    '/bin/sh',
    ['-c', '/usr/bin/mkfifo "$1" && exec 9<>"$1" && echo held && exec /bin/sleep 60', 'sh', fifo],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  world.cleanups.push(() => void holder.kill('SIGKILL'));
  await new Promise<void>((done, fail) => {
    holder.stdout!.once('data', () => done());
    holder.once('exit', () => fail(new Error('the holder of the FIFO ended')));
  });
  assert.ok(lstatSync(fifo).isFIFO());
  return holder;
}

async function release(holder: ChildProcess): Promise<void> {
  const ended = new Promise((done) => holder.once('exit', done));
  holder.kill('SIGKILL');
  await ended;
}

Given('that root holds an owner FIFO {string} that a process holds', async function (path: string) {
  const fixture = stored<JanitorFixture>(this, 'janitorFixture');
  if (fixture.memory) fixture.memory.fifo(`${fixture.root}/${path}`, true);
  else this.state['fifoHolder'] = await hold(this, join(fixture.root, path));
});

Given('that root holds an owner FIFO {string} that a process lets go', async function (path: string) {
  const fixture = stored<JanitorFixture>(this, 'janitorFixture');
  if (fixture.memory) fixture.memory.fifo(`${fixture.root}/${path}`, false);
  else await release(await hold(this, join(fixture.root, path)));
});

Given(
  'that root holds an owner FIFO {string} of another account, that nobody holds',
  async function (path: string) {
    const fixture = stored<JanitorFixture>(this, 'janitorFixture');
    if (fixture.memory) {
      fixture.memory.fifo(`${fixture.root}/${path}`, false, true);
      return;
    }
    await release(await hold(this, join(fixture.root, path)));
    // The host adapter judging owners against another account than the one that made the FIFO.
    fixture.janitor = stored(this, 'janitorOtherAccount');
  },
);

When('the process that holds {string} lets it go', async function (path: string) {
  const fixture = stored<JanitorFixture>(this, 'janitorFixture');
  if (fixture.memory) {
    fixture.memory.fifo(`${fixture.root}/${path}`, false);
    return;
  }
  await release(stored<ChildProcess>(this, 'fifoHolder'));
});
