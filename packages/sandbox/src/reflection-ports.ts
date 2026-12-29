// Les deux ports du pas de réflexion et leurs adaptateurs : la base d'erreurs du worktree, que l'hôte seul remplace, et
// les sources d'une étape refusée (son dossier `steps/<nom>/`, les tentatives gardées sous la racine admise).
import { closeSync, constants, lstatSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { readPrivateText } from './private-text.js';
import { diskName } from './step-outputs.js';

/** La base d'erreurs : son texte, `undefined` si elle manque, et son remplacement entier. */
export interface ErrorBaseStore {
  read(): string | undefined;
  replace(text: string): void;
}

/** Les fichiers committés d'une étape. */
export type StepFileName = 'brief.md' | 'step.json' | 'record.json';

/** Ce que la réflexion lit d'une étape. */
export interface ReflectionSources {
  /** Le texte d'un fichier de `steps/<step>/`, `undefined` s'il n'y est pas un fichier ordinaire. */
  stepFile(step: string, file: StepFileName): string | undefined;
  /** La tentative gardée de l'étape sous le run que son enregistrement nomme : de quoi lire un de ses fichiers. */
  attempt(run: string, step: string): ((file: string) => string | undefined) | undefined;
}

export class InMemoryErrorBaseStore implements ErrorBaseStore {
  constructor(public text: string | undefined = undefined) {}
  read(): string | undefined {
    return this.text;
  }
  replace(text: string): void {
    this.text = text;
  }
}

export class InMemoryReflectionSources implements ReflectionSources {
  constructor(
    readonly steps: Map<string, Partial<Record<StepFileName, string>>> = new Map(),
    /** Par étape, puis par run, les fichiers gardés. */
    readonly kept: Map<string, Map<string, Map<string, string>>> = new Map(),
  ) {}
  stepFile(step: string, file: StepFileName): string | undefined {
    return this.steps.get(step)?.[file];
  }
  attempt(run: string, step: string): ((file: string) => string | undefined) | undefined {
    const files = this.kept.get(step)?.get(run);
    return files === undefined ? undefined : (file: string) => files.get(file);
  }
}

/** Un fichier ordinaire en UTF-8, lu sans suivre de lien au dernier composant ; `undefined` sinon. */
function regular(path: string): string | undefined {
  if (lstatSync(path, { throwIfNoEntry: false })?.isFile() !== true) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch {
    // Pas de l'UTF-8 : ce n'est pas un fichier à lire.
  }
  return undefined;
}

/** Un dossier réel : ni absent, ni un lien. */
const realFolder = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/**
 * La base au chemin que rend `path`, appelé à chaque opération. Son dossier doit être un dossier réel, jamais un lien :
 * la lecture d'un dossier lié ne rend rien, et le remplacement l'ouvre avec `O_DIRECTORY | O_NOFOLLOW` avant d'écrire
 * un fichier à côté puis de le renommer : jamais à moitié écrite, et refusée sur un dossier lié.
 */
export function fileErrorBaseStore(path: () => string): ErrorBaseStore {
  return {
    read: () => (realFolder(dirname(path())) ? regular(path()) : undefined),
    replace(text) {
      const file = path();
      const folder = dirname(file);
      const descriptor = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      try {
        // Le nom porte 48 bits pris au hasard : aucun fichier ne l'occupe déjà.
        const temporary = join(folder, `.errors.${randomBytes(6).toString('hex')}.tmp`);
        writeFileSync(temporary, text);
        renameSync(temporary, file);
      } finally {
        closeSync(descriptor);
      }
    },
  };
}

/**
 * Les sources réelles : `steps/<nom>/` sous la racine du worktree (rendue par `worktree`, appelée à chaque lecture), et `state/steps/<run>/<nom>/` sous la racine
 * admise, dont chaque fichier est lu comme un fichier privé de l'utilisateur `uid` (`readPrivateText` : ordinaire, un
 * seul lien, mode 0600 au plus, 1 Mio au plus). Un fichier qui ne passe pas est absent.
 */
export function fileReflectionSources(worktree: () => string, state: string, uid: number): ReflectionSources {
  return {
    stepFile(step, file) {
      const folder = join(worktree(), 'steps', step);
      return realFolder(folder) ? regular(join(folder, file)) : undefined;
    },
    attempt(run, step) {
      const folder = join(state, run, step);
      if (![state, join(state, run), folder].every(realFolder)) return undefined;
      return (file: string) => {
        try {
          // Stryker disable next-line StringLiteral: équivalent: le message du refus est jeté par le catch qui suit.
          return readPrivateText(join(folder, diskName(file)), uid, 'REFLECTION_KEPT_UNREADABLE');
        } catch {
          // Refusé par `readPrivateText` ou absent : pas un fichier de la tentative.
        }
        return undefined;
      };
    },
  };
}
