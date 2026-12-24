import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { PROGRAM, type Review, publisherOf } from './session-answer.js';

/**
 * How a workflow of a Claude review gives a pull request of any size to its sessions (docs/design/journal/429.md): the
 * job `input` writes it once, without a model and without a secret; one session answers for each part; the publisher
 * runs whatever became of them, and is told. Closed forms: a key more or less is another workflow.
 */
interface Shape {
  /** The name of the job of the sessions, and the one its check runs start with. */
  job: string;
  title: string;
  /** The step of the model, by its id. */
  model: string;
  /** What starts the names of the files the jobs hand to each other. */
  files: Review;
  /** What the step that writes the input is told beyond the pull request. */
  env: Record<string, string>;
  /** When there is something to say of a pull request that was to be reviewed. */
  published: string;
  /** What the publisher is told beside: how the jobs before it ended the last time they were started. */
  ended: Record<string, string>;
}
export const REVIEWS: Record<string, Shape> = {
  'claude-review.yml': {
    job: 'review',
    title: 'Claude review',
    model: 'review',
    files: 'claude-review',
    env: { HEAD_FILES: '1', REVIEW_POLICY: '1' },
    // A session that failed, or got no machine, takes nothing from what the others found.
    published: "!cancelled() && needs.input.result != 'skipped'",
    ended: { INPUT: '${{ needs.input.result }}', SESSIONS: '${{ needs.review.result }}' },
  },
  'claude-security-review.yml': {
    job: 'security-review',
    title: 'Claude security review',
    model: 'engine',
    files: 'claude-security-review',
    env: {},
    // Advisory: without the token of the subscription its sessions review nothing, and succeed.
    published:
      "!cancelled() && needs.input.result != 'skipped' && needs.security-review.outputs.present != 'false'",
    ended: { INPUT: '${{ needs.input.result }}', SESSIONS: '${{ needs.security-review.result }}' },
  },
};
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const UPLOAD = 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02';
const DOWNLOAD = 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333';
const ANSWERS = '${{ runner.temp }}/model-answer';
/** What the writer says of its input, beside its parts, and what the publisher of a review is told of it. */
const SAID = ['complete', 'cut', 'refused'];

const inputJob = ({ title, files, env }: Shape): object => ({
  name: `${title} input`,
  needs: 'budget',
  // `skip` is `false` only for a pull request the budget of the default branch found and admitted.
  if: "needs.budget.outputs.skip == 'false'",
  'runs-on': 'ubuntu-24.04',
  'timeout-minutes': 30,
  // No environment, so no token of the subscription; the token of the job reads.
  permissions: { contents: 'read', 'pull-requests': 'read' },
  outputs: Object.fromEntries([
    ['artifact', '${{ steps.input.outputs.artifact-id }}'],
    ...['parts', ...SAID].map((name) => [name, `\${{ steps.diff.outputs.${name} }}`]),
  ]),
  steps: [
    {
      name: "Checkout the default branch's commit of this run",
      uses: CHECKOUT,
      with: { ref: '${{ github.sha }}', 'fetch-depth': 1, 'persist-credentials': false },
    },
    {
      // From the head commit of the event and the pull request the budget found: no value a pull request writes.
      name: 'Write the diff of the pull request',
      id: 'diff',
      env: {
        GH_TOKEN: '${{ github.token }}',
        GH_REPO: '${{ github.repository }}',
        PR: '${{ needs.budget.outputs.pr }}',
        HEAD_SHA: '${{ github.event.workflow_run.head_sha }}',
        ...env,
      },
      run: 'python3 -I scripts/ci_review_input.py',
    },
    {
      name: 'Hand the input to the sessions',
      id: 'input',
      uses: UPLOAD,
      with: {
        name: `${files}-input-\${{ github.run_id }}-\${{ github.run_attempt }}`,
        path: 'review-input/',
        'if-no-files-found': 'error',
        'retention-days': 30,
      },
    },
  ],
});

/** The keys of the job of the sessions that say how many there are and when they start. */
const sessions = ({ title }: Shape): object => ({
  name: `${title} (\${{ matrix.part }} of \${{ strategy.job-total }})`,
  needs: ['budget', 'input'],
  if: "needs.input.outputs.refused == 'false'",
  // One session that failed leaves the others their work: it alone is started again.
  strategy: { 'fail-fast': false, matrix: { part: '${{ fromJSON(needs.input.outputs.parts) }}' } },
});
const TAKES = [
  {
    name: 'Take the input of the review',
    uses: DOWNLOAD,
    with: {
      'artifact-ids': '${{ needs.input.outputs.artifact }}',
      path: 'review-input',
      'digest-mismatch': 'error',
    },
  },
  {
    name: 'Take the part this session answers for',
    id: 'part',
    env: { PART: '${{ matrix.part }}' },
    run: 'python3 -I scripts/ci_review_parts.py take "$PART"',
  },
];
/**
 * The last word of a session: its answer, in a file named by its part and its attempt. A session started again gives one
 * more: what the one before found stays, and its approval stands for no other. The first step fails when there is no
 * answer that the publisher takes, and the file goes all the same.
 */
const keeps = ({ files, model }: Shape): object => ({
  name: 'Keep the answer of the session',
  id: 'kept',
  if: `steps.${model}.outcome == 'success'`,
  env: {
    EXECUTION_FILE: `\${{ steps.${model}.outputs.execution_file }}`,
    PUBLISHER: publisherOf(files),
    PART: '${{ matrix.part }}',
    ATTEMPT: '${{ github.run_attempt }}',
  },
  run: `python3 -I ${PROGRAM}`,
});
const handsOver = ({ files }: Shape): object => ({
  name: 'Hand the answer over',
  if: "!cancelled() && steps.kept.outputs.file != ''",
  uses: UPLOAD,
  with: {
    name: `${files}-answer-\${{ needs.input.outputs.artifact }}-\${{ matrix.part }}-\${{ github.run_attempt }}`,
    path: '${{ steps.kept.outputs.file }}',
    'if-no-files-found': 'error',
  },
});
const collects = ({ files }: Shape): object => ({
  name: 'Take the answers of the sessions',
  if: "needs.input.result == 'success'",
  uses: DOWNLOAD,
  with: {
    pattern: `${files}-answer-\${{ needs.input.outputs.artifact }}-*`,
    path: ANSWERS,
    'merge-multiple': true,
    'digest-mismatch': 'error',
  },
});

interface Job {
  needs?: unknown;
  if?: string;
  environment?: unknown;
  steps?: Record<string, unknown>[];
  [key: string]: unknown;
}
/** The steps with the name each of `expected` has, which are these, once each and in this order. */
function assertSteps(job: Job | undefined, expected: { name?: string }[], label: string): void {
  const names = expected.map(({ name }) => name);
  const found = (job?.steps ?? []).filter((step) => names.includes(step['name'] as string));
  assert.deepEqual(found, expected, label);
}

/** A review of a pull request is that of all its parts, each read by one session; throws when a text is another one. */
export function assertParts(file: string, text: string): void {
  const shape = REVIEWS[file];
  assert.ok(shape !== undefined, `${file} is no workflow of a review`);
  const { jobs } = parse(text) as { jobs: Record<string, Job | undefined> };
  const { input, publish, [shape.job]: session } = jobs;
  assert.deepEqual(input, inputJob(shape), 'the job that writes the input');
  const { name, needs, if: starts, strategy } = session ?? {};
  assert.deepEqual({ name, needs, if: starts, strategy }, sessions(shape), 'the sessions of the review');
  assertSteps(session, TAKES, 'what gives a session its part');
  assertSteps(session, [keeps(shape), handsOver(shape)], 'what keeps the answer and hands it over');
  const model = session?.steps?.find((step) => String(step['uses']).startsWith('anthropics/'));
  assert.match(
    String(model?.['if']),
    /(^| && )steps\.part\.outcome == 'success'$/,
    'the model waits for its part',
  );
  assert.deepEqual(publish?.needs, ['budget', 'input', shape.job], 'the jobs the publisher waits for');
  assert.equal(
    publish?.if?.replaceAll(/\s+/g, ' ').trim(),
    shape.published,
    'the condition of the publisher',
  );
  assertSteps(publish, [collects(shape)], 'what brings the answers together');
  const publishers = (publish?.steps ?? []).filter((step) => String(step['run']).endsWith('publish.py post'));
  assert.equal(publishers.length, 1, 'the one step that publishes');
  const given = publishers[0]?.['env'] as Record<string, string>;
  for (const [variable, value] of Object.entries({
    ...shape.ended,
    PARTS: '${{ needs.input.outputs.parts }}',
    ANSWERS,
    ...Object.fromEntries(
      SAID.map((one) => [`INPUT_${one.toUpperCase()}`, `\${{ needs.input.outputs.${one} }}`]),
    ),
  }))
    assert.equal(given[variable], value, `${variable} of the publisher`);
}

/** A text of the workflow of a review, and what a copy has in its place. */
const LINES: Record<string, (shape: Shape) => [from: string, to: string]> = {
  'whose writer of the input is given the token of the subscription': ({ title }) => [
    `    name: ${title} input\n`,
    `    name: ${title} input\n    environment: claude-bot\n`,
  ],
  'that writes the diff with commands of its own': () => [
    '        run: python3 -I scripts/ci_review_input.py\n',
    '        run: gh pr diff "$PR" > review-input/pr.diff\n',
  ],
  'whose sessions start on an input that was refused': () => [
    "    if: needs.input.outputs.refused == 'false'\n",
    '    if: always()\n',
  ],
  'that reviews the first part alone': () => [
    '        part: ${{ fromJSON(needs.input.outputs.parts) }}\n',
    '        part: [1]\n',
  ],
  'that stops the other sessions when one fails': () => [
    '      fail-fast: false\n',
    '      fail-fast: true\n',
  ],
  'whose sessions all take the first part': () => [
    '          PART: ${{ matrix.part }}\n        run: python3 -I scripts/ci_review_parts.py',
    "          PART: '1'\n        run: python3 -I scripts/ci_review_parts.py",
  ],
  'whose model does not wait for its part': () => [" && steps.part.outcome == 'success'", ''],
  'whose answers all have one name': () => [
    '          PART: ${{ matrix.part }}\n          ATTEMPT:',
    '          ATTEMPT:',
  ],
  'whose session is a success without an answer': () => [
    `        run: python3 -I ${PROGRAM}\n`,
    `        continue-on-error: true\n        run: python3 -I ${PROGRAM}\n`,
  ],
  'whose session without an answer hands nothing over': () => [
    `        if: "!cancelled() && steps.kept.outputs.file != ''"\n`,
    "        if: steps.kept.outputs.file != ''\n",
  ],
  'whose session started again takes the place of the one before': () => [
    '-${{ matrix.part }}-${{ github.run_attempt }}\n          path: ${{ steps.kept.outputs.file }}\n',
    '-${{ matrix.part }}\n          path: ${{ steps.kept.outputs.file }}\n          overwrite: true\n',
  ],
  'that publishes the answers another input had': ({ files }) => [
    `          pattern: ${files}-answer-\${{ needs.input.outputs.artifact }}-*\n`,
    `          pattern: ${files}-answer-*\n`,
  ],
  // Without a status function, GitHub starts a job only when every job it needs succeeded.
  'whose publisher waits for every session to succeed': () => ['!cancelled()', 'true'],
  'that says nothing of an input that could not be written': () => [
    "needs.input.result != 'skipped'",
    "needs.input.result == 'success'",
  ],
  'that does not tell its publisher how the input ended': () => [
    '          INPUT: ${{ needs.input.result }}\n',
    '',
  ],
  'that does not tell its publisher how the sessions ended': ({ ended }) => [
    `          SESSIONS: ${ended['SESSIONS']}\n`,
    '',
  ],
  'that posts a review its sessions had no token for': () => [
    " && needs.security-review.outputs.present != 'false'",
    '',
  ],
  'that does not tell its publisher that something was cut': () => [
    '          INPUT_COMPLETE: ${{ needs.input.outputs.complete }}\n          INPUT_CUT',
    '          INPUT_CUT',
  ],
  'that does not tell its publisher what was cut': () => [
    '          INPUT_CUT: ${{ needs.input.outputs.cut }}\n',
    '',
  ],
  'whose writer does not hand on what was cut': () => ['      cut: ${{ steps.diff.outputs.cut }}\n', ''],
  'that tells its publisher of one part': () => [
    '          PARTS: ${{ needs.input.outputs.parts }}\n',
    "          PARTS: '[1]'\n",
  ],
};
export function breakParts(file: string, text: string, kind: string): string {
  const line = LINES[kind];
  assert.ok(line !== undefined, `no copy of a review named "${kind}"`);
  const [from, to] = line(REVIEWS[file]!);
  assert.ok(text.includes(from), `${file} no longer has: ${from}`);
  return text.replace(from, () => to);
}
