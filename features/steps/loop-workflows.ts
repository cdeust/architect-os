// The two workflows of the loop on GitHub (features/descriptive/loop-workflows.feature, docs/design/journal/336.md):
// the entry, which the pushed branch holds, holds nothing; the stage, which GitHub serves from the default branch,
// believes only the head of the run and runs the versioned command with the least the token may do.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  outputs?: Record<string, string>;
  if?: string;
  permissions?: unknown;
  steps?: Step[];
}
interface Workflow {
  name?: string;
  on?: unknown;
  permissions?: unknown;
  concurrency?: unknown;
  jobs: Record<string, Job>;
}

const ENTRY = 'loop-entry.yml';
const STAGE = 'loop-stage.yml';
const committed = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');

/** What the entry may be: a trigger on a push of a step branch, with no permission, no secret and no action. */
function assertEntry(text: string): void {
  const doc = parse(text) as Workflow;
  assert.deepEqual(doc.on, { push: { branches: ['step/**'] } }, 'the entry is not the push of a step branch');
  assert.deepEqual(doc.permissions, {}, 'the entry holds a permission');
  // A group keeps one run waiting and cancels the one before it: a later push would drop the entry of a merge.
  assert.equal(doc.concurrency, undefined, 'the entry declares a concurrency group');
  assert.ok(!/\bsecrets\.|id-token/.test(text), 'the entry names a secret or an identity token');
  const jobs = Object.values(doc.jobs);
  assert.equal(jobs.length, 1, 'the entry has more than one job');
  assert.equal(jobs[0]!.permissions, undefined, 'the job of the entry holds a permission');
  for (const step of jobs[0]!.steps ?? []) assert.equal(step.uses, undefined, 'the entry uses an action');
}

/** What the stage may be: the completion of the entry alone, one job that reads, writes one check and runs the command. */
function assertStage(text: string, entry: string): void {
  const doc = parse(text) as Workflow;
  const entryName = (parse(entry) as Workflow).name;
  assert.deepEqual(
    doc.on,
    { workflow_run: { workflows: [entryName], types: ['completed'] } },
    'the stage waits for another run',
  );
  assert.deepEqual(doc.permissions, {}, 'the stage grants a permission to every job');
  assert.ok(
    !/\bsecrets\.|id-token|pull_request_target|download-artifact/.test(text),
    'the stage names what it must not',
  );
  const jobs = Object.values(doc.jobs);
  assert.equal(jobs.length, 1, 'the stage has more than one job');
  const job = jobs[0]!;
  assert.deepEqual(
    job.permissions,
    { contents: 'read', 'pull-requests': 'read', checks: 'write' },
    'the job holds another permission',
  );
  for (const guard of [
    "workflow_run.event == 'push'",
    'workflow_run.head_repository.full_name == github.repository',
  ])
    assert.ok(job.if?.includes(guard), `the job runs without the guard ${guard}`);
  const steps = job.steps ?? [];
  const checkout = steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  assert.deepEqual(
    checkout?.with,
    { ref: '${{ github.sha }}', 'persist-credentials': false },
    'the checkout is not the default branch',
  );
  assert.deepEqual(
    steps.slice(-3, -1).map((step) => step.run),
    ['./aos -- npm ci --ignore-scripts', './aos -- npm exec --no -- tsc -b tools/loop'],
    'build the workspace dependencies after installation and before the decision',
  );
  const last = steps.at(-1)!;
  assert.equal(last.id, 'decision');
  assert.deepEqual(job.outputs, {
    stage: '${{ steps.decision.outputs.stage }}',
    execution_sha: '${{ steps.decision.outputs.execution_sha }}',
    intent_source_sha256: '${{ steps.decision.outputs.intent_source_sha256 }}',
    intent_feature_sha256: '${{ steps.decision.outputs.intent_feature_sha256 }}',
  });
  assert.equal(
    last.run,
    './aos -- npm run --silent loop -- decide',
    'the job runs another command than the decision',
  );
  assert.deepEqual(
    last.env,
    { GITHUB_TOKEN: '${{ github.token }}' },
    'the decision is given another environment',
  );
}

Then(
  'the entry of the loop holds no permission, no secret and no action, and the stage waits for it alone',
  function () {
    assertEntry(committed(ENTRY));
    assertStage(committed(STAGE), committed(ENTRY));
  },
);

const at = (text: string, find: string, replace: string): string => {
  assert.ok(text.includes(find), `the committed workflow no longer holds ${JSON.stringify(find)}`);
  return text.replace(find, replace);
};

const ENTRY_BREAKS: Record<string, (yaml: string) => string> = {
  'with a permission': (yaml) => at(yaml, 'permissions: {}\n', 'permissions:\n  contents: write\n'),
  'that names a secret': (yaml) =>
    at(yaml, "        run: 'true'\n", '        run: echo ${{ secrets.GITHUB_TOKEN }}\n'),
  'with a checkout': (yaml) =>
    at(
      yaml,
      "        run: 'true'\n",
      "        run: 'true'\n      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803\n",
    ),
  'that cancels an entry': (yaml) =>
    at(
      yaml,
      'permissions: {}\n',
      'permissions: {}\n\nconcurrency:\n  group: loop-entry\n  cancel-in-progress: true\n',
    ),
  'in a concurrency group': (yaml) =>
    at(yaml, 'permissions: {}\n', 'permissions: {}\n\nconcurrency: loop-entry-${{ github.ref }}\n'),
  'on every branch': (yaml) => at(yaml, "    branches: ['step/**']\n", "    branches: ['**']\n"),
  'on a pull request target': (yaml) => at(yaml, 'on:\n  push:\n', 'on:\n  pull_request_target:\n'),
};

const STAGE_BREAKS: Record<string, (yaml: string) => string> = {
  'without its workspace build': (yaml) =>
    at(yaml, './aos -- npm exec --no -- tsc -b tools/loop', './aos -- npm --version'),
  'that exports the reporting head': (yaml) =>
    at(yaml, 'steps.decision.outputs.execution_sha', 'github.event.workflow_run.head_sha'),
  'that confuses the two digests': (yaml) =>
    at(yaml, 'steps.decision.outputs.intent_feature_sha256', 'steps.decision.outputs.intent_source_sha256'),
  'that disconnects the decision': (yaml) => at(yaml, 'id: decision', 'id: other'),
  'that writes the contents': (yaml) => at(yaml, '      contents: read #', '      contents: write #'),
  'that writes the pull requests': (yaml) =>
    at(yaml, '      pull-requests: read #', '      pull-requests: write #'),
  'that asks for an identity token': (yaml) =>
    at(yaml, '      checks: write #', '      id-token: write\n      checks: write #'),
  'that names a secret': (yaml) =>
    at(
      yaml,
      '          GITHUB_TOKEN: ${{ github.token }}',
      '          GITHUB_TOKEN: ${{ secrets.LOOP_TOKEN }}',
    ),
  'that checks out the head': (yaml) =>
    at(yaml, '          ref: ${{ github.sha }}', '          ref: ${{ github.event.workflow_run.head_sha }}'),
  'that keeps the credentials': (yaml) =>
    at(yaml, '          persist-credentials: false', '          persist-credentials: true'),
  'that runs another command': (yaml) =>
    at(yaml, 'npm run --silent loop -- decide', 'npm run --silent loop -- decide && bash steps.sh'),
  'without the guard of the repository': (yaml) =>
    at(yaml, '      && github.event.workflow_run.head_repository.full_name == github.repository\n', ''),
  'without the guard of the push': (yaml) =>
    at(yaml, "      github.event.workflow_run.event == 'push'\n      && ", '      '),
  'waiting for another workflow': (yaml) =>
    at(yaml, '    workflows: [Loop entry]', '    workflows: [Loop entry, Claude review request]'),
};

Then('a copy of the entry of the loop {} is refused', function (kind: string) {
  const breakIt = ENTRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken entry named "${kind}"`);
  assert.throws(() => assertEntry(breakIt(committed(ENTRY))));
});

Then('a copy of the stage of the loop {} is refused', function (kind: string) {
  const breakIt = STAGE_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken stage named "${kind}"`);
  assert.throws(() => assertStage(breakIt(committed(STAGE)), committed(ENTRY)));
});
