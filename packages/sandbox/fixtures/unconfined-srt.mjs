// Faux srt pour les tests : rend au canari le verdict d'une isolation qui tient, puis lance toute autre commande telle
// quelle, sans isolation. La commande joue ce que srt fait sur le disque de l'hôte (session-shell.feature).
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const argv = args.slice(args.indexOf('--') + 1);
if (argv.some((arg) => arg.endsWith('canary-probe.mjs'))) {
  process.stdout.write(`${JSON.stringify({ read: 'denied', connect: 'denied' })}\n`);
} else {
  const child = spawn(argv[0], argv.slice(1), { stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 1));
}
