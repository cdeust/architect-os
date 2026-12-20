// @ts-check
import './require-run.mjs';
import { isDeepStrictEqual } from 'node:util';
import { REPORT_DOCUMENT } from '@architect-os/contracts';
import { parseStepFile } from '@architect-os/sandbox';
import {
  digestFiles,
  parseSealedStepAdmission,
  readStepAdmission,
  sameFileDigests,
} from '@architect-os/sandbox/step-admission';
import { isStepName, stepRecordSchema } from '@architect-os/sandbox/step-record';
import { committedTree } from '../packages/sandbox/dist/src/committed-tree.js';
import { gitPassRepository } from '../packages/sandbox/dist/src/pass-repository.js';
import { committedReport } from '../tools/deliver/dist/src/domain/pull-request.js';
import { GitRepository } from '../tools/deliver/dist/src/infrastructure/git-repository.js';

/** @param {string} worktree @param {string} step @param {string} commit */
function evidence(worktree, step, commit) {
  const prefix = 'steps/' + step + '/';
  const tree = committedTree(worktree, [prefix], undefined, commit);
  if (tree.entries.some((entry) => !entry.regular)) throw Error('BUILD_RESULT_INVALID');
  const bytes = tree.bytes(tree.entries);
  const files = new Map(tree.entries.map(({ path }, i) => [path.slice(prefix.length), bytes[i]]));
  const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const record = stepRecordSchema().parse(JSON.parse(decode.decode(files.get('record.json'))));
  const policy = parseStepFile(JSON.parse(decode.decode(files.get('step.json'))));
  const report = committedReport(files.get(REPORT_DOCUMENT), record.report_sha256);
  files.delete('record.json');
  files.delete(REPORT_DOCUMENT);
  const inputs = digestFiles(
    Object.fromEntries([...files].map(([name, data]) => [name, decode.decode(data)])),
  );
  return { record, policy, report, inputs };
}

/**
 * Step can commit a refusal. Select the child for transport only after comparing its immutable
 * evidence with the private receipt issued to this invocation. Deliver still owns publication.
 * @param {Awaited<ReturnType<typeof import('./hosted-build.mjs').admitHostedBuild>>} admitted
 * @param {string} executionSha
 * @param {number} status
 */
export function verifyHostedBuildResult(admitted, executionSha, status) {
  if (status !== 0) throw Error('BUILD_RESULT_INVALID');
  return verifyHostedCommit(admitted, executionSha);
}

/**
 * A receiving runner has its own freshly issued admission for the approved parent. It verifies
 * the imported commit against that receipt without rerunning Step or inferring its exit code.
 * @param {Awaited<ReturnType<typeof import('./hosted-build.mjs').admitHostedBuild>>} admitted
 * @param {string} executionSha
 */
export function verifyHostedCommit(admitted, executionSha) {
  try {
    const { step, worktree, path, approved_sha256 } = admitted;
    if (!isStepName(step)) throw Error('BUILD_RESULT_INVALID');
    const receipt = parseSealedStepAdmission(readStepAdmission(path, worktree));
    if (
      !receipt ||
      receipt.approved_sha256 !== approved_sha256 ||
      receipt.payload.step !== step ||
      receipt.payload.worktree.root !== worktree ||
      receipt.payload.worktree.commit !== executionSha ||
      !receipt.payload.worktree.clean
    )
      throw Error('BUILD_RESULT_INVALID');
    const { branch, commit } = gitPassRepository(() => worktree).head();
    const git = new GitRepository(worktree, undefined, 'git', {
      names: ['PATH'],
      env: { PATH: process.env.PATH },
    });
    const parents = git.parents(commit);
    if (branch !== 'step/' + step || parents.length !== 1 || parents[0] !== executionSha || !git.isClean())
      throw Error('BUILD_RESULT_INVALID');
    const { record, policy, report, inputs } = evidence(worktree, step, commit);
    // Step preserves the declared order. Its record schema checks the outcomes of the entries
    // present, while the sealed step.json tells us which checks, reviews and criteria must exist.
    if (
      record.step !== step ||
      record.outcome !== 'passed' ||
      record.admission_sha256 !== approved_sha256 ||
      !record.tree.clean ||
      record.tree.commit !== executionSha ||
      record.tree.tree !== receipt.payload.worktree.tree ||
      !sameFileDigests(record.inputs, receipt.payload.inputs_sha256) ||
      !sameFileDigests(inputs, receipt.payload.inputs_sha256) ||
      !isDeepStrictEqual(
        record.checks.map(({ name }) => name),
        policy.checks.map(({ name }) => name),
      ) ||
      !isDeepStrictEqual(
        record.reviews.map(({ name, criteria }) => [name, criteria?.map(({ id }) => id)]),
        policy.reviews.map(({ name }) => [name, policy.acceptance]),
      ) ||
      'reason' in report
    )
      throw Error('BUILD_RESULT_INVALID');
    return { step, parent: executionSha, commit };
  } catch {
    // A Git or decoding error can include raw output. No receipt or Step text goes to the runner log.
    throw Error('BUILD_RESULT_INVALID');
  }
}
