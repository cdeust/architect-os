// Two writers of one host journal (docs/design/journal/214.md), for the scenarios of the components that write one.
// Writer B is played by a process that does what a repair does: it takes the exclusive lock of the journal, reads it,
// and waits, between its read and its cut, for the go of the scenario; then it cuts back to the last line break it read,
// appends its line and flushes. Writer A is the caller's program, started meanwhile. A writer that took no lock would
// append at once, and B's cut would erase A's line, already flushed.
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { withInput } from '../src/child-input.js';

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

// The lock program observed (packages/sandbox/journal-lock.py): run under a Python that records, at each read, cut and
// write of the journal, whether another descriptor could take the exclusive lock (it must not: the lock is held), and
// which flush it calls. The journal is fd 3, opened read-only when `readOnly`.
const OBSERVER = [
  'import fcntl, importlib.util, json, os, sys',
  'helper, path, mode, access = sys.argv[1:5]',
  'seen = {"held": [], "flush": []}',
  'def held():',
  '    probe = os.open(path, os.O_RDONLY)',
  '    try:',
  '        fcntl.flock(probe, fcntl.LOCK_EX | fcntl.LOCK_NB)',
  '        fcntl.flock(probe, fcntl.LOCK_UN)',
  '        return False',
  '    except BlockingIOError:',
  '        return True',
  '    finally:',
  '        os.close(probe)',
  'real = {"ftruncate": os.ftruncate, "write": os.write, "pread": os.pread, "fsync": os.fsync, "fcntl": fcntl.fcntl}',
  'def cut(fd, n):',
  '    seen["held"].append(["cut", held()])',
  '    return real["ftruncate"](fd, n)',
  'def write(fd, data):',
  '    if fd == 3:',
  '        seen["held"].append(["write", held()])',
  '    return real["write"](fd, data)',
  'def pread(fd, n, offset):',
  '    seen["held"].append(["read", held()])',
  '    return real["pread"](fd, n, offset)',
  'def fsync(fd):',
  '    seen["flush"].append("fsync")',
  '    return real["fsync"](fd)',
  'def control(fd, op, *rest):',
  '    if op == getattr(fcntl, "F_FULLFSYNC", None):',
  '        seen["flush"].append("F_FULLFSYNC")',
  '    return real["fcntl"](fd, op, *rest)',
  'os.ftruncate, os.write, os.pread, os.fsync, fcntl.fcntl = cut, write, pread, fsync, control',
  'os.dup2(os.open(path, os.O_RDONLY if access == "ro" else os.O_RDWR | os.O_APPEND), 3)',
  'spec = importlib.util.spec_from_file_location("journal_lock", helper)',
  'module = importlib.util.module_from_spec(spec)',
  'spec.loader.exec_module(module)',
  'try:',
  '    code = module.main(mode)',
  'except OSError:',
  '    code = 1',
  'sys.stderr.write(json.dumps(seen))',
  'sys.exit(code)',
].join('\n');

/** What the lock program did on `path` in `mode`: its exit status, what it printed, and what was observed. */
export function observeJournalLock(
  helper: string,
  path: string,
  mode: 'read' | 'append',
  input: string,
  readOnly = false,
): { status: number | null; out: string; held: [string, boolean][]; flush: string[] } {
  const run = withInput(input, (stdin) =>
    spawnSync('/usr/bin/python3', ['-I', '-c', OBSERVER, helper, path, mode, readOnly ? 'ro' : 'rw'], {
      stdio: [stdin],
      env: {},
    }),
  );
  const seen = JSON.parse(run.stderr.toString()) as { held: [string, boolean][]; flush: string[] };
  return { status: run.status, out: run.stdout.toString(), ...seen };
}
