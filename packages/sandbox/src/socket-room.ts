// The room the Unix socket of srt needs below the folder of a sandbox, in one place: the adapter measures the folder it
// made (`srt-runner.ts`, `sandboxFolder`), and the entry of the scripts that start a sandbox predicts it from the
// temporary folder of the run before any payload (`require-sandbox-room.mjs`). Plain Node loads this file before an
// install, like `runtime-context.ts`: node: built-ins only, and nothing TypeScript does not erase.
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Parent de tous les dossiers par sandbox : le profil le refuse en lecture et ne rouvre que ses dossiers inscriptibles. */
export const SANDBOXES = 'aos-sb';
/** Le préfixe du dossier d'une sandbox sous le parent, que `mkdtemp` complète. */
export const FOLDER_PREFIX = 's-';
/**
 * Les caractères que `fs.mkdtemp` ajoute au préfixe : six (node_modules/@types/node/fs.d.ts, `mkdtemp` : « Generates
 * six random characters » ; davantage seulement sur un préfixe qui finit par des X, ce que `FOLDER_PREFIX` ne fait pas).
 */
const MKDTEMP_RANDOM = 'XXXXXX';
/**
 * Octets que srt ajoute au dossier temporaire de la sandbox pour son socket :
 * `srt-mux-${process.pid}-${(backendSeq++).toString(36)}.sock` (node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/
 * mux-proxy.js:24), précédé de `/`. Les 24 octets supposent un pid de 7 chiffres au plus et un numéro de séquence de
 * deux chiffres en base 36 au plus : les séquences 0 à 1295 (`zz`), soit 1296 sockets par processus srt.
 */
export const SOCKET_SUFFIX = 24;
/**
 * Octets au plus d'un chemin de socket Unix : `char sun_path[104]` de `sys/un.h` sous macOS, moins le NUL final. Un
 * chemin se compte en octets, non en caractères : une lettre hors ASCII en prend plusieurs.
 */
export const SOCKET_PATH_MAX = 103;

/** Vrai si le socket de srt tient sous le dossier temporaire `tmp` d'une sandbox. */
export function socketFits(tmp: string): boolean {
  return Buffer.byteLength(tmp) + SOCKET_SUFFIX <= SOCKET_PATH_MAX;
}

/** Le dossier temporaire d'une sandbox sous `tmpRoot`, tel que l'adaptateur le fera : `<tmpRoot>/aos-sb/s-XXXXXX/tmp`. */
export function sandboxTmpOf(tmpRoot: string): string {
  return join(tmpRoot, SANDBOXES, FOLDER_PREFIX + MKDTEMP_RANDOM, 'tmp');
}

/**
 * Le contrôle d'entrée des scripts qui démarrent une sandbox : si le socket de srt ne tiendrait pas sous le dossier
 * temporaire de ce processus, celui que la sandbox prendra (`tmpdir()` : `srtOptions` de `code-tool.ts`,
 * `processRunnerOptions` de `process-options.ts`), à son chemin réel,
 * écrit le code seul et sort en 2, avant toute charge utile.
 */
export function requireSandboxRoom(): void {
  if (!socketFits(sandboxTmpOf(realpathSync(tmpdir())))) {
    process.stderr.write('aos: RUNTIME_ROOT_TOO_LONG\n');
    process.exit(2);
  }
}
