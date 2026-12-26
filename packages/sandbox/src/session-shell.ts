import { lstatSync, mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import {
  DANGEROUS_FILES,
  getDangerousDirectories,
} from '@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js';
import type { SrtSettings } from './profile.js';
import type { Worktree } from './worktree.js';

// Ce que l'adaptateur srt donne au shell d'une session, et que le gabarit ne peut pas dire : cela dépend de la façon dont
// srt isole sur la plateforme (platform-v3-srt.md, « Sous-processus de l'agent » ; journal §450).

type Variables = Readonly<Record<string, string>>;

/** Des variables, et le texte des fichiers qu'elles nomment, par chemin. */
interface Given {
  readonly env?: Variables;
  readonly files?: Variables;
}

const NOTHING: Given = {};
const SCRUB = 'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB';

/**
 * Qui retire le jeton de l'environnement des commandes, pour un profil qui le demande (`SCRUB`). Sous Linux, Claude Code
 * répond à cette variable par un bubblewrap à lui autour de chaque commande : il ne démarre pas dans celui de srt, et
 * chaque commande est refusée. La valeur devient 0, et le fichier de `CLAUDE_ENV_FILE`, que Claude Code exécute avant
 * chaque commande dans le même shell, retire le jeton. Ailleurs, Claude Code le retire sans bubblewrap : la valeur reste.
 */
function withoutToken(env: Variables, on: NodeJS.Platform, folder: string): Given {
  if (on !== 'linux' || env[SCRUB] === undefined) return NOTHING;
  const file = join(folder, 'commands.sh');
  return { env: { [SCRUB]: '0', CLAUDE_ENV_FILE: file }, files: { [file]: 'unset ANTHROPIC_API_KEY\n' } };
}

/** Ce qui est à `path`, sans suivre un lien ; `undefined` s'il n'y a rien, ou rien que l'hôte puisse voir. */
function at(path: string): Stats | undefined {
  let found: Stats | undefined;
  try {
    found = lstatSync(path);
  } catch {
    // `ENOENT`, ou `ENOTDIR` quand un composant du chemin est un fichier.
  }
  return found;
}

/** Le premier composant absent de `path`, absent lui-même. */
function firstAbsent(path: string): string {
  const parent = dirname(path);
  return at(parent) === undefined ? firstAbsent(parent) : path;
}

/**
 * Les points de montage que srt posera sous Linux dans un dossier que la session écrit. Pour qu'elle ne puisse pas créer
 * un chemin interdit absent, bubblewrap monte quelque chose à son premier composant absent, et crée pour cela un fichier
 * ou un dossier vide sur le disque de l'hôte. Les chemins interdits sont ceux du profil, et ceux que srt ajoute dans
 * `cwd`, lus dans le srt épinglé.
 */
function mountPoints(settings: SrtSettings, on: NodeJS.Platform, cwd: string): string[] {
  if (on !== 'linux') return [];
  const { allowWrite, denyWrite } = settings.filesystem;
  const absent = [
    ...denyWrite,
    ...[...DANGEROUS_FILES, ...getDangerousDirectories()].map((n) => join(cwd, n)),
  ]
    .filter((path) => allowWrite.some((root) => path.startsWith(`${root}/`)))
    .filter((path) => at(path) === undefined);
  return absent.map(firstAbsent);
}

/** Un chemin pris à la lettre dans un motif de git. */
const literal = (path: string): string => path.replace(/[\\*?[]/g, '\\$&');

/**
 * Le git de la session ne montre pas ces points de montage comme des fichiers ajoutés. Une exclusion les nomme un par un,
 * pour ce worktree seulement : dans un autre dépôt, git montre tout. Elle ne cache rien que la session ajoute : aucun de
 * ces chemins n'existait avant elle, et elle ne peut en créer aucun. L'environnement la porte : rien n'est écrit dans le
 * dépôt, et le git de l'hôte ne la lit pas.
 */
function withoutMountPoints(points: readonly string[], wt: Worktree, folder: string): Given {
  if (points.length === 0) return NOTHING;
  const excluded = join(folder, 'mount-points');
  const config = join(folder, 'mount-points.gitconfig');
  const gitDirectory = literal(join(wt.repo, '.git', 'worktrees', wt.worktreeName));
  return {
    env: {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `includeIf.gitdir:${gitDirectory}.path`,
      GIT_CONFIG_VALUE_0: config,
    },
    files: {
      [excluded]: points.map((point) => `/${literal(relative(wt.worktree, point))}\n`).join(''),
      [config]: `[core]\n\texcludesFile = ${JSON.stringify(excluded)}\n`,
    },
  };
}

/** Le shell d'une session : l'environnement de son bac à sable, et les points de montage à retirer après lui. */
export interface SessionShell {
  readonly env: Record<string, string>;
  readonly points: readonly string[];
}

/**
 * Prépare le shell d'une session. `folder` reçoit les fichiers de l'hôte ; `settings` l'ouvre en lecture, et aucun profil
 * ne l'ouvre en écriture. `worktree` est absent pour un processus de la plateforme : son dossier de travail n'est pas un
 * dépôt.
 */
export function sessionShell(
  settings: SrtSettings,
  own: Variables,
  {
    on,
    cwd,
    worktree,
    folder,
  }: { on: NodeJS.Platform; cwd: string; worktree: Worktree | undefined; folder: string },
): SessionShell {
  const points = mountPoints(settings, on, cwd);
  const token = withoutToken(own, on, folder);
  const git = worktree === undefined ? NOTHING : withoutMountPoints(points, worktree, folder);
  mkdirSync(folder);
  for (const [file, text] of Object.entries({ ...token.files, ...git.files })) writeFileSync(file, text);
  settings.filesystem.allowRead = [...(settings.filesystem.allowRead ?? []), folder];
  return { env: { ...own, ...token.env, ...git.env }, points };
}

/**
 * Retire les points de montage que srt a laissés. srt retire les siens quand il finit ; tué, il les laisse, et l'hôte les
 * prendrait pour le travail de la session. Seul un fichier vide ou un dossier vide est retiré.
 */
export function removeMountPoints(points: readonly string[]): void {
  for (const point of points) {
    const found = at(point);
    if (found?.isFile() && found.size === 0) rmSync(point);
    if (found?.isDirectory() && readdirSync(point).length === 0) rmdirSync(point);
  }
}
