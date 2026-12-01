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
  readonly memory?: { fifo(path: string, held: boolean): unknown };
}

Given('that root holds an owner FIFO {string} that a process holds', async function (path: string) {
  const fixture = stored<JanitorFixture>(this, 'janitorFixture');
  if (fixture.memory) {
    fixture.memory.fifo(`${fixture.root}/${path}`, true);
    return;
  }
  const fifo = join(fixture.root, path);
  // The shell prints once it holds the FIFO, then waits until it is stopped.
  const holder = spawn(
    '/bin/sh',
    ['-c', '/usr/bin/mkfifo "$1" && exec 9<>"$1" && echo held && exec /bin/sleep 60', 'sh', fifo],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  this.cleanups.push(() => void holder.kill('SIGKILL'));
  await new Promise<void>((done, fail) => {
    holder.stdout!.once('data', () => done());
    holder.once('exit', () => fail(new Error('the holder of the FIFO ended')));
  });
  assert.ok(lstatSync(fifo).isFIFO());
  this.state['fifoHolder'] = holder;
});

When('the process that holds {string} lets it go', async function (path: string) {
  const fixture = stored<JanitorFixture>(this, 'janitorFixture');
  if (fixture.memory) {
    fixture.memory.fifo(`${fixture.root}/${path}`, false);
    return;
  }
  const holder = stored<ChildProcess>(this, 'fifoHolder');
  const ended = new Promise((done) => holder.once('exit', done));
  holder.kill('SIGKILL');
  await ended;
});
