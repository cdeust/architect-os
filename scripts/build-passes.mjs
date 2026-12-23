// @ts-check
// The passes of one hosted Build (journal 427). A pass its reviews or its checks refuse is not the end of the job: the
// next one starts from its commit with what refused it, as `npm run step:next` writes it, until a pass is accepted or
// step:next finds that a pass moved nothing. A Build whose model, account or machine is missing waits, and a later
// attempt of its run takes the same pass up on another runner (stage-resume.mjs).
import './require-run.mjs';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { passStepName } from '@architect-os/contracts';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { waitingPass } from '../packages/sandbox/dist/src/pass-journal-file.js';
import { runStepNext, stepNextDependencies } from '../packages/sandbox/dist/src/step-next-tool.js';
import { admissionFolder, productionIssuers } from '../tools/plan/dist/src/infrastructure/admission.js';
import { importWaiting, keepWork, moveToPass, packWaiting } from './build-bundle.mjs';
import { verifyHostedCommit } from './hosted-build-result.mjs';
import { keepPaused, restorePaused } from './stage-resume.mjs';

/** @typedef {import('./hosted-build.mjs').Admission} Admission */
/** @typedef {ReturnType<typeof verifyHostedCommit>} Pass a pass whose commit agrees with its receipt */

/** The bundle of a Build that waits, beside the state of its passes. */
const WORK = 'work.bundle';

/** The runtime root and the run of this process, which `aos` admitted (require-run.mjs). */
function runtime() {
  const { ARCHITECT_OS_RUNTIME_ROOT: root, ARCHITECT_OS_RUN_DIR: run } = process.env;
  return { root: /** @type {string} */ (root), run: /** @type {string} */ (run) };
}

/** @param {string} run @param {string} step the private folder the host keeps for a pass played in the run `run` */
const retainedIn = (run, step) => join(runtime().root, 'state', 'steps', run, step);

/** @param {string} name a private folder of this run */
const scratch = (name) => mkdtempSync(join(runtime().run, 'tmp', name));

/** @param {string} step the pause a pass of this run waits in, or none */
export const waitingHere = (step) => waitingPass(retainedIn(basename(runtime().run), step));

/**
 * The admission of the pass that follows a refused one, from the files the host wrote for it. Ends with the code of
 * step:next when there is none: a pass that moved nothing ends the Build, and no number of passes does.
 * @param {Admission} admission @param {Pass} refused @param {string} temp @returns {Admission}
 */
export function relaunch(admission, refused, temp) {
  const { base, pass, step, worktree, path } = admission;
  if (refused.kept === undefined) throw Error('BUILD_RESULT_INVALID');
  const next = passStepName(base, pass + 1);
  const folder = join(mkdtempSync(join(temp, 'build-input-')), next);
  const published = join(worktree, 'steps', step);
  const retained = retainedIn(refused.kept.run, step);
  const said = new PassThrough();
  const status = runStepNext(
    stepNextDependencies({
      argv: [process.execPath, 'step:next', published, retained, folder],
      env: process.env,
      stdout: new PassThrough().resume(),
      stderr: said,
    }),
  );
  if (status !== 0) {
    const [, code] = /^architect-os step:next: ([A-Z][A-Z_]+)/.exec(String(said.read())) ?? [];
    throw Error(code ?? 'BUILD_RELAUNCH_FAILED');
  }
  const receipt = productionIssuers.next({
    previousReceipt: path,
    published,
    retained,
    folder: admissionFolder(folder, next),
    worktree,
  });
  return { base, pass: pass + 1, step: next, parent: refused.commit, worktree, folder, ...receipt };
}

/**
 * Take the worktree of an admitted Build through the passes another runner played, first to last. Each commit is judged
 * against the receipt issued here for its pass, and only a refused pass is followed by another: a commit nobody admitted
 * has no receipt to agree with.
 * @param {Admission} first @param {readonly string[]} commits @param {'passed' | 'refused'} last how the last one ended
 * @param {string} temp
 */
export function replayPasses(first, commits, last, temp) {
  let admission = first;
  /** @type {Pass[]} */
  const passes = [];
  for (const [index, commit] of commits.entries()) {
    moveToPass(first.worktree, commit);
    const delivered = last === 'passed' && index === commits.length - 1;
    const pass = verifyHostedCommit(admission, delivered ? 'passed' : 'refused');
    passes.push(pass);
    if (!delivered) admission = relaunch(admission, pass, temp);
  }
  return { admission, passes };
}

/**
 * Copy into `directory` what another runner needs of the private state of a Build: of each refused pass, the files its
 * record binds and the proof of its commit, from which the same next pass is derived; of the pass that waits, its journal.
 * @param {string} directory @param {readonly Pass[]} refused @param {{ step: string, folder: string }} [waiting]
 */
function stageState(directory, refused, waiting) {
  for (const { step, kept } of refused) {
    if (kept === undefined) throw Error('BUILD_RESULT_INVALID');
    const to = join(directory, 'steps', kept.run, step);
    mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const file of [...Object.keys(kept.files), 'pass.commit.json'])
      copyFileSync(join(retainedIn(kept.run, step), file), join(to, file));
  }
  if (waiting)
    cpSync(
      waiting.folder,
      join(directory, 'steps', basename(runtime().run), waiting.step, basename(waiting.folder)),
      { recursive: true },
    );
}

/** Put under the runtime root the state `stageState` copied. @param {string} directory */
function adoptState(directory) {
  const from = join(directory, 'steps');
  if (!existsSync(from)) return;
  const states = privateStateDirectory(runtime().root, ['steps']);
  // A run has its name from this call alone: one already there is refused, never mixed.
  for (const run of readdirSync(from)) renameSync(join(from, run), join(states, run));
}

/** Keep the state of the refused passes beside the bundle that holds them. @param {string} folder @param {readonly Pass[]} refused @param {string} step */
export function keepRefusedPasses(folder, refused, step) {
  if (refused.length === 0) return;
  const directory = scratch('passes-');
  stageState(directory, refused);
  keepPaused(
    { attempt: Number(process.env.GITHUB_RUN_ATTEMPT), session: step },
    directory,
    join(folder, 'passes'),
  );
}

/** Put back what `keepRefusedPasses` kept. @param {string} folder */
export function restoreRefusedPasses(folder) {
  const passes = join(folder, 'passes');
  if (!existsSync(passes)) return;
  const directory = scratch('passes-');
  restorePaused(passes, directory);
  adoptState(directory);
}

/**
 * Keep a Build that did not end with an accepted pass: its refused passes and, when a pass waits, what that pass finished
 * and the work its builder left.
 * @param {Admission} first @param {readonly Pass[]} refused @param {string} output a folder this call creates
 * @param {{ step: string, at: NonNullable<ReturnType<typeof waitingHere>> }} [waiting]
 */
export function keepBuild(first, refused, output, waiting) {
  const { base, parent, worktree } = first;
  const session = waiting?.step ?? base;
  const directory = scratch('kept-');
  stageState(directory, refused, waiting && { step: session, folder: waiting.at.folder });
  packWaiting(worktree, join(directory, WORK), {
    step: base,
    parent,
    commit: refused.at(-1)?.commit ?? parent,
    waiting: session,
    work: waiting?.at.pause.work,
  });
  keepPaused({ attempt: Number(process.env.GITHUB_RUN_ATTEMPT), session }, directory, output);
}

/**
 * Take a Build up from what `keepBuild` wrote on another runner. The first pass is admitted anew, each refused one
 * is judged again, and the waiting pass then finds its journal and its work.
 * @param {Admission} first @param {string} kept @param {string} waiting the name of the pass that waits @param {string} temp
 */
export function resumeBuild(first, kept, waiting, temp) {
  const { worktree, base, parent } = first;
  const directory = scratch('resume-');
  restorePaused(kept, directory);
  const work = workOf(directory, waiting);
  adoptState(directory);
  const commits = importWaiting(worktree, join(directory, WORK), { step: base, parent });
  const { admission, passes } = replayPasses(first, commits, 'refused', temp);
  if (admission.step !== waiting) throw Error('BUILD_RESULT_INVALID');
  if (work !== undefined) keepWork(worktree, waiting, work);
  return { admission, refused: passes };
}

/** @param {string} directory @param {string} step the commit of the work the waiting pass set aside, or none */
function workOf(directory, step) {
  const states = join(directory, 'steps');
  return readdirSync(states)
    .map((run) => waitingPass(join(states, run, step)))
    .find((waiting) => waiting !== undefined)?.pause.work;
}
