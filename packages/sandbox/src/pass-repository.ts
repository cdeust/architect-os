// L'adaptateur git du port `PassRepository` (pass-commit.ts). Chaque appel passe par `hostGit` (tree-fingerprint.ts),
// le lanceur de l'empreinte : un argv, jamais un shell ; les options fermées de git-closed.json devant la sous-commande
// (aucun moniteur de fichiers, aucun hook, les attributs de l'arbre vide, aucune descente dans un dépôt imbriqué) ; un
// environnement qui ne lit aucune configuration de la machine, auquel le commit ajoute l'identité et la date qu'il pose
// lui-même. Aucun chemin ni nom ne vient d'une session : la branche est celle que `HEAD` nomme, et `isWorkBranch` l'a
// admise avant qu'elle entre dans un argv.
import { isAbsolute } from 'node:path';
import { machineIndependentGitEnvironment } from './git-closed.js';
import {
  PASS_IDENTITY,
  type PassBlob,
  type PassCommitRequest,
  type PassHead,
  type PassRepository,
} from './pass-commit.js';
import { passChangedPaths } from './git-worktree.js';
import { hostGit } from './tree-fingerprint.js';

const WHAT = 'le commit de la passe';

function hash(): RegExp {
  return /^[0-9a-f]{40}$/;
}

/** Une entrée de `diff-tree --raw` : les deux modes, les deux empreintes entières, puis le statut ; l'empreinte gardée est la nouvelle. */
function rawEntry(): RegExp {
  return /^:[0-7]{6} ([0-7]{6}) [0-9a-f]{40} ([0-9a-f]{40}) ([A-Z])$/;
}

/** Une entrée de `diff-tree -r -z --raw --no-abbrev` : le chemin, le mode nouveau, l'empreinte nouvelle, le statut. */
export interface RawDiffEntry {
  readonly path: string;
  readonly mode: string;
  readonly blob: string;
  readonly status: string;
}

/**
 * Les entrées que `git <call>` (un `diff-tree -r -z --raw --no-abbrev`) a imprimées : pour chaque chemin, deux champs
 * finis par NUL, l'entrée puis le nom tel que git l'écrit. Tout autre texte fait échouer l'appel, sous le message fixe
 * de `what`, comme un appel qui échoue (`hostGit`).
 */
export function rawDiffEntries(what: string, call: readonly string[], printed: string): RawDiffEntry[] {
  const failed = (): Error => new Error(`${what} a échoué : git ${call.join(' ')}`);
  const fields = printed.split('\0');
  // Le dernier champ est le vide qui suit le dernier NUL.
  if (fields.pop() !== '' || fields.length % 2 !== 0) throw failed();
  const entries: RawDiffEntry[] = [];
  for (let at = 0; at < fields.length; at += 2) {
    const entry = rawEntry().exec(fields[at] as string);
    if (entry === null) throw failed();
    entries.push({
      path: fields[at + 1] as string,
      mode: entry[1] as string,
      blob: entry[2] as string,
      status: entry[3] as string,
    });
  }
  return entries;
}

/** Une ligne de `cat-file --batch-check` pour un blob : son empreinte, `blob`, sa taille en octets. */
function blobSize(): RegExp {
  return /^([0-9a-f]{40}) blob (0|[1-9][0-9]*)$/;
}

/** Le dépôt du worktree que `root` rend ; chaque appel git est borné à `timeoutMs`. */
export function gitPassRepository(root: () => string, timeoutMs = 60_000): PassRepository {
  const git = (call: readonly string[], own: Readonly<Record<string, string>> = {}): string =>
    hostGit(WHAT, root(), call, machineIndependentGitEnvironment(own), timeoutMs).toString('utf8');
  /** Une empreinte de 40 chiffres hexadécimaux, ou l'échec de l'appel. */
  const hashOf = (call: readonly string[], own?: Readonly<Record<string, string>>): string => {
    const printed = git(call, own).trim();
    if (!hash().test(printed)) throw new Error(`${WHAT} a échoué : git ${call.join(' ')}`);
    return printed;
  };
  return {
    head(): PassHead {
      // `HEAD` détaché s'imprime `HEAD` ; une branche, son nom complet.
      const name = git(['rev-parse', '--symbolic-full-name', 'HEAD']).trim();
      const commit = hashOf(['rev-parse', '--verify', 'HEAD^{commit}']);
      return {
        branch: name.startsWith('refs/heads/') ? name.slice('refs/heads/'.length) : undefined,
        commit,
      };
    },
    changedPaths(commit, tree) {
      return passChangedPaths(git, commit, tree);
    },
    blobs(commit, tree): PassBlob[] {
      const call = [
        'diff-tree',
        '-r',
        '-z',
        '--raw',
        '--no-abbrev',
        '--no-renames',
        '--ignore-submodules=all',
        commit,
        tree,
      ];
      // Un chemin retiré n'apporte aucun blob au commit.
      const kept = rawDiffEntries(WHAT, call, git(call)).filter(({ status }) => status !== 'D');
      if (kept.length === 0) return [];
      // La taille de chacun, d'un seul appel ; ce qui n'est pas un blob du magasin (un commit, un objet absent) échoue.
      const sized = ['cat-file', '--batch-check'];
      const sizes = hostGit(
        WHAT,
        root(),
        sized,
        machineIndependentGitEnvironment(),
        timeoutMs,
        Buffer.from(kept.map(({ blob }) => `${blob}\n`).join('')),
      )
        .toString('utf8')
        .split('\n');
      const unsized = (): Error => new Error(`${WHAT} a échoué : git ${sized.join(' ')}`);
      // Une ligne par blob demandé, chacune finie par un saut de ligne : ni moins, ni plus.
      if (sizes.length !== kept.length + 1) throw unsized();
      return kept.map(({ path, mode, blob }, at) => {
        const line = blobSize().exec(sizes[at] as string);
        if (line?.[1] !== blob) throw unsized();
        return {
          path,
          mode,
          size: Number(line[2]),
          read: () =>
            hostGit(WHAT, root(), ['cat-file', 'blob', blob], machineIndependentGitEnvironment(), timeoutMs),
        };
      });
    },
    writeCommit({ tree, parent, subject, body, seconds }: PassCommitRequest) {
      const date = `${seconds} +0000`;
      return hashOf(['commit-tree', '--no-gpg-sign', '-p', parent, '-m', subject, '-m', body, tree], {
        GIT_AUTHOR_NAME: PASS_IDENTITY.name,
        GIT_AUTHOR_EMAIL: PASS_IDENTITY.email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: PASS_IDENTITY.name,
        GIT_COMMITTER_EMAIL: PASS_IDENTITY.email,
        GIT_COMMITTER_DATE: date,
      });
    },
    advance(branch, expected, commit) {
      const ref = `refs/heads/${branch}`;
      try {
        // L'ancienne valeur donnée à `update-ref` en fait une comparaison puis un échange, sous le verrou de la référence.
        git(['update-ref', ref, commit, expected]);
        return true;
      } catch (error) {
        // Refusé : la branche a bougé (ou n'existe plus : `for-each-ref` n'imprime alors rien), ou l'appel a échoué pour
        // une autre raison, qui reste un échec.
        if (git(['for-each-ref', '--format=%(objectname)', ref]).trim() !== expected) return false;
        throw error;
      }
    },
    settleIndex(commit) {
      git(['read-tree', '--reset', commit]);
    },
    ignoringFiles() {
      const environment = machineIndependentGitEnvironment();
      // Les chemins non suivis qu'une règle écarte, un dossier écarté en entier nommé une fois.
      const ignored = hostGit(
        WHAT,
        root(),
        ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
        environment,
        timeoutMs,
      );
      if (ignored.length === 0) return [];
      // Pour chacun, la règle qui l'écarte : fichier, ligne, motif, chemin, séparés par NUL. Un nom qui n'est pas de
      // l'UTF-8 est lu avec des caractères de remplacement : il ne se retrouve dans aucun commit, et le refus tient.
      const fields = hostGit(
        WHAT,
        root(),
        ['check-ignore', '-v', '-z', '--stdin'],
        environment,
        timeoutMs,
        ignored,
      )
        .toString('utf8')
        .split('\0');
      // Le dernier champ est le vide qui suit le dernier NUL.
      return [...new Set(fields.slice(0, -1).filter((_, at) => at % 4 === 0))];
    },
    holds(commit, path) {
      // Un chemin hors de l'arbre (absolu comme `info/exclude` d'un worktree lié, vide ou qui remonte) ne peut être
      // dans aucun commit ; `ls-tree` sortirait en 128 au lieu de répondre faux.
      if (path === '' || isAbsolute(path) || path.split('/').includes('..')) return false;
      // Un chemin pris tel quel, jamais comme un motif.
      return git(['--literal-pathspecs', 'ls-tree', '-z', '--name-only', commit, '--', path]) === `${path}\0`;
    },
  };
}
