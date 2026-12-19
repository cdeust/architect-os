// L'adaptateur git du port `StageRepository` (stage-commit.ts). Chaque appel passe par `hostGit` (tree-fingerprint.ts) :
// un argv, jamais un shell, les options fermées de git-closed.json, un environnement qui ne lit aucune configuration de
// la machine. L'arbre d'une porte est écrit dans un index privé, depuis les objets, comme le registre de réflexion de
// `scripts/prepare-project.mjs` : aucune règle d'exclusion, aucun index ni hook du projet n'y prend part.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { machineIndependentGitEnvironment } from './git-closed.js';
import { gitPassRepository } from './pass-repository.js';
import {
  StageRefusal,
  type StageChange,
  type StageCommitInfo,
  type StageRepository,
} from './stage-commit.js';
import { resolveWorktree } from './worktree.js';
import { fingerprintTree, hostGit } from './tree-fingerprint.js';

const WHAT = "le commit d'une porte";

/**
 * La racine du worktree d'une porte : `path` doit l'être, canonique, comme pour Step (`rootOf`) ; sinon le refus
 * `STAGE_WORKTREE_ROOT_REQUIRED`, qui ne nomme aucun chemin.
 */
export function stageWorktree(path: string): string {
  let worktree: string | undefined;
  try {
    worktree = resolveWorktree(path).worktree;
    if (worktree !== realpathSync(resolve(path))) worktree = undefined;
  } catch {
    worktree = undefined;
  }
  if (worktree === undefined) throw new StageRefusal('STAGE_WORKTREE_ROOT_REQUIRED');
  return worktree;
}

/** Une entrée de `diff-tree --raw` : le mode nouveau, puis le statut. */
function rawEntry(): RegExp {
  return /^:[0-7]{6} ([0-7]{6}) [0-9a-f]{40} [0-9a-f]{40} ([A-Z])$/;
}

/** Une entrée de `ls-tree` pour un blob : son mode et son empreinte. */
function treeEntry(): RegExp {
  return /^([0-7]{6}) blob ([0-9a-f]{40})\t/;
}

/** Un champ séparé par NUL : ce que git écrit pour une liste `-z`, son dernier champ vide retiré. */
function nulFields(text: string): string[] {
  const fields = text.split('\0');
  fields.pop();
  return fields;
}

/** Le dépôt du worktree que `root` rend ; chaque appel git est borné à `timeoutMs`. */
export function gitStageRepository(root: () => string, timeoutMs = 60_000): StageRepository {
  const pass = gitPassRepository(root, timeoutMs);
  const bytes = (call: readonly string[], own: Readonly<Record<string, string>> = {}, input?: Buffer) =>
    hostGit(WHAT, root(), call, machineIndependentGitEnvironment(own), timeoutMs, input);
  const text = (call: readonly string[], own?: Readonly<Record<string, string>>, input?: Buffer) =>
    bytes(call, own, input).toString('utf8');
  return {
    head: () => pass.head(),
    clean: () => fingerprintTree(root(), timeoutMs).clean,
    commitsNaming(commit, naming): StageCommitInfo[] {
      // Un commit par champ NUL ; ses parties séparées par U+001F, que ni un sujet de porte ni son corps ne portent.
      // `--grep` ne fait que trier : la règle compare le sujet entier ; l'auteur n'est pas lu.
      const call = ['log', '--first-parent', '-z', '--fixed-strings', `--grep=${naming}`];
      const listed = text([...call, '--format=%H%x1f%P%x1f%s%x1f%b', commit, '--']);
      return nulFields(listed).map((record) => {
        const [hash, parents, subject, body] = record.split('\x1f') as [string, string, string, string];
        return {
          commit: hash,
          parents: parents === '' ? [] : parents.split(' '),
          subject,
          body: body.replace(/\n+$/, ''),
        };
      });
    },
    changes(commit): StageChange[] {
      // `--root` : un commit racine se compare à l'arbre vide ; `--no-commit-id` : aucune ligne d'en-tête.
      const call = [
        'diff-tree',
        '--root',
        '--no-commit-id',
        '-r',
        '-z',
        '--raw',
        '--no-abbrev',
        '--no-renames',
      ];
      const fields = nulFields(text([...call, '--ignore-submodules=all', commit]));
      const changed: StageChange[] = [];
      for (let at = 0; at < fields.length; at += 2) {
        const entry = rawEntry().exec(fields[at] as string);
        if (entry === null) throw new Error(`${WHAT} a échoué : git diff-tree ${commit}`);
        changed.push({
          path: fields[at + 1] as string,
          mode: entry[1] as string,
          status: entry[2] as string,
        });
      }
      return changed;
    },
    read(commit, path) {
      if (path === '' || isAbsolute(path) || path.split('/').includes('..')) return undefined;
      const listed = text(['--literal-pathspecs', 'ls-tree', '-z', commit, '--', path]);
      const entry = treeEntry().exec(listed);
      if (entry === null || listed !== `${entry[0]}${path}\0`) return undefined;
      return { mode: entry[1] as string, bytes: bytes(['cat-file', 'blob', entry[2] as string]) };
    },
    treeWith(commit, path, content) {
      const blob = text(['hash-object', '-w', '--no-filters', '--stdin'], {}, Buffer.from(content)).trim();
      const folder = mkdtempSync(join(tmpdir(), 'aos-stage-'));
      try {
        const index = { GIT_INDEX_FILE: join(folder, 'index') };
        text(['read-tree', commit], index);
        text(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], index);
        return text(['write-tree'], index).trim();
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    writeCommit: (request) => pass.writeCommit(request),
    advance: (branch, expected, commit) => pass.advance(branch, expected, commit),
    checkout(from, to) {
      // La fusion à deux arbres : l'index et les fichiers vont de `from` à `to`, et git refuse un fichier local changé.
      text(['read-tree', '-m', '-u', from, to]);
    },
  };
}
