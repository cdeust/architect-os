// Les deux ports du pas de réflexion et leurs adaptateurs : la base d'erreurs du worktree, que l'hôte seul remplace, et
// les sources d'une étape refusée (son dossier `steps/<nom>/`, les tentatives gardées sous la racine admise).
import { lstatSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { readPrivateText } from './private-text.js';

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
  /** Chaque tentative gardée de l'étape, dans un ordre quelconque : de quoi lire un de ses fichiers. */
  attempts(step: string): ((file: string) => string | undefined)[];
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
    readonly kept: Map<string, Map<string, string>[]> = new Map(),
  ) {}
  stepFile(step: string, file: StepFileName): string | undefined {
    return this.steps.get(step)?.[file];
  }
  attempts(step: string): ((file: string) => string | undefined)[] {
    return (this.kept.get(step) ?? []).map((files) => (file: string) => files.get(file));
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

/** La base au chemin que rend `path`, appelé à chaque opération ; remplacée par un fichier écrit à côté puis renommé : jamais à moitié écrite. */
export function fileErrorBaseStore(path: () => string): ErrorBaseStore {
  return {
    read: () => regular(path()),
    replace(text) {
      const temporary = join(dirname(path()), `.errors.${randomBytes(6).toString('hex')}.tmp`);
      // Le nom porte 48 bits pris au hasard : aucun fichier ne l'occupe déjà.
      writeFileSync(temporary, text);
      renameSync(temporary, path());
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
      return lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()
        ? regular(join(folder, file))
        : undefined;
    },
    attempts(step) {
      const folder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
      if (!folder(state)) return [];
      return readdirSync(state)
        .filter((run) => folder(join(state, run)))
        .map((run) => join(state, run, step))
        .filter(folder)
        .map((folder) => (file: string) => {
          try {
            // Stryker disable next-line StringLiteral: équivalent: le message du refus est jeté par le catch qui suit.
            return readPrivateText(join(folder, file), uid, 'REFLECTION_KEPT_UNREADABLE');
          } catch {
            // Refusé par `readPrivateText` ou absent : pas un fichier de la tentative.
          }
          return undefined;
        });
    },
  };
}
