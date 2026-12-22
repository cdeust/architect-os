// Measures how often a synchronous launch of Node waits for ever for a program that reads its input
// (docs/design/journal/417.md). One command, about a minute:
//   node bench/child-input/measure.mjs
// Each row: six processes of Node start programs one after the other for nine seconds. A launch that has not ended after
// four seconds is counted as stuck, and stopped. The rows « file » give the same input through withInput.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withInput } from '../../packages/sandbox/src/child-input.ts';

const ROWS = [['pipe', 65536], ['pipe', 65537], ['pipe', 262144], ['file', 65537], ['file', 262144], ['output', 262144]];
const [SENDERS, DURATION_MS, STUCK_MS] = [6, 9000, 4000];
const READ = 'import sys; print(len(sys.stdin.buffer.read()))';

function send(way, size) {
  const input = 'x'.repeat(size);
  const options = { env: {}, encoding: 'utf8', timeout: STUCK_MS, maxBuffer: 1 << 30 };
  const python = (code, more) => spawnSync('/usr/bin/python3', ['-I', '-c', code], { ...options, ...more });
  const launch = {
    pipe: () => spawnSync('/usr/bin/python3', ['-I', '-c', READ], { ...options, input }),
    file: () => withInput(input, (stdin) => python(READ, { stdio: [stdin] })),
    output: () => python(`import sys; sys.stdout.write("x" * ${size})`, {}),
  }[way];
  const seen = { runs: 0, stuck: 0, wrong: 0 };
  for (const end = Date.now() + DURATION_MS; Date.now() < end; ) {
    const { status, stdout } = launch();
    seen.runs += 1;
    if (status === null) seen.stuck += 1;
    else if ((way === 'output' ? stdout.length : Number(stdout)) !== size) seen.wrong += 1;
  }
  return seen;
}

if (process.argv.length === 4) process.stdout.write(JSON.stringify(send(process.argv[2], Number(process.argv[3]))));
else {
  console.log(`${process.platform} ${process.arch}, Node ${process.version}, ${SENDERS} senders at once`);
  for (const [way, size] of ROWS) {
    const total = { runs: 0, stuck: 0, wrong: 0 };
    await Promise.all(Array.from({ length: SENDERS }, () => new Promise((resolve, reject) => {
      const sender = spawn(process.execPath, [fileURLToPath(import.meta.url), way, String(size)], { stdio: ['ignore', 'pipe', 'inherit'] });
      let text = '';
      sender.stdout.on('data', (part) => { text += part; });
      sender.on('close', (code) => {
        if (code !== 0) return reject(new Error(`a sender ended with ${code}`));
        for (const [name, count] of Object.entries(JSON.parse(text))) total[name] += count;
        resolve();
      });
    })));
    console.log(`${way.padEnd(6)} ${String(size).padStart(7)} bytes: ${total.runs} runs, ${total.stuck} stuck, ${total.wrong} wrong`);
  }
}
