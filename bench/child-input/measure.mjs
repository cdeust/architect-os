// Measures how often Node waits for ever for a program that reads its input (docs/design/journal/417.md).
// One command, about a minute:
//   node bench/child-input/measure.mjs
// Each row: six processes of Node start programs one after the other for seven seconds. A launch that has not ended
// after four seconds is stopped and counted as stuck; one that ends with an error, or without having read its whole
// input, as wrong. The rows:
//   option   spawnSync of Python, the input under the option `input`
//   git      the same option, given to `git hash-object`
//   file     spawnSync of Python, the same input through withInput
//   async    spawn of Python, the input written to its stream
//   output   spawnSync of Python without an input, which writes as many bytes
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { withInput } from '../../packages/sandbox/src/child-input.ts';

const ROWS = [
  ['option', 65536],
  ['option', 65537],
  ['option', 262144],
  ['git', 65537],
  ['file', 65537],
  ['file', 262144],
  ['async', 65537],
  ['output', 262144],
];
const [SENDERS, DURATION_MS, STUCK_MS] = [6, 7000, 4000];
const PYTHON = ['/usr/bin/python3', '-I', '-c'];
const READ = [...PYTHON, 'import sys; print(len(sys.stdin.buffer.read()))'];
const OPTIONS = { env: {}, encoding: 'utf8', timeout: STUCK_MS, maxBuffer: 1 << 30 };

function start([program, ...args], more) {
  const { stdout, status, error } = spawnSync(program, args, { ...OPTIONS, ...more });
  return { stdout, status, stuck: error?.code === 'ETIMEDOUT' };
}

function startAsync([program, ...args], input) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: {}, stdio: ['pipe', 'pipe', 'inherit'] });
    let [stdout, stuck] = ['', false];
    const limit = setTimeout(() => {
      stuck = true;
      child.kill('SIGKILL');
    }, STUCK_MS);
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.stdout.on('data', (part) => { stdout += part; });
    child.on('close', (status) => {
      clearTimeout(limit);
      resolve({ stdout, status, stuck });
    });
    child.stdin.end(input);
  });
}

async function send(way, size) {
  const input = 'x'.repeat(size);
  const blob = createHash('sha1').update(`blob ${size}\0${input}`).digest('hex');
  const [launch, expected] = {
    option: [() => start(READ, { input }), `${size}\n`],
    git: [() => start(['/usr/bin/git', 'hash-object', '--stdin'], { input, cwd: '/' }), `${blob}\n`],
    file: [() => withInput(input, (stdin) => start(READ, { stdio: [stdin] })), `${size}\n`],
    async: [() => startAsync(READ, input), `${size}\n`],
    output: [() => start([...PYTHON, `import sys; sys.stdout.write("x" * ${size})`], {}), input],
  }[way];
  const seen = { runs: 0, stuck: 0, wrong: 0 };
  for (const end = Date.now() + DURATION_MS; Date.now() < end; ) {
    const { stdout, status, stuck } = await launch();
    seen.runs += 1;
    if (stuck) seen.stuck += 1;
    else if (status !== 0 || stdout !== expected) seen.wrong += 1;
  }
  return seen;
}

function sender(way, size) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), way, String(size)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let text = '';
    child.stdout.on('data', (part) => { text += part; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(JSON.parse(text));
      else reject(new Error(`a sender ended with ${code}`));
    });
  });
}

const [way, size] = process.argv.slice(2);
if (way !== undefined) {
  console.log(JSON.stringify(await send(way, Number(size))));
} else {
  console.log(`${process.platform} ${process.arch}, Node ${process.versions.node}`);
  for (const [row, bytes] of ROWS) {
    const all = await Promise.all(Array.from({ length: SENDERS }, () => sender(row, bytes)));
    const sum = (name) => all.reduce((total, one) => total + one[name], 0);
    console.log(
      `${row.padEnd(6)} ${String(bytes).padStart(7)} bytes: ${sum('runs')} runs, ${sum('stuck')} stuck, ${sum('wrong')} wrong`,
    );
  }
}
