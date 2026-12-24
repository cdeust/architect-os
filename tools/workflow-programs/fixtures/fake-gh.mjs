// A stand-in for gh, started by the scenarios of the AttestationVerifier as `node fake-gh.mjs <record> <mode> ...argv`.
// `attestation trusted-root` prints the keys, `the root`, unless the mode is rootless (it exits 1) or silent (it never
// ends by itself). `attestation verify` writes the arguments gh would receive and the files they name to <record>, then
// behaves as the mode says: json:<text> prints the text and exits 0; exit exits 1; sleep never ends by itself; signal ends
// by SIGKILL; noisy writes 256 KiB on stderr, then prints [].
import { readFileSync, writeFileSync } from 'node:fs';

const [record, mode, ...argv] = process.argv.slice(2);
const forever = () => setInterval(() => undefined, 1000);
if (argv[1] === 'trusted-root') {
  if (mode === 'rootless') process.exitCode = 1;
  else if (mode === 'silent') forever();
  else process.stdout.write('the root');
} else {
  const files = argv.filter((argument) => argument.startsWith('/'));
  const texts = files.map((file) => readFileSync(file, 'utf8'));
  writeFileSync(record, JSON.stringify({ argv, files, texts }));
  if (mode.startsWith('json:')) process.stdout.write(mode.slice('json:'.length));
  else if (mode === 'exit') process.exitCode = 1;
  else if (mode === 'sleep') forever();
  else if (mode === 'signal') process.kill(process.pid, 'SIGKILL');
  else if (mode === 'noisy') {
    process.stderr.write('x'.repeat(256 * 1024));
    process.stdout.write('[]');
  }
}
