// Le dossier `steps/` du worktree (docs/design/orchestration-fable-5-2.md, §14) : le seul endroit où l'hôte écrit ce
// qu'une étape laisse dans le dépôt. Le chemin est construit ici, depuis le worktree et un nom déjà validé ; aucun
// chemin ne vient d'une session.
//
// La publication se fait d'un seul renommage (§14, « publication d'un seul geste ») : les fichiers sont écrits et
// synchronisés dans un dossier de préparation, frère de `steps/<nom>` dans `steps/` (le même système de fichiers, là où
// le renommage est atomique, ce que le dossier de la racine d'exécution ne garantit pas), puis ce dossier prend le nom
// `steps/<nom>` d'un seul `rename`. Un lecteur voit soit rien, soit le dossier entier ; une mort de l'hôte ne laisse
// jamais un `steps/<nom>` à moitié écrit, ni un nom vide refusé pour toujours. Le dossier de préparation porte un nom
// qu'aucune étape ne peut porter (il commence par `.`, `StepNameSchema` exige une lettre) et que `.gitignore` écarte :
// celui qu'une mort laisserait n'entre ni dans la règle de `steps/`, ni dans l'empreinte de l'arbre, ni dans un commit.
// Déclarations lues : node_modules/@types/node/fs.d.ts (mkdtempSync, renameSync, fsyncSync, fchmodSync, openSync avec
// `constants.O_EXCL | O_NOFOLLOW`, rmdirSync, unlinkSync).
import {
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { join } from 'node:path';
import { onlyStageFiles } from './stage-commit.js';

/** Le dossier `steps/` : un nom d'étape y a-t-il déjà son dossier, et l'y écrire une fois. */
export interface StepsFolder {
  /**
   * Crée `steps/` s'il manque, avant toute session : le refus d'écriture du profil du constructeur porte alors sur un
   * dossier qui existe, sur chaque hôte (sous Linux, srt pose un fichier vide à la place d'un chemin refusé absent).
   */
  prepare(): void;
  /** Vrai pour tout ce qui occupe `steps/<nom>`, un lien pendant compris. */
  exists(name: string): boolean;
  /**
   * Les noms que porte `steps/<nom>/`, `undefined` s'il n'y a rien ; lève si ce n'est pas un dossier ordinaire.
   */
  held(name: string): readonly string[] | undefined;
  /**
   * Pose `steps/<nom>/` avec chaque fichier (nom de fichier -> texte), d'un seul renommage, sans jamais remplacer un
   * fichier ni un dossier qui en porte un. Le dossier des portes (journal §333), qui porte déjà `intent.md`, `spec.md`
   * et `plan.md` commités, reçoit chaque fichier d'un lien neuf, `record.json` en dernier.
   */
  publish(name: string, files: Readonly<Record<string, string>>): void;
}

/** Le préfixe des dossiers de préparation, écarté par `.gitignore` (`/steps/.*.publishing-*`). */
export const PUBLISHING_INFIX = '.publishing-';

/** Le mode d'un dossier et d'un fichier publiés, quel que soit le masque du processus (`aos` pose 077). */
const FOLDER_MODE = 0o755;
const FILE_MODE = 0o644;
const NEW_FILE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

/**
 * Les deux gestes de durabilité de la publication, ceux de node:fs, qu'un scénario remplace : le renommage du dossier
 * préparé sur son nom (pour poser une entrée entre le dernier contrôle et lui, ou le faire échouer comme une mort de
 * l'hôte juste avant lui) et la synchronisation d'un descripteur ouvert sur `path` (pour relever leur ordre).
 */
export interface PublishCalls {
  readonly rename: (from: string, to: string) => void;
  readonly sync: (descriptor: number, path: string) => void;
  /** Le lien neuf d'un fichier préparé dans le dossier des portes (journal §333), pour relever l'ordre ou échouer. */
  readonly link: (from: string, to: string) => void;
}

export const HOST_PUBLISH_CALLS: PublishCalls = {
  rename: (from, to) => renameSync(from, to),
  sync: (descriptor) => fsyncSync(descriptor),
  link: (from, to) => linkSync(from, to),
};

/** `lstat` : ce qui est au chemin sans suivre un lien, `undefined` s'il n'y a rien. */
function entry(path: string): Stats | undefined {
  return lstatSync(path, { throwIfNoEntry: false });
}

/** Un nom de fichier publié est un composant simple : ni séparateur, ni `.` ni `..`, ni vide. */
function isComponent(file: string): boolean {
  return file !== '' && file !== '.' && file !== '..' && !file.includes('/') && !file.includes('\0');
}

/**
 * Écrit un fichier neuf dans le dossier de préparation, le synchronise, et rend son mode publié ; `made` reçoit son
 * chemin dès qu'il existe, avant la première écriture, pour qu'un échec le retire.
 */
function writeNew(calls: PublishCalls, path: string, text: string, made: string[]): void {
  const descriptor = openSync(path, NEW_FILE, FILE_MODE);
  made.push(path);
  try {
    writeFileSync(descriptor, text);
    fchmodSync(descriptor, FILE_MODE);
    calls.sync(descriptor, path);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * `record.json` en dernier : sa présence dit que le dossier est entier, pour Deliver comme pour la passe suivante.
 */
function recordLast(names: readonly string[]): string[] {
  return [
    ...names.filter((file) => file !== 'record.json'),
    ...names.filter((file) => file === 'record.json'),
  ];
}

/** Le dossier de préparation, le dossier des portes et le nom de l'étape. */
interface Placement {
  readonly staging: string;
  readonly folder: string;
  readonly name: string;
}

/**
 * Lie chaque fichier préparé dans le dossier des portes, `record.json` en dernier. Un nom déjà pris fait échouer son
 * lien (EEXIST) : rien n'est remplacé, et ce que cet appel a lié part, dans l'ordre inverse.
 */
function linkInto(calls: PublishCalls, where: Placement, names: readonly string[]): void {
  const { staging, folder, name } = where;
  const linked: string[] = [];
  try {
    for (const file of recordLast(names)) {
      calls.link(join(staging, file), join(folder, file));
      linked.push(join(folder, file));
    }
  } catch (error) {
    for (const path of linked.reverse()) unlinkSync(path);
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`steps/${name} existe déjà`);
    throw error;
  }
}

/**
 * Le seul geste visible d'une publication neuve. Un dossier qui n'est pas vide, un fichier ou un lien à ce nom font
 * échouer le renommage (ENOTEMPTY, EEXIST, ENOTDIR) : rien n'est remplacé. Seul un dossier vide, posé entre le contrôle
 * et ce geste, serait remplacé, et il ne porte rien.
 */
function renameOnto(calls: PublishCalls, staging: string, folder: string, name: string): void {
  try {
    calls.rename(staging, folder);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOTDIR')
      throw new Error(`steps/${name} existe déjà`);
    throw error;
  }
}

/**
 * Le dossier de préparation part, et lui seul : ses fichiers, puis lui-même, vide. Un retrait qui échoue laisse un
 * dossier de préparation, que `.gitignore` écarte ; l'échec d'origine, s'il y en a un, est celui que l'appelant lit.
 */
function removeStaging(made: readonly string[], staging: string): void {
  try {
    for (const file of made) unlinkSync(file);
    rmdirSync(staging);
  } catch {
    // Rien à ajouter à l'issue de la publication.
  }
}

/**
 * Le dossier `steps/` réel. `root` rend la racine du worktree à chaque opération : c'est sous cette racine, et nulle
 * part ailleurs, que le profil du constructeur refuse l'écriture de `steps/`.
 */
export function stepsFolder(root: () => string, calls: PublishCalls = HOST_PUBLISH_CALLS): StepsFolder {
  /** Synchronise un dossier : ses entrées (un renommage, un fichier créé) survivent à une coupure ; `mode` le fixe d'abord. */
  const syncDirectory = (path: string, mode?: number): void => {
    const descriptor = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      if (mode !== undefined) fchmodSync(descriptor, mode);
      calls.sync(descriptor, path);
    } finally {
      closeSync(descriptor);
    }
  };
  const path = (): string => join(root(), 'steps');
  /** `steps` est-il là ? Il doit être un dossier ordinaire du worktree : ni un lien, ni un fichier. */
  const present = (): boolean => {
    const own = entry(path());
    if (own !== undefined && !own.isDirectory())
      throw new Error("steps n'est pas un dossier ordinaire du worktree");
    return own !== undefined;
  };
  return {
    prepare() {
      if (!present()) mkdirSync(path());
    },
    exists: (name) => present() && entry(join(path(), name)) !== undefined,
    held(name) {
      if (!present()) return undefined;
      const own = entry(join(path(), name));
      if (own === undefined) return undefined;
      if (!own.isDirectory()) throw new Error(`steps/${name} n'est pas un dossier ordinaire`);
      return readdirSync(join(path(), name));
    },
    publish(name, files) {
      if (!present()) throw new Error('steps a disparu pendant l’étape');
      const names = Object.keys(files);
      if (!names.every(isComponent)) throw new Error('nom de fichier publié refusé');
      const steps = path();
      const folder = join(steps, name);
      // Relu au moment d'écrire : une session de construction a tourné depuis le premier contrôle.
      // Un dossier déjà là n'est reçu que s'il est celui des portes : leurs trois fichiers, et rien d'autre.
      const gates = entry(folder);
      if (gates !== undefined && !(gates.isDirectory() && onlyStageFiles(readdirSync(folder))))
        throw new Error(`steps/${name} existe déjà`);
      const staging = mkdtempSync(join(steps, `.${name}${PUBLISHING_INFIX}`));
      // Ce que cet appel a créé dans le dossier de préparation, dans l'ordre : tout ce qu'un échec retire.
      const made: string[] = [];
      try {
        for (const file of names) writeNew(calls, join(staging, file), files[file] as string, made);
        syncDirectory(staging, FOLDER_MODE);
        if (gates !== undefined) linkInto(calls, { staging, folder, name }, names);
        else renameOnto(calls, staging, folder, name);
      } catch (error) {
        removeStaging(made, staging);
        throw error;
      }
      if (gates === undefined) return syncDirectory(steps);
      // Les fichiers sont liés dans le dossier des portes : la préparation n'en garde que des noms en double.
      syncDirectory(folder);
      removeStaging(made, staging);
    },
  };
}
