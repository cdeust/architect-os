// Two writers of one host journal (docs/design/journal/214.md), for the scenarios of the components that write one.
// Writer B is played by a process that does what a repair does: it takes the exclusive lock of the journal, reads it,
// and waits, between its read and its cut, for the go of the scenario; then it cuts back to the last line break it read,
// appends its line and flushes. Writer A is the caller's program, started meanwhile. A writer that took no lock would
// append at once, and B's cut would erase A's line, already flushed.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';

/** The line writer B appends. */
export const OTHER_WRITER_LINE = '{"outcome":"stopped","hash":"h","step":"y"}';

const WRITER_B = [
  'import fcntl, os, sys',
  'fd = os.open(sys.argv[1], os.O_RDWR | os.O_APPEND)',
  'fcntl.flock(fd, fcntl.LOCK_EX)',
  'data = os.pread(fd, os.fstat(fd).st_size, 0)',
  'print("read", flush=True)',
  'sys.stdin.readline()',
  'os.ftruncate(fd, data.rfind(b"\\n") + 1)',
  `os.write(fd, ${JSON.stringify(OTHER_WRITER_LINE + '\n')}.encode())`,
  'os.fsync(fd)',
].join('\n');

/** The first line `child` prints, or what it printed when it exits. */
function firstLine(child: ChildProcess): Promise<string> {
  return new Promise((resolve) => {
    let out = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes('\n')) resolve(out.split('\n')[0] as string);
    });
    child.on('exit', () => resolve(out));
  });
}

/** Whether `child` exits within `ms`. */
function exitsWithin(child: ChildProcess, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Starts writer B on `path` and waits until it has read under its lock; then starts writer A, `program` `args`, which
 * prints `start` before it writes. Gives A two seconds to end on its own, lets B cut and append, and waits for both.
 * True when A was still waiting when B was let go: it had not written past B's lock.
 */
export async function whileAnotherWriterHoldsTheJournal(
  path: string,
  program: string,
  args: string[],
): Promise<boolean> {
  const b = spawn('/usr/bin/python3', ['-I', '-c', WRITER_B, path], { stdio: ['pipe', 'pipe', 'inherit'] });
  assert.equal(await firstLine(b), 'read');
  const a = spawn(program, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  assert.equal(await firstLine(a), 'start');
  // Given that time, a writer that takes no lock has appended, and ended, before B cuts.
  const waited = !(await exitsWithin(a, 2000));
  b.stdin?.end('go\n');
  assert.equal(await exitsWithin(b, 30_000), true);
  assert.equal(await exitsWithin(a, 30_000), true);
  assert.equal(a.exitCode, 0);
  return waited;
}
