// The gate that a pull request rests on: of the runs that GitHub keeps with its commit, the last one that is not the gate of
// another pull request (docs/design/journal/445.md). `rattle/gate_admission` decides which run is whose, and what each
// comes to; what is asked of GitHub, and in which order, is here. The job `resolve` reads it to decide on the check, and
// the job `merge` again just before it merges.
// Sources: https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow,
// https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run,
// https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run
import {
  EffectiveJobs,
  type Target,
  numberOf,
  validateJobs,
  whose,
} from '#workflow-programs/domain/gate-run.js';
import { type Fields, canonical, get, isPositive, isRecord, item } from '#workflow-programs/domain/json.js';
import type { AttestationVerifier, Decide, Forge, Log } from '#workflow-programs/domain/ports.js';
import {
  type GateReceipt,
  OLD_PREDICATE,
  type Proved,
  RECEIPT_PREDICATE,
  RECEIPT_SIGNER,
  gateIdentity,
  oldSubject,
  readReceipt,
  receiptSubject,
} from '#workflow-programs/domain/receipt.js';
import { LostAnswer, PostMergeError, demand, said } from '#workflow-programs/domain/refusal.js';
import { records } from '#workflow-programs/application/reading.js';

/** What a program of the chain reads with, and how it says what it found. */
export interface Reader {
  readonly forge: Forge;
  readonly repository: string;
  /** The decisions that `rattle/gate_admission` proves. */
  readonly decide: Decide;
  readonly verifier: AttestationVerifier;
  readonly log: Log;
}

/** What a merge of the pull request needs of the gate runs of its head. */
export const targetOf = (pr: unknown, repository: string): Target => {
  const from = get(pr, 'head');
  return {
    repository,
    head: item(from, 'sha') as string,
    branch: item(from, 'ref') as string,
    number: numberOf(pr),
  };
};

/** The number of a run, by which GitHub orders them. */
export function idOf(run: unknown): number {
  const id = get(run, 'id');
  demand(isPositive(id), 'invalid source run ID');
  return id;
}

/** The gate runs of a commit, the newest first, with the one in hand if GitHub does not list it yet. */
export async function gatesOf(
  head: string,
  { forge, repository }: Pick<Reader, 'forge' | 'repository'>,
  inHand?: Fields,
): Promise<readonly unknown[]> {
  const runs = new Map(inHand === undefined ? [] : [[idOf(inHand), inHand as unknown]]);
  const path = `/repos/${repository}/actions/workflows/gate.yml/runs?head_sha=${head}&event=pull_request`;
  for await (const run of records(forge, path, 'workflow_runs')) runs.set(idOf(run), run);
  return [...runs.entries()].sort(([one], [other]) => other - one).map(([, run]) => run);
}

const attemptOf = (run: unknown): string =>
  `run ${String(get(run, 'id'))} attempt ${String(get(run, 'run_attempt'))}`;

/** The gate runs that can be of the pull request by what GitHub says of them, each with its attempt. */
export const marksOf = (runs: readonly unknown[], of: Target, decide: Decide): string =>
  canonical(runs.filter((run) => whose(run, of, undefined, decide) !== 'another').map(attemptOf));

/** A gate run with its jobs, what became of it, and its receipt or why it has none. */
interface Read {
  readonly run: Fields;
  readonly jobs: readonly unknown[];
  readonly receipt?: GateReceipt;
  readonly refusal?: string;
}

/** What is read when each gate run of the commit is that of another pull request. */
// Stryker disable next-line ArrayDeclaration: équivalent: the jobs are read only of a gate that a merge rests on
const NO_RUN: Read = { run: {}, jobs: [] };

/**
 * The run, read after its jobs: when it is started again between the two, it is running, and what its jobs came to before
 * is not taken for what it comes to. Its receipt is asked for once it has ended.
 */
async function read(id: number, { forge, repository, verifier, decide, log }: Reader): Promise<Read> {
  const path = `/repos/${repository}/actions/runs/${id}`;
  const jobs: unknown[] = [];
  for await (const job of records(forge, `${path}/jobs?filter=all`, 'jobs')) jobs.push(job);
  const run = await forge.request('GET', path);
  demand(isRecord(run) && get(run, 'id') === id, 'source run identity changed');
  if (get(run, 'status') !== 'completed') return { run, jobs };
  try {
    const subject = receiptSubject(repository, run);
    const answers = await verifier.verify(subject, gateIdentity(repository), RECEIPT_PREDICATE);
    const receipt = readReceipt(answers, repository, run, decide);
    if (receipt.proved !== undefined)
      log(
        `::notice title=Gate receipt::receipt of ${attemptOf(run)} verified, with the proof of its decisions`,
      );
    return { run, jobs, receipt, refusal: 'it names none' };
  } catch (error) {
    if (error instanceof LostAnswer) throw error;
    return { run, jobs, refusal: said(error) };
  }
}

/** Whether the run has the receipt of before, which names no pull request. */
async function isOfOldKind(run: Fields, { repository, verifier }: Reader): Promise<boolean> {
  try {
    await verifier.verify(oldSubject(repository, run), gateIdentity(repository), OLD_PREDICATE);
    return true;
  } catch (error) {
    if (error instanceof LostAnswer) throw error;
    return false;
  }
}

/** What the merge waits for, or refuses, when it does not rest on the last gate of the pull request. */
function unfit(rests: string, { run, refusal }: Read): PostMergeError {
  const the = `the gate ${attemptOf(run)}`;
  const words = {
    none: 'merge held: no gate of this pull request ran on this head',
    running: `merge held: ${the} has not ended, and its end wakes the resolver`,
    failed:
      `merge held: ${the} ended in ${String(get(run, 'conclusion'))}, and an older success does not stand in for it: ` +
      'run it again, or push a commit',
    // Started again, that gate plays the jobs of main, with the commands of main, on the files of its first attempt.
    old:
      `merge held: the receipt of ${the} is of the kind that names no pull request; merge main into its branch: ` +
      'the gate of that new head names it, and with its review and its approval it merges',
    refused:
      `the receipt of ${the} does not say that both verdict jobs passed on a merge into main, with the proof of its ` +
      'decisions: close the pull request and open it again, or push a commit',
    unnamed: `${the} has no receipt signed by ${RECEIPT_SIGNER} of the default branch that names its pull request: ${String(refusal)}`,
  };
  return new PostMergeError(item(words, rests) as string);
}

/**
 * What the gate of the pull request proved. `runs` are those of its head, the newest first: the first that is not the gate
 * of another pull request decides, and what is older says nothing.
 */
export async function gateOf(of: Target, runs: readonly unknown[], context: Reader): Promise<Proved> {
  const { decide } = context;
  let last = NO_RUN;
  let is: string | undefined;
  for (const listed of runs) {
    if (whose(listed, of, undefined, decide) === 'another') continue;
    const found = await read(idOf(listed), context);
    is = whose(found.run, of, found.receipt?.named, decide);
    if (is === 'another') continue;
    last = found;
    break;
  }
  const { run, jobs, receipt } = last;
  const succeeded = get(run, 'conclusion') === 'success';
  const rests = decide('judged', {
    is_there: last !== NO_RUN,
    completed: get(run, 'status') === 'completed',
    succeeded,
    names_this: is === 'this',
    accepted: receipt?.proved !== undefined,
    old_kind: succeeded && is === 'unnamed' && (await isOfOldKind(run, context)),
  });
  if (rests !== 'this') throw unfit(rests, last);
  const effective = new EffectiveJobs(run);
  for (const job of jobs) effective.add(job);
  validateJobs(effective.jobs);
  // `rests_on_this` (rattle/gate_admission/proofs/Runs.antt): its receipt is accepted, which has its proof.
  return (receipt as GateReceipt).proved as Proved;
}
