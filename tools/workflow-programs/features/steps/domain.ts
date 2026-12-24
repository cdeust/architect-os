import assert from 'node:assert/strict';
import {
  headOf,
  isRerun,
  mainOf,
  newestGateOf,
  pullRequestsOf,
  repositoryOf,
  surfacesOf,
} from '../../src/application/environment.js';
import {
  EffectiveJobs,
  isIntoMain,
  numberOf,
  placeOfGate,
  pushCoversCommit,
  whose,
} from '../../src/domain/gate-run.js';
import { type Fields, canonical, get, isEmpty, isRecord, same, show } from '../../src/domain/json.js';
import {
  oldSubject,
  readReceipt,
  receiptSubject,
  reviewReceiptOf,
  reviewSubject,
} from '../../src/domain/receipt.js';
import { PostMergeError, ShapeError } from '../../src/domain/refusal.js';
import {
  type Judged,
  type Latest,
  approvesSince,
  isReview,
  latestOf,
  onlyVerdict,
  reviewed,
  stepVerdicts,
} from '../../src/domain/review.js';
import { HEAD, decide, gateReceipt } from './fixtures.js';
import { Then, When, kept, type ProgramsWorld } from './support.js';

const RUN_50 = { id: 50, run_attempt: 1, event: 'pull_request', head_sha: HEAD };
const RUN_12 = { id: 12, run_attempt: 1 };

/** Each reader of the domain, on the JSON a row gives it. */
const READERS: Readonly<Record<string, (input: never) => unknown>> = {
  'the reviewed head and branch of': (run: unknown) => reviewed(run),
  'the verdict of the jobs': (jobs: unknown[]) => onlyVerdict(jobs.flatMap(stepVerdicts)),
  'whether this push run covers the head': (push: unknown) => pushCoversCommit(push, HEAD),
  'the effective jobs of attempt 2 of run 50': (rows: unknown[]) => {
    const jobs = new EffectiveJobs({ id: 50, run_attempt: 2, head_sha: HEAD });
    for (const row of rows) jobs.add(row);
    return jobs.jobs.map((job) => get(job, 'id'));
  },
  'where the gate run says to look': (run: unknown) => placeOfGate(run, 'o/r'),
  'whose gate it is for #7 of feature, when its receipt names': ([named, run]: [number | null, unknown]) =>
    whose(run, { repository: 'o/r', head: HEAD, branch: 'feature', number: 7 }, named ?? undefined, decide),
  'the number of the pull request': (pr: unknown) => numberOf(pr),
  'whether the pull request goes into main': (pr: unknown) => isIntoMain(pr, 'o/r'),
  'what the receipt of run 50 says, among': (answers: unknown) => readReceipt(answers, 'o/r', RUN_50, decide),
  'what the receipt of run 50 says, its proof being': (proof: unknown) =>
    readReceipt([gateReceipt({ proof })], 'o/r', RUN_50, decide),
  'the receipt subject of the gate run': (run: Fields) => receiptSubject('o/r', run),
  'the receipt subject from before of the gate run': (run: Fields) => oldSubject('o/r', run),
  'the review receipt of run 12 among': (answers: unknown) =>
    reviewReceiptOf(answers, 'o/r', RUN_12, HEAD, 7),
  'the review subject of the run': (run: Fields) => reviewSubject('o/r', run, HEAD, 7),
  'the latest verdict of': (judged: Judged[]) => {
    const latest = latestOf(judged);
    return {
      id: get(latest.run, 'id'),
      conclusion: get(latest.run, 'conclusion'),
      verdict: latest.verdict,
      unsettled: latest.unsettled,
    };
  },
  'whether the latest verdict approves since 12/1': (latest: Latest) => approvesSince(latest, '12/1'),
  'whether two values are the same': ([left, right]: [unknown, unknown]) => same(left, right),
  'the canonical bytes of': (value: unknown) => canonical(value),
  // In a text, as a line of the log holds it.
  'what the log shows of': (value: unknown) => `${show(value)}`,
  'the repository of the step': (value: string) => repositoryOf({ GITHUB_REPOSITORY: value }),
  'the pull requests of the step': (value: string) => pullRequestsOf({ PR_NUMBERS: value }),
  'the newest gate of the step': (value: string) => newestGateOf({ GATE: value }),
  'the commit of main of the step': (value: string) => mainOf({ MAIN_SHA: value }),
  'the head of the step': (value: string) => headOf({ HEAD_SHA: value }),
  // A surface is a text of the step: an object is written here as rattle/surface.py writes it.
  'what decides, by the step': (step: Record<string, unknown>) => {
    const texts = Object.entries(step).map(([name, value]) => [
      name,
      isRecord(value) ? canonical(value) : value,
    ]);
    const said = surfacesOf(Object.fromEntries(texts) as Record<string, string>);
    return `run ${said.run}, main ${said.main}, merged ${said.merged}`.trimEnd();
  },
  'whether this attempt is a re-run': (value: string) => isRerun({ GITHUB_RUN_ATTEMPT: value }),
  'whether this names a review': (value: string) => isReview(value),
  'whether this value is empty': (value: unknown) => isEmpty(value),
};

function answer(read: () => unknown): string {
  try {
    const value = read();
    if (value === undefined) return 'nothing';
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch (error) {
    if (error instanceof PostMergeError) return `refused: ${error.message}`;
    if (error instanceof ShapeError) return `failed: ${error.message}`;
    throw error;
  }
}

When('the domain reads {string} {string}', function (this: ProgramsWorld, reader: string, input: string) {
  const read = READERS[reader];
  assert.ok(read !== undefined, `no reader ${reader}`);
  const value: unknown = JSON.parse(input);
  this.state['answer'] = answer(() => read(value as never));
});

Then('the domain answers {string}', function (this: ProgramsWorld, expected: string) {
  assert.equal(kept<string>(this, 'answer'), expected);
});
