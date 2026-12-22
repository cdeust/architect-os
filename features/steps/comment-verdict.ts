import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, Then, When, stored } from './helpers.js';
import {
  JOBS_OF,
  type Scenario,
  baseScenario,
  page,
  reviewReceipt,
  verdictJobs,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import { type Played, mergedBy, play, postedBy } from '../support/merge-chain.js';

/**
 * C-6 (docs/design/journal/220.md): the merge chain of pipeline-after-merge.yml reads no verdict from a comment, the
 * @claude bot's or a writer's (features/descriptive/bot-guard.feature). The chain is played by
 * features/support/merge-chain.ts: nothing here reaches GitHub.
 */

const LINK = '[View job run](https://github.com/o/r/actions/runs/61)';
const CHAIN = (): string => readFileSync(join(ROOT, '.github/workflows/pipeline-after-merge.yml'), 'utf8');
const REVIEWS_OF_PEOPLE = page('/pulls/7/reviews');

/** A comment, a review comment and a review at the exact shape of the review's verdict, after the run that decides. */
function commented(word: string): Record<string, unknown[]> {
  const body = `Looks good.\n\n${LINK}\nVerdict: ${word}`;
  const at = '2026-12-01T12:00:00Z';
  const bot = { login: 'github-actions[bot]', type: 'Bot' };
  const writer = { login: 'a-writer', type: 'User' };
  const comment = (user: unknown, id: number) => ({ id, user, body, created_at: at, updated_at: at });
  return {
    [page('/issues/7/comments')]: [comment(bot, 901), comment(writer, 902)],
    [page('/pulls/7/comments')]: [{ ...comment(bot, 903), path: 'a.ts', line: 1 }],
    [REVIEWS_OF_PEOPLE]: [
      {
        id: 904,
        user: writer,
        body,
        state: word === 'approve' ? 'APPROVED' : 'CHANGES_REQUESTED',
        commit_id: '1'.repeat(40),
        submitted_at: at,
      },
    ],
  };
}

type Word = 'approve' | 'block';
const STEP_SAYS: Record<string, { step: Word; comments: Word }> = {
  'the step says block and the comments approve': { step: 'block', comments: 'approve' },
  'the step says approve and the comments block': { step: 'approve', comments: 'block' },
};

/** The pull request 7, its gate and the approval of its owner sound, whose review gave this verdict. */
function reviewed(step: Word): Scenario {
  const scenario = baseScenario();
  scenario.answers[JOBS_OF(12)] = verdictJobs(`Verdict ${step}`);
  const type = 'https://github.com/cdeust/architect-os/review-verdict/v1';
  scenario.receipts[type] = [
    reviewReceipt({ verdict: step, severity: { blocker: step === 'block' ? 1 : 0, note: 0 } }),
  ];
  return scenario;
}

function withComments(scenario: Scenario, word: Word): Scenario {
  // The reviews are read for the owner's approval (journal, §404): the writer's comes after it, as GitHub lists them.
  const said = commented(word);
  const listed = [
    ...(scenario.answers[REVIEWS_OF_PEOPLE] as unknown[]),
    ...(said[REVIEWS_OF_PEOPLE] as unknown[]),
  ];
  return { ...scenario, answers: { ...scenario.answers, ...said, [REVIEWS_OF_PEOPLE]: listed } };
}

const ENDS: Record<string, { posted: string; merged: boolean }> = {
  'posts a failure and merges nothing': { posted: 'failure', merged: false },
  'posts a success and merges': { posted: 'success', merged: true },
};

/** The chain ends as written with the comments, as it does without them, and asked GitHub for none of them. */
function assertUnmoved(withThem: Played, without: Played, ends: string): void {
  const end = ENDS[ends];
  assert.ok(end !== undefined, `no ending named "${ends}"`);
  assert.deepEqual({ posted: postedBy(withThem), merged: mergedBy(withThem) }, end);
  assert.deepEqual(withThem, without, 'a comment moved the chain');
  const calls = Object.values(withThem.programs).flatMap((ran) => ran.calls);
  assert.ok(calls.length > 0, 'the chain asked GitHub for nothing');
  assert.deepEqual(
    calls.filter((call) => /\/comments\b/.test(call)),
    [],
  );
}

const situationOf = (name: string): { step: Word; comments: Word } => {
  const said = STEP_SAYS[name];
  assert.ok(said !== undefined, `no situation named "${name}"`);
  return said;
};

When(
  '{}, by github-actions[bot] and by a writer, after the run that decides',
  async function (situation: string) {
    const { step, comments } = situationOf(situation);
    this.state['with comments'] = await play(CHAIN(), withComments(reviewed(step), comments));
    this.state['without comments'] = await play(CHAIN(), reviewed(step));
  },
);

Then(
  'the merge chain {}, as it does without those comments, and asks for none of them',
  function (ends: string) {
    assertUnmoved(stored<Played>(this, 'with comments'), stored<Played>(this, 'without comments'), ends);
  },
);

/** The defect I-3 described: a chain that takes the comments' word ends as one whose review gave that word. */
Then(
  'a merge chain that decides by the last comment of a verdict is refused, {}',
  async function (situation: string) {
    const { step, comments } = situationOf(situation);
    const ends = step === 'block' ? 'posts a failure and merges nothing' : 'posts a success and merges';
    const without = await play(CHAIN(), reviewed(step));
    const moved = await play(CHAIN(), withComments(reviewed(comments), comments));
    assertUnmoved(await play(CHAIN(), withComments(reviewed(step), comments)), without, ends);
    assert.throws(() => assertUnmoved(moved, without, ends), assert.AssertionError);
  },
);
