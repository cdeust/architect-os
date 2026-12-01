import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import {
  SandboxError,
  type Sandbox,
  type SandboxExit,
  type SandboxRequest,
  type SandboxRunner,
} from './port.js';
import type { SpecimenWorkspace } from './specimen-tool.js';

/**
 * Adaptateur en mémoire du port, pour les tests des appelants : un écho de stdin vers stdout, quel que soit
 * l'argv. Aucun processus, aucune isolation : il ne remplace jamais l'adaptateur srt hors des tests.
 */
export class InMemorySandboxRunner implements SandboxRunner {
  constructor(private readonly profiles: readonly string[]) {}

  async start(request: SandboxRequest): Promise<Sandbox> {
    if (!this.profiles.includes(request.profile))
      throw new SandboxError('PROFILE_INVALID', `profil inconnu : ${request.profile}`);
    if (request.command.length === 0) throw new SandboxError('COMMAND_NOT_FOUND', 'argv vide');
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let finish: (exit: SandboxExit) => void = () => {};
    const exited = new Promise<SandboxExit>((done) => {
      let settled = false;
      finish = (exit) => {
        if (settled) return;
        settled = true;
        stdout.end();
        stderr.end();
        done(exit);
      };
    });
    stdin.pipe(stdout, { end: false });
    stdin.on('end', () => finish({ code: 0, signal: null }));
    return {
      stdin,
      stdout,
      stderr,
      exited,
      stop: async () => {
        finish({ code: null, signal: 'SIGTERM' });
        return exited;
      },
    };
  }
}

/** Les fichiers d'un dossier, par chemin relatif ; l'ordre ne compte pas : l'évaluation lit l'ensemble. */
function filesUnder(root: string): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [relative(root, join(dir, entry.name))],
    );
  return walk(root);
}

/**
 * Adaptateur en mémoire du worktree d'un spécimen (`specimen-tool.ts`), pour les tests de la commande : un dossier
 * temporaire vide, retiré par `dispose`. Il n'extrait aucun commit et n'applique aucun changement : tout fichier que la
 * session y laisse est un changement.
 */
export class InMemorySpecimenWorkspace implements SpecimenWorkspace {
  open(_id: string, _base: string, _patch: string | undefined) {
    // Stryker disable next-line StringLiteral: équivalent: le préfixe ne fait que nommer un dossier temporaire neuf.
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-specimen-')));
    return {
      root,
      // Aucun dépôt : le commit dont le changement part n'est que nommé.
      commit: '0'.repeat(40),
      changes: () => filesUnder(root),
      dispose: () => rmSync(root, { recursive: true }),
    };
  }
}
