// What admission and Step require of the gates (journal §333): the work branch carries, in order, the commits of the
// intent, of the specification and of the Plan, each with the receipt the host's issuer recorded when the operator
// accepted it, each file unchanged since, and the `spec.md` and `plan.md` the
// receipts bind (the manifest binds `spec.md`, the approval binds `plan.md`) are the ones committed at their gates.
// Step publishes into the folder of the gates without writing those documents again: its folder of `steps/` goes
// through the gates of the work branch of its worktree (`stagedStepsFolder`).
import { PLAN_DOCUMENT, SPEC_DOCUMENT } from '@architect-os/contracts';
import { bytesDigest, onlyStageFiles, stageChain, StageRefusal, type StageBranch } from './stage-commit.js';
import { hostStageReceipts } from './stage-receipts.js';
import { gitStageRepository } from './stage-repository.js';
import { NotAFolder, stepsFolder, type StepsFolder } from './steps-folder.js';

/** The documents of the bundle and the gate that committed each. */
const BOUND = [
  ['spec', SPEC_DOCUMENT],
  ['plan', PLAN_DOCUMENT],
] as const;

/**
 * Refuses with `StageRefusal` unless the history of `commit` has the three gates of `series` in order, each file
 * unchanged, and `inputs` holds the `spec.md` and the `plan.md` committed at their gates, byte for byte.
 */
export function requireStageDocuments(
  branch: StageBranch,
  commit: string,
  series: string,
  inputs: Readonly<Record<string, string>>,
): void {
  const chain = stageChain(branch, commit, series);
  for (const [stage, file] of BOUND) {
    const text = inputs[file];
    if (text === undefined || bytesDigest(Buffer.from(text)) !== chain[stage].sha256)
      throw new StageRefusal('STAGE_DOCUMENT_MISMATCH', stage);
  }
}

/** The pass Step is about to run: its name, the work branch `admitPass` gave, its start commit and its inputs. */
export interface StagedPass {
  readonly name: string;
  readonly branch: string;
  readonly commit: string;
  readonly inputs: Readonly<Record<string, string>>;
}

/** The series of a work branch: `step/<series>`. */
export const seriesOf = (branch: string): string => branch.slice('step/'.length);

/** The gates of a pass on the work branch of its worktree: `requireStageDocuments` for the series of its branch. */
export function repositoryGates(branch: () => StageBranch): (pass: StagedPass) => void {
  return (pass) => requireStageDocuments(branch(), pass.commit, seriesOf(pass.branch), pass.inputs);
}

/** The refusal of the caller, built from its message. */
export type Refusal = new (message: string) => Error;

/**
 * Before any session: the gates of the work branch hold (`STEP_STAGE_…` otherwise), and the folder of the pass is free,
 * refused by a `refusal` of the caller. The first pass of the branch publishes into the folder of the gates, which must
 * hold their three files and nothing else; a later pass of the series publishes a folder of its own. Gives the
 * documents left out of the publication: those already committed in the folder of the pass.
 */
export function stagedPublication(
  steps: StepsFolder,
  gates: (pass: StagedPass) => void,
  pass: StagedPass,
  refusal: Refusal,
): ReadonlySet<string> {
  const series = seriesOf(pass.branch);
  try {
    gates(pass);
  } catch (error) {
    if (error instanceof StageRefusal) throw new refusal(`STEP_${error.message}`);
    throw error;
  }
  if (!folderFree(steps, pass.name, pass.name === series))
    throw new refusal(`l'étape ${pass.name} a déjà un dossier dans steps/`);
  return new Set(pass.name === series ? BOUND.map(([, file]) => file) : []);
}

/**
 * Is `steps/<name>` free for the pass: the folder of the gates with their three files and nothing else (`ofGates`), or
 * nothing at all? A file or a link there takes the name as a folder does; any other failure to read it passes as it is.
 */
function folderFree(steps: StepsFolder, name: string, ofGates: boolean): boolean {
  let held: readonly string[] | undefined;
  try {
    held = steps.held(name);
  } catch (error) {
    if (error instanceof NotAFolder) return false;
    throw error;
  }
  return ofGates ? held !== undefined && onlyStageFiles(held) : held === undefined;
}

/** The files of `files` a publication writes: none of those `kept` already committed in the folder. */
export function written(files: Readonly<Record<string, string>>, kept: ReadonlySet<string>) {
  return Object.fromEntries(Object.entries(files).filter(([file]) => !kept.has(file)));
}

/** A folder of `steps/` whose publication goes through the gates of the work branch. */
export interface StagedSteps extends StepsFolder {
  /** `stagedPublication` of `pass` through these gates. */
  staged(pass: StagedPass, refusal: Refusal): ReadonlySet<string>;
}

/** `steps` with the `gates` of its work branch. */
export function stagedSteps(steps: StepsFolder, gates: (pass: StagedPass) => void): StagedSteps {
  return {
    prepare: () => steps.prepare(),
    held: (name) => steps.held(name),
    publish: (name, files) => steps.publish(name, files),
    staged: (pass, refusal) => stagedPublication(steps, gates, pass, refusal),
  };
}

/**
 * The folder of `steps/` of the worktree at `root`, through the gates of its work branch: its history in Git, and the
 * receipts the host's issuer recorded in its authority, read when a pass is staged.
 */
export function stagedStepsFolder(root: () => string): StagedSteps {
  return stagedSteps(
    stepsFolder(root),
    repositoryGates(() => ({ repository: gitStageRepository(root), receipts: hostStageReceipts(root()) })),
  );
}
