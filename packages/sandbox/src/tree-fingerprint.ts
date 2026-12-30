// L'empreinte de l'arbre d'un worktree (docs/design/orchestration-fable-5-2.md, §14, « L'empreinte de l'arbre ») :
// le commit de `HEAD`, l'arbre git du répertoire de travail entier, et si cet arbre est celui du commit. Git est lancé
// par un argv, jamais par un shell ; l'index du worktree n'est jamais touché : l'arbre se calcule dans un index
// temporaire, et en lecture seule (`fingerprintTree`) dans un dossier d'objets jetable (le vrai magasin en alternative),
// de sorte que rien n'est écrit dans le dépôt cible. `writeTreeFingerprint` écrit dans le vrai magasin pour le commit
// d'une passe (`pass-commit.ts`), qui relit et commite cet arbre.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closedGitOptions, machineIndependentGitEnvironment } from './git-closed.js';
import { containsGitlink, visibleNestedMarker } from './git-worktree.js';
import { withInput } from '@architect-os/sandbox/child-input';

export interface TreeFingerprint {
  /** `git rev-parse HEAD`. */
  commit: string;
  /**
   * L'arbre git de tout le répertoire de travail : les fichiers suivis, même ceux qu'une règle d'exclusion nomme, et
   * les fichiers non suivis que les règles du dépôt n'écartent pas. Aucune configuration globale ni système de git
   * n'est lue : l'empreinte ne dépend que du dépôt.
   */
  tree: string;
  /** `tree` est l'arbre du commit. */
  clean: boolean;
}

function hash(): RegExp {
  return /^[0-9a-f]{40}$/;
}

/**
 * Un appel git de l'hôte dans `worktree`, borné dans le temps : celui de l'empreinte, celui du commit d'une passe
 * (pass-repository.ts) et celui de la lecture du commit `HEAD` (committed-tree.ts), qui n'ont pas d'autre lanceur. Il
 * échoue (message fixe, `<what> a échoué : git <appel>`, qui ne porte rien de ce que git a imprimé) s'il sort
 * autrement que par 0 (ne pas démarrer ou dépasser sa borne n'est pas sortir par 0).
 */
export function hostGit(
  what: string,
  worktree: string,
  call: readonly string[],
  environment: Readonly<Record<string, string>>,
  // Sans durée, l'appel est attendu jusqu'à sa fin.
  timeoutMs: number | undefined,
  input?: Buffer,
): Buffer {
  // Les options et l'environnement de chaque git que l'hôte lance viennent d'un seul module (git-closed.ts) : aucune
  // variable de l'hôte hors de sa liste, aucune configuration de la machine.
  const result = withInput(input, (stdin) =>
    spawnSync('git', [...closedGitOptions(), ...call], {
      cwd: worktree,
      env: environment,
      timeout: timeoutMs,
      stdio: [stdin],
      // Les deux listes d'un arbre entier passent ici : la borne par défaut (1 Mio) arrêterait git avant sa fin.
      maxBuffer: 1 << 30,
    }),
  );
  // La raison voyage dans `cause`, brute : celui qui la montre la borne et l'échappe. Un git qui n'a pas démarré, ou que
  // sa limite a arrêté, n'a rien écrit de sûr : sa raison est l'erreur du lancement. Sinon, ce que git a écrit.
  if (result.status !== 0)
    throw new Error(`${what} a échoué : git ${call.join(' ')}`, { cause: result.error ?? result.stderr });
  return result.stdout;
}

function git(
  worktree: string,
  call: readonly string[],
  environment: Readonly<Record<string, string>>,
  timeoutMs: number,
): Buffer {
  return hostGit("l'empreinte de l'arbre", worktree, call, environment, timeoutMs);
}

function gitHash(
  worktree: string,
  call: readonly string[],
  environment: Readonly<Record<string, string>>,
  timeoutMs: number,
): string {
  const printed = git(worktree, call, environment, timeoutMs).toString().trim();
  if (!hash().test(printed)) throw new Error(`l'empreinte de l'arbre a échoué : git ${call.join(' ')}`);
  return printed;
}

/**
 * Un magasin d'objets jetable sous `folder`, avec le vrai magasin du dépôt en alternative : git lit les objets du dépôt
 * et n'y écrit ni n'y redate rien, même sur un arbre sale.
 */
function throwawayObjects(
  worktree: string,
  folder: string,
  host: Readonly<Record<string, string>>,
  timeoutMs: number,
): Record<string, string> {
  const store = resolve(
    worktree,
    git(worktree, ['rev-parse', '--git-path', 'objects'], host, timeoutMs).toString('utf8').trim(),
  );
  const objects = join(folder, 'objects');
  mkdirSync(objects);
  return { GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: store };
}

function computeFingerprint(
  worktree: string,
  timeoutMs: number,
  writeObjects: boolean,
  // Lit l'index temporaire et son magasin, une fois l'arbre écrit et avant que l'un et l'autre soient retirés.
  read?: (env: Readonly<Record<string, string>>, tree: string) => void,
): TreeFingerprint {
  const host = machineIndependentGitEnvironment();
  const commit = gitHash(worktree, ['rev-parse', 'HEAD'], host, timeoutMs);
  const folder = mkdtempSync(join(tmpdir(), 'aos-tree-'));
  try {
    const env = machineIndependentGitEnvironment({
      GIT_INDEX_FILE: join(folder, 'index'),
      ...(writeObjects ? {} : throwawayObjects(worktree, folder, host, timeoutMs)),
    });
    // L'index temporaire part de celui du commit : dans un index vide, `add -A` écarterait un fichier suivi qu'une
    // règle d'exclusion nomme, et un arbre propre ne serait pas celui de son commit.
    git(worktree, ['read-tree', 'HEAD'], env, timeoutMs);
    // The private index is seeded from HEAD. Check it and discover visible markers before Git walks the checkout.
    const recorded = git(worktree, ['ls-files', '-s', '-z'], env, timeoutMs);
    if (containsGitlink(recorded))
      throw new Error("l'empreinte de l'arbre a échoué : dépôt imbriqué dans l'arbre");
    const marker = visibleNestedMarker(worktree, recorded, timeoutMs);
    // Un fichier d'exclusion suivi qui n'est plus celui enregistré n'écarte rien, qu'une session y ait ajouté une
    // règle ou non : le refus le dit, sans quoi un dossier que le dépôt écartait (dépendances, autres worktrees)
    // paraîtrait un dépôt imbriqué sans raison.
    if (marker !== undefined)
      throw new Error(
        marker.changedIgnoreFile === undefined
          ? "l'empreinte de l'arbre a échoué : dépôt imbriqué dans l'arbre"
          : "l'empreinte de l'arbre a échoué : dépôt imbriqué dans l'arbre, sous un dossier qu'écarte un fichier d'exclusion suivi qui n'est plus celui enregistré : ses règles ne sont pas appliquées",
      );
    git(worktree, ['add', '-A'], env, timeoutMs);
    const tree = gitHash(worktree, ['write-tree'], env, timeoutMs);
    read?.(env, tree);
    const committed = gitHash(worktree, ['rev-parse', 'HEAD^{tree}'], host, timeoutMs);
    return { commit, tree, clean: tree === committed };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

/**
 * L'empreinte en lecture seule de l'arbre de `worktree` ; chaque appel git est borné à `timeoutMs`. Aucun objet n'est
 * écrit dans le magasin du dépôt.
 */
export function fingerprintTree(worktree: string, timeoutMs = 60_000): TreeFingerprint {
  return computeFingerprint(worktree, timeoutMs, false);
}

/**
 * L'empreinte de l'arbre de `worktree`, ses objets écrits dans le magasin du dépôt : pour le commit d'une passe
 * (`pass-commit.ts`), qui relit et commite cet arbre.
 */
export function writeTreeFingerprint(worktree: string, timeoutMs = 60_000): TreeFingerprint {
  return computeFingerprint(worktree, timeoutMs, true);
}

/** Un fichier qu'une passe a ajouté (`A`), modifié (`M`), retiré (`D`) ou changé de nature (`T`, un lien par exemple). */
export interface ChangedFile {
  readonly status: 'A' | 'M' | 'D' | 'T';
  readonly path: string;
}

/** Ce qu'une passe a changé : le commit d'où elle part, l'arbre qu'elle commiterait, et chaque fichier qui en diffère. */
export interface TreeChange {
  readonly start: string;
  readonly tree: string;
  readonly files: readonly ChangedFile[];
}

/**
 * Ce que l'arbre de travail de `worktree` change au commit `start`, lu par l'hôte dans l'arbre que la passe commiterait
 * (journal, §451) : un fichier que les règles du dépôt écartent n'y est pas. Git donne les fichiers dans l'ordre de
 * leurs octets, un renommage en un retrait et un ajout. Rien n'est écrit dans le magasin du dépôt.
 */
export function readChange(worktree: string, start: string, timeoutMs = 60_000): TreeChange {
  const files: ChangedFile[] = [];
  const { tree } = computeFingerprint(worktree, timeoutMs, false, (env, committed) => {
    const call = ['diff-tree', '-r', '-z', '--no-renames', '--name-status', start, committed];
    const fields = git(worktree, call, env, timeoutMs).toString('utf8').split('\0');
    for (let at = 0; at + 1 < fields.length; at += 2)
      files.push({ status: fields[at] as ChangedFile['status'], path: fields[at + 1]! });
  });
  return { start, tree, files };
}
