// The one place that says which repository a hosted job works on (docs/design/journal/510.md): the launcher, whose code
// runs, or another one, the target, whose files are read and never run outside the sandbox. A job of the launcher's own
// repository has one checkout for both, and the description its commit records. In a target, `scripts/place-target.mjs`
// has put its checkout and the description of its default branch in the temporary folder of the job, outside the
// launcher: a session, whose worktree is under the checkout of the target, then finds no file of the launcher above it.

/** The repository of the launcher: the only one whose description may declare a gate. */
export const LAUNCHER_REPOSITORY = 'cdeust/architect-os';

/** The description of that repository's target, in the checkout of the launcher. */
export const LAUNCHER_TARGET = 'tools/deliver/targets/architect-os.json';

/** Where a target commits its own description, on its default branch. */
export const DECLARED_TARGET = '.aos/target.json';

/** The workflow that decides and starts each stage, by its path in the repository it runs in. */
export const STAGE_WORKFLOW = '.github/workflows/loop-stage.yml';

/** A job that names no repository is a command of a workstation: it works on the launcher. */
export interface HostedTarget {
  readonly foreign: boolean;
  /** The checkout of the target; absent when it is the launcher, whose own place every caller knows. */
  readonly root?: string;
  /** Its description: relative to the launcher when the launcher commits it. */
  readonly file: string;
}

export function hostedTarget(env: Readonly<Record<string, string | undefined>>): HostedTarget {
  const { GITHUB_REPOSITORY: repository = LAUNCHER_REPOSITORY, RUNNER_TEMP: temp } = env;
  if (repository === LAUNCHER_REPOSITORY) return { foreign: false, file: LAUNCHER_TARGET };
  // Without a temporary folder the paths name nothing: every reader refuses a file it cannot read.
  return { foreign: true, root: `${temp}/target`, file: `${temp}/target.json` };
}
