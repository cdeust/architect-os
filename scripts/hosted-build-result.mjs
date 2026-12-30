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
import { readChange } from '../packages/sandbox/dist/src/tree-fingerprint.js';
import { committedReport } from '../tools/deliver/dist/src/domain/pull-request.js';
import { GitRepository } from '../tools/deliver/dist/src/infrastructure/git-repository.js';
import { directClient } from './openai-agent.mjs';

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

/** @param {Pick<ReturnType<typeof evidence>, 'record' | 'policy'>} found */
function allChecks({ record, policy }) {
  return isDeepStrictEqual(
    record.checks.map(({ name }) => name),
    policy.checks.map(({ name }) => name),
  );
}

/**
 * What a sealed policy asks of a pass that passed: every check, every review and each of its criteria, in the declared
 * order. Any other pass stops at what ended it, so it owes none of them.
 * @param {ReturnType<typeof evidence>} found
 */
function judgedWhole({ record, policy }) {
  return (
    allChecks({ record, policy }) &&
    isDeepStrictEqual(
      record.reviews.map(({ name, criteria }) => [name, criteria?.map(({ id }) => id)]),
      policy.reviews.map(({ name }) => [name, policy.acceptance]),
    )
  );
}

/**
 * Validate every session against the approved roles again on the receiving runner. A refused
 * pass can have stopped before review. No session from another account route is admissible.
 * @param {ReturnType<typeof evidence>} found
 * @param {import('./hosted-build.mjs').Admission} admitted
 * @param {NonNullable<ReturnType<typeof parseSealedStepAdmission>>['payload']['specimens']} proofs
 */
function matchingSessions({ record, policy }, admitted, proofs) {
  const { sessions, reviews } = record;
  const roles = [policy.build, ...policy.reviews];
  if (admitted.provider !== 'openai')
    return (
      roles.every((role) => role.provider !== 'openai') &&
      proofs.every((proof) => proof.native_backend === undefined) &&
      sessions.every((session) => session.provider !== 'openai')
    );
  if (
    policy.scouts.length ||
    policy.freshInputs?.enabled ||
    !policy.reviews.length ||
    proofs.length !== roles.length ||
    proofs.some((proof) => proof.native_backend !== 'responses') ||
    roles.some((role) => role.provider !== 'openai') ||
    sessions.length !== reviews.length + 1
  )
    return false;
  const client = directClient();
  if (proofs.some((proof) => proof.native_client_sha256 !== client.sha256)) return false;
  return sessions.every((session, index) => {
    const config = roles[index];
    const name = index === 0 ? undefined : policy.reviews[index - 1]?.name;
    // A completed response can fail content validation. Step can only record it on a
    // refused pass, before any check for Build, or alongside the invalid Review verdict.
    const invalid =
      record.outcome === 'refused' &&
      session.exitCode === 1 &&
      (index === 0
        ? !record.checks.length && !record.checked_tree && !record.claims && !reviews.length
        : reviews[index - 1]?.verdict === 'invalid' &&
          reviews.length === policy.reviews.length &&
          allChecks({ record, policy }) &&
          record.checks.every((check) => check.passed) &&
          Boolean(record.checked_tree) === Boolean(policy.acceptanceChecks));
    return (
      config &&
      session.provider === 'openai' &&
      session.backend === 'responses' &&
      session.role === (index === 0 ? 'build' : 'review') &&
      session.name === name &&
      (index === 0 || reviews[index - 1]?.name === name) &&
      session.model === config.model &&
      session.effort === config.effort &&
      (session.exitCode === 0 || invalid) &&
      !session.stopped &&
      isDeepStrictEqual(session.client, client)
    );
  });
}

/**
 * Independently check the received Git change against the same approved Plan on both runners.
 * The host adds this pass's sealed Step folder. The agent can only add or edit regular source files.
 * @param {import('./hosted-build.mjs').Admission} admitted
 * @param {string} commit
 * @param {ReturnType<typeof evidence>['record']} record
 */
function approvedEdits({ worktree, parent, step, approvedPaths }, commit, record) {
  const allowed = new Set(approvedPaths);
  const change = readChange(worktree, parent);
  const edits = change.files.filter(
    ({ path, status }) => !(status === 'A' && path.startsWith('steps/' + step + '/')),
  );
  // matchingSessions verifies this is a refused Build with no checks or reviews. Such
  // a proposal must have left exactly the sealed Step folder, even on a later pass.
  const invalid = record.sessions[0]?.exitCode === 1;
  if (
    !allowed.size ||
    (invalid ? edits.length !== 0 : edits.length === 0) ||
    edits.some(({ path, status }) => !allowed.has(path) || !['A', 'M'].includes(status))
  )
    return false;
  const entries = committedTree(worktree, [], undefined, commit).entries;
  const regular = new Set(entries.filter((entry) => entry.mode === '100644').map((entry) => entry.path));
  return change.files.every(({ path }) => regular.has(path));
}

/**
 * The commit a pass left at the head of its worktree, once its evidence agrees with the private receipt issued here for
 * it: the runner that built it reads its own admission, a receiving runner the one it issued anew for the same parent,
 * without playing Step again or inferring its exit code. Step commits a pass that was not accepted too: the caller says
 * which outcome it expects, and Deliver still owns publication.
 * @param {import('./hosted-build.mjs').Admission} admitted
 * @param {import('../packages/sandbox/dist/src/pass-end.js').PassOutcome} outcome
 */
export function verifyHostedCommit(admitted, outcome) {
  try {
    const { step, base, parent, worktree, path, approved_sha256 } = admitted;
    if (!isStepName(step) || !isStepName(base)) throw Error('BUILD_RESULT_INVALID');
    const receipt = parseSealedStepAdmission(readStepAdmission(path, worktree));
    if (
      !receipt ||
      receipt.approved_sha256 !== approved_sha256 ||
      receipt.payload.step !== step ||
      receipt.payload.worktree.root !== worktree ||
      receipt.payload.worktree.commit !== parent ||
      !receipt.payload.worktree.clean
    )
      throw Error('BUILD_RESULT_INVALID');
    const { branch, commit } = gitPassRepository(() => worktree).head();
    const git = new GitRepository(worktree, undefined, 'git', {
      names: ['PATH'],
      env: { PATH: process.env.PATH },
    });
    const parents = git.parents(commit);
    if (branch !== 'step/' + base || parents.length !== 1 || parents[0] !== parent || !git.isClean())
      throw Error('BUILD_RESULT_INVALID');
    const found = evidence(worktree, step, commit);
    const { record, report, inputs } = found;
    // The record schema checks the outcomes of the entries present against the outcome of the pass.
    if (
      record.step !== step ||
      record.outcome !== outcome ||
      record.admission_sha256 !== approved_sha256 ||
      !record.tree.clean ||
      record.tree.commit !== parent ||
      record.tree.tree !== receipt.payload.worktree.tree ||
      !sameFileDigests(record.inputs, receipt.payload.inputs_sha256) ||
      !sameFileDigests(inputs, receipt.payload.inputs_sha256) ||
      !matchingSessions(found, admitted, receipt.payload.specimens) ||
      (admitted.provider === 'openai' && !approvedEdits(admitted, commit, record)) ||
      (outcome === 'passed' && !judgedWhole(found)) ||
      'reason' in report
    )
      throw Error('BUILD_RESULT_INVALID');
    return { step, parent, commit, kept: record.kept, record };
  } catch {
    // A Git or decoding error can include raw output. No receipt or Step text goes to the runner log.
    throw Error('BUILD_RESULT_INVALID');
  }
}
