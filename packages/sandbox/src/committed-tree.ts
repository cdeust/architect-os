// Ce qu'un commit d'un dépôt, `HEAD` par défaut, enregistre sous des chemins donnés, lu dans son magasin d'objets et jamais sur le
// disque ni dans l'index (journal §148) : une seule liste de l'arbre du commit (`ls-tree`), un seul processus git, donc
// un seul instantané ; puis les blobs par leur empreinte, tous par un seul `cat-file --batch`. Chaque appel passe par
// `hostGit` (tree-fingerprint.ts), avec les options et l'environnement fermés (git-closed.ts). Ce fichier ne lance
// aucun processus lui-même. Lecteurs : l'admission (`committedSpecimenSources`), le registre des coûts (`step:cost`),
// la porte de la base d'erreurs (features/steps/error-base-gate.ts) et, pour le commit de la destination d'une cible, la
// politique de revue et les skills de la cible d'une étape (git-destination-tree.ts).
import { completeReviewTree, REVIEW_ROOT } from '@architect-os/contracts';
import { machineIndependentGitEnvironment } from './git-closed.js';
import { hostGit, NO_TIME_LIMIT } from './tree-fingerprint.js';

/** Une entrée de l'arbre du commit, telle que `ls-tree -r` l'écrit. */
export interface CommittedEntry {
  /** Relatif à `root`, tel que git l'écrit. */
  readonly path: string;
  readonly mode: string;
  /** Mode 100644 ou 100755 ; un lien (120000), un dépôt imbriqué (160000) n'en sont pas. */
  readonly regular: boolean;
  /** Les octets du blob d'un fichier ordinaire ; sans sens sinon. */
  readonly size: number;
  /** L'empreinte de l'objet. */
  readonly object: string;
}

export interface CommittedTree {
  /** Dans l'ordre de git. */
  readonly entries: readonly CommittedEntry[];
  /** Les blobs de ces entrées, dans l'ordre donné, par un seul processus git ; lève si l'une n'est pas un blob. */
  bytes(entries: readonly CommittedEntry[]): Buffer[];
}

const WHAT = 'la lecture du commit';

/**
 * L'arbre du commit `commit` de `root`, `HEAD` par défaut, sous `paths` (des constantes de l'appelant, ou des chemins
 * qu'il dérive d'un nom de forme fermée sans magie de chemin de git, `skillNameSchema` de target-skills.ts ; jamais un
 * chemin qu'une donnée écrit) ; un chemin absent du commit ne donne aucune entrée. `commit` est `HEAD` ou une empreinte que l'appelant a
 * résolue, jamais un nom qu'une donnée donne. Lève si git échoue : pas de dépôt, pas de commit, borne de `timeoutMs`
 * dépassée.
 */
export function committedTree(
  root: string,
  paths: readonly string[],
  timeoutMs = NO_TIME_LIMIT,
  commit = 'HEAD',
): CommittedTree {
  const environment = machineIndependentGitEnvironment();
  // Une entrée par chemin : son mode, sa taille sans remplissage, son objet, une tabulation, son chemin (relatif au
  // dossier courant, ce que fait `ls-tree` sans `--full-name`). `-z` : aucun chemin n'est cité.
  const format = '--format=%(objectmode) %(objectsize) %(objectname)%x09%(path)';
  const listing = hostGit(
    WHAT,
    root,
    ['ls-tree', '-r', '-z', format, commit, '--', ...paths],
    environment,
    timeoutMs,
  ).toString();
  const entries = listing
    .split('\0')
    .filter((line) => line !== '')
    .map((line): CommittedEntry => {
      const tab = line.indexOf('\t');
      const [mode, size, object] = line.slice(0, tab).split(' ');
      return {
        path: line.slice(tab + 1),
        mode: mode!,
        regular: mode === '100644' || mode === '100755',
        size: Number(size),
        object: object!,
      };
    });
  return {
    entries,
    bytes(chosen) {
      // `git help cat-file`, BATCH OUTPUT : pour chaque nom lu sur l'entrée, une ligne `<oid> SP <type> SP <size> LF`,
      // puis `<size>` octets et un LF ; un nom introuvable donne `<object> SP missing LF`, sans contenu. Le contenu se
      // découpe par la taille de son en-tête, jamais par lignes : un blob peut porter des LF et des lignes d'en-tête.
      const input = Buffer.from(chosen.map(({ object }) => `${object}\n`).join(''));
      const answer = hostGit(WHAT, root, ['cat-file', '--batch'], environment, timeoutMs, input);
      let at = 0;
      return chosen.map(() => {
        const end = answer.indexOf(0x0a, at);
        const [, type, size] = answer.subarray(at, end).toString().split(' ');
        if (type !== 'blob') throw new Error(`${WHAT} a échoué : un objet demandé n'est pas un blob`);
        const start = end + 1;
        at = start + Number(size) + 1;
        return answer.subarray(start, at - 1);
      });
    },
  };
}

/** Un dossier de `steps/` du commit : son nom et le texte de ses deux fichiers, `undefined` pour un fichier absent. */
export interface CommittedStep {
  readonly name: string;
  readonly step: string | undefined;
  readonly record: string | undefined;
}

/**
 * Les dossiers de `steps/` d'un arbre lu à la racine du dépôt, dans l'ordre de git : chaque second composant d'un
 * chemin sous `steps/` est un nom, sauf la racine réservée si son contenu est conforme (§367). Seuls
 * des fichiers ordinaires exactement à `steps/<nom>/step.json` et `steps/<nom>/record.json` sont lus, en un seul lot,
 * en UTF-8 strict : lève sur un texte qui n'en est pas.
 */
export function committedSteps(tree: CommittedTree): CommittedStep[] {
  const folders = new Set(
    tree.entries.filter(({ path }) => path.startsWith('steps/')).map(({ path }) => path.split('/')[1]!),
  );
  const reviews = tree.entries.filter(({ path }) => path.startsWith(REVIEW_ROOT + '/'));
  if (completeReviewTree(reviews)) folders.delete(REVIEW_ROOT.split('/')[1]!);
  const names = [...folders];
  const wanted = new Set(names.flatMap((name) => [`steps/${name}/step.json`, `steps/${name}/record.json`]));
  const read = tree.entries.filter(({ path, regular }) => regular && wanted.has(path));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const blobs = tree.bytes(read);
  // Une entrée par chemin dans l'arbre d'un commit : la clé est le chemin.
  const texts = new Map(read.map(({ path }, index) => [path, decoder.decode(blobs[index])]));
  return names.map((name) => ({
    name,
    step: texts.get(`steps/${name}/step.json`),
    record: texts.get(`steps/${name}/record.json`),
  }));
}
