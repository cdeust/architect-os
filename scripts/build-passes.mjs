// @ts-check
// The passes of one hosted Build (journal 446). A pass its reviews or its checks refuse is not the end of the job: the
// next one starts from its commit with what refused it, as `npm run step:next` writes it, until a pass is accepted or
// step:next writes no other.
import './require-run.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { passStepName } from '@architect-os/contracts';
import { sha256 } from '@architect-os/sandbox/step-record';
import { privateStateDirectory } from '@architect-os/sandbox/state-journal';
import { committedTree } from '../packages/sandbox/dist/src/committed-tree.js';
import { readBoundedFile } from '../packages/sandbox/dist/src/private-text.js';
import {
  readRetainedText,
  runStepNext,
  stepNextDependencies,
} from '../packages/sandbox/dist/src/step-next-tool.js';
import { diskName } from '../packages/sandbox/dist/src/step-outputs.js';
import { admissionFolder, productionIssuers } from '../tools/plan/dist/src/infrastructure/admission.js';
import { moveToPass } from './build-bundle.mjs';
import { verifyHostedCommit } from './hosted-build-result.mjs';

/** @typedef {import('./hosted-build.mjs').Admission} Admission */
/** @typedef {ReturnType<typeof verifyHostedCommit>} Pass a pass whose commit agrees with its receipt */
/** @typedef {{ name: string, text: string }} Kept a file the host kept of a pass */

/** The proof of the commit of a pass, the one file of its private state its record cannot bind. */
const COMMIT = 'pass.commit.json';

/** The runtime root of this process, which `aos` admitted (require-run.mjs). */
const runtimeRoot = () => /** @type {string} */ (process.env.ARCHITECT_OS_RUNTIME_ROOT);

/** @param {string} run @param {string} step the private folder the host keeps for a pass played in the run `run` */
const retainedIn = (run, step) => join(runtimeRoot(), 'state', 'steps', run, step);

/** @param {Pass} pass what its committed record binds of the private state of the pass */
function boundBy({ kept }) {
  if (kept === undefined) throw Error('BUILD_RESULT_INVALID');
  return kept;
}

/**
 * What the next pass is derived from, and what a person reads of a refusal: the files the record binds and the proof of
 * the commit, as this machine keeps them.
 * @param {Pass} pass @returns {Kept[]}
 */
export function keptOf(pass) {
  const { run, files } = boundBy(pass);
  return [...Object.keys(files), COMMIT].map((name) => {
    const text = readRetainedText(retainedIn(run, pass.step), name);
    if (text === undefined) throw Error('BUILD_PASS_EVIDENCE_CHANGED');
    return { name, text };
  });
}

/**
 * Those files, once each has the digest the committed record gives it.
 * @param {Pass} pass @param {Kept[]} kept
 */
export function unchanged(pass, kept) {
  const { files } = boundBy(pass);
  if (kept.some(({ name, text }) => name !== COMMIT && files[name] !== sha256(text)))
    throw Error('BUILD_PASS_EVIDENCE_CHANGED');
  return kept;
}

/** @param {string} directory @param {Pass} pass the folder of a pass in what leaves the machine */
export const passFolder = (directory, pass) => join(directory, 'steps', boundBy(pass).run, pass.step);

/** Under the names a disk can give them. @param {string} folder a folder this call creates @param {readonly Kept[]} files */
export function writePrivate(folder, files) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const { name, text } of files)
    writeFileSync(join(folder, diskName(name)), text, { flag: 'wx', mode: 0o600 });
}

/**
 * Keep beside the bundle, for the runner that publishes, what each refused pass left in the private state.
 * @param {string} folder @param {readonly Pass[]} refused
 */
export function keepRefusedPasses(folder, refused) {
  for (const pass of refused)
    writePrivate(passFolder(join(folder, 'passes'), pass), unchanged(pass, keptOf(pass)));
}

/**
 * Put back in the private state of this machine what `keepRefusedPasses` kept of a pass on another one. An artifact keeps
 * neither the modes nor the owners: only a regular file, at the digest the verified commit gives it, is taken.
 * @param {string} folder @param {Pass} pass
 */
export function restoreRefusedPass(folder, pass) {
  const { run, files } = boundBy(pass);
  const from = passFolder(join(folder, 'passes'), pass);
  try {
    // The bound of the reader of the private state (private-text.ts).
    const kept = [...Object.keys(files), COMMIT].map((name) => ({
      name,
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        readBoundedFile(
          join(from, diskName(name)),
          1024 * 1024,
          'BUILD_ARTIFACT_INVALID',
          ({ nlink }) => nlink === 1,
        ),
      ),
    }));
    writePrivate(privateStateDirectory(runtimeRoot(), ['steps', run, pass.step]), unchanged(pass, kept));
  } catch {
    throw Error('BUILD_ARTIFACT_INVALID');
  }
}

/**
 * The number that names the pass after a refused one: the next one whose name no folder of `steps/` has in the commit of
 * that pass: another Step can already have the name of a pass (`passStepName`). Read in the commit, never on the disk:
 * the runner that publishes derives the same name.
 * @param {Admission} admission @param {Pass} refused
 */
function nextNumber({ base, pass, worktree }, { commit }) {
  for (let number = pass + 1; ; number += 1) {
    const folder = 'steps/' + passStepName(base, number) + '/';
    if (committedTree(worktree, [folder], undefined, commit).entries.length === 0) return number;
  }
}

/**
 * The admission of the pass that follows a refused one, from the files the host wrote for it. Ends with the code of
 * step:next when there is none: how many passes follow a refusal is its rule alone.
 * @param {Admission} admission @param {Pass} refused @param {string} temp @returns {Admission}
 */
export function relaunch(admission, refused, temp) {
  const { base, step, worktree, path } = admission;
  const number = nextNumber(admission, refused);
  const next = passStepName(base, number);
  const folder = join(mkdtempSync(join(temp, 'build-input-')), next);
  const published = join(worktree, 'steps', step);
  const retained = retainedIn(boundBy(refused).run, step);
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
  const direct = admission.provider === 'openai';
  const issueNext = direct ? admission.next : productionIssuers.next;
  if (!issueNext) throw Error('ADMIT_SPECIMENS_NOT_HELD');
  const receipt = issueNext({
    previousReceipt: path,
    published,
    retained,
    folder: admissionFolder(folder, next),
    worktree,
  });
  return {
    base,
    pass: number,
    step: next,
    parent: refused.commit,
    worktree,
    folder,
    ...(direct && {
      provider: /** @type {const} */ ('openai'),
      approvedPaths: admission.approvedPaths,
      next: issueNext,
    }),
    ...receipt,
  };
}

/**
 * Take the worktree of an admitted Build through the passes another runner played, first to last. Each commit is compared
 * with the receipt issued here for its pass: the last one for an accepted pass, each one before it for a refused pass,
 * which alone is followed by another. The receipt binds the inputs and the parent, so a commit added, moved or joined is
 * refused. The work and the verdicts of a pass are those its commit holds: the runner that built it is believed on them.
 * @param {Admission} first @param {readonly string[]} commits @param {string} folder what `keepRefusedPasses` wrote to
 * @param {string} temp
 */
export function replayPasses(first, commits, folder, temp) {
  let admission = first;
  /** @type {Pass[]} */
  const passes = [];
  for (const [index, commit] of commits.entries()) {
    moveToPass(first.worktree, commit);
    const last = index === commits.length - 1;
    const pass = verifyHostedCommit(admission, last ? 'passed' : 'refused');
    passes.push(pass);
    if (last) continue;
    restoreRefusedPass(folder, pass);
    admission = relaunch(admission, pass, temp);
  }
  return { admission, passes };
}
