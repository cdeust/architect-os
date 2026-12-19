// The gate of a decision on a real terminal (journal §333). features/scripts/gate-pty.py starts this in a
// pseudo-terminal: once it has said READY, the driver types ahead and signals SIGUSR2 (SIGUSR1 starts Node's
// debugger); the gate then drops what the terminal holds and asks, and the driver types after the prompt.
import { readGateDecision } from '../../packages/sandbox/src/decision-line.js';

// The listener first, then READY: the driver signals once it read READY. A signal listener does not hold the process:
// the interval does, until the driver signals.
const hold = setInterval(() => undefined, 60_000);
const signalled = new Promise((resolve) => process.once('SIGUSR2', resolve));
process.stderr.write('READY\n');
await signalled;
clearInterval(hold);
const line = await readGateDecision(process.stdin, (again) => {
  process.stderr.write(again ? 'ASK-AGAIN>\n' : 'ASK>\n');
});
process.stderr.write(`RESULT=${JSON.stringify(line)}\n`);
process.exit(0);
