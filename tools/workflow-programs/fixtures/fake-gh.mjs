// A stand-in for gh, started by the scenarios of the AttestationVerifier as `node fake-gh.mjs <record> <mode> ...argv`:
// it writes the arguments gh would receive and the subject file they name to <record>, then behaves as <mode> says.
// json:<text> prints the text and exits 0; exit exits 1; sleep never ends by itself; signal ends by SIGKILL; noisy
// writes 256 KiB on stderr, then prints [].
import { readFileSync, writeFileSync } from 'node:fs';

const [record, mode, ...argv] = process.argv.slice(2);
writeFileSync(record, JSON.stringify({ argv, subject: readFileSync(argv[2], 'utf8'), path: argv[2] }));
if (mode.startsWith('json:')) process.stdout.write(mode.slice('json:'.length));
else if (mode === 'exit') process.exitCode = 1;
else if (mode === 'sleep') setInterval(() => undefined, 1000);
else if (mode === 'signal') process.kill(process.pid, 'SIGKILL');
else if (mode === 'noisy') {
  process.stderr.write('x'.repeat(256 * 1024));
  process.stdout.write('[]');
}
