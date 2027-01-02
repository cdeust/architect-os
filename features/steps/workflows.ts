import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { basename, dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { Given, ROOT, Then, stored } from './helpers.js';

/**
 * Shape of a GitHub Actions workflow as far as the guards need it (docs.github.com, "Workflow syntax for GitHub
 * Actions"): triggers under `on`, `permissions`, and per job a list of steps with `uses`, `run` and `with`.
 * YAML 1.2 (the `yaml` package default) reads the key `on` as a string, not as a boolean.
 */
const StepSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  if: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  with: z.record(z.string(), z.unknown()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  'continue-on-error': z.unknown().optional(),
  'timeout-minutes': z.unknown().optional(),
});
const WorkflowSchema = z.object({
  on: z.union([z.string(), z.array(z.string()), z.record(z.string(), z.unknown())]),
  permissions: z.record(z.string(), z.string()).optional(),
  jobs: z.record(
    z.string(),
    z
      .object({
        name: z.string().optional(),
        needs: z.union([z.string(), z.array(z.string())]).optional(),
        if: z.string().optional(),
        environment: z.string().optional(),
        env: z.record(z.string(), z.string()).optional(),
        permissions: z.unknown().optional(),
        secrets: z.unknown().optional(),
        strategy: z.unknown().optional(),
        outputs: z.record(z.string(), z.string()).optional(),
        uses: z.string().optional(),
        with: z.record(z.string(), z.unknown()).optional(),
        'runs-on': z.unknown().optional(),
        'timeout-minutes': z.unknown().optional(),
        steps: z.array(StepSchema).optional(),
      })
      .refine((job) => (job.uses === undefined) !== (job.steps === undefined))
      .transform((job) => ({ ...job, steps: job.steps ?? [] })),
  ),
});
type Workflow = z.infer<typeof WorkflowSchema>;

interface Loaded {
  path: string;
  text: string;
}

const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+@[0-9a-f]{40}$/;

/**
 * How each entry of the gate calls the file that holds its jobs (docs/infrastructure.md, "The receipt of the gate").
 * Since the second time of three (docs/design/journal/218.md): the file of the default branch, whatever the commit the run
 * judges holds under that name, so a pull request cannot change what the gate runs by editing its copy. The one
 * reference of a workflow by a branch name: a commit SHA there would name a file that no later merge could change, and
 * GitHub admits no `refs/heads/` prefix in this place ("Reuse workflows", docs.github.com, read on 9 December 2026).
 * The first time (docs/design/journal/206.md), and the one pull request that changed the commands of the gate
 * (docs/design/journal/453.md), called `./.github/workflows/gate-run.yml`, the copy of the judged commit.
 */
export const GATE_RUN_CALL = 'cdeust/architect-os/.github/workflows/gate-run.yml@main';

/**
 * How gate-run.yml calls the lane: the file of its own commit, which is the default branch's when it is called there.
 */
const GATE_LANE_CALL = './.github/workflows/gate-lane.yml';
/** How it calls the proof of rattle/ (docs/design/journal/430.md), by the same rule. */
const GATE_PROOF_CALL = './.github/workflows/gate-proof.yml';

/**
 * The workflows each file may call, a closed list by file name: the jobs of the gate from its two entries, the lane and
 * the proof from those jobs. A file that is not named calls no workflow.
 */
const CALLED: Record<string, string | string[]> = {
  'intent-delivery.yml': './.github/workflows/stage-delivery.yml',
  'gate.yml': GATE_RUN_CALL,
  'gate-push.yml': GATE_RUN_CALL,
  'gate-run.yml': [GATE_LANE_CALL, GATE_PROOF_CALL],
  // The draft that reverts a commit (docs/design/journal/406.md).
  'bands.yml': './.github/workflows/pull-request-delivery.yml',
  // Each part of the scan, then the confirmation and the publication of what it found (docs/design/journal/421.md).
  'codebase-scan.yml': './.github/workflows/codebase-scan-part.yml',
  'codebase-scan-part.yml': './.github/workflows/codebase-scan-report.yml',
  'codebase-scan-report.yml': './.github/workflows/codebase-scan-publish.yml',
};

export function workflow(text: string): Workflow {
  return WorkflowSchema.parse(parse(text));
}

function steps(text: string): z.infer<typeof StepSchema>[] {
  return Object.values(workflow(text).jobs).flatMap((job) => job.steps);
}

function assertPinned(text: string, file: string): void {
  for (const { uses } of steps(text)) {
    if (uses !== undefined) assert.match(uses, PINNED, `action not pinned by a 40-hex SHA: ${uses}`);
  }
  const loop: Record<string, string> = {
    'deliver-spec': './.github/workflows/stage-delivery.yml',
    'deliver-build': './.github/workflows/build-delivery.yml',
  };
  for (const [id, { uses }] of Object.entries(workflow(text).jobs)) {
    const allowed = file === 'loop-stage.yml' ? loop[id] : CALLED[file];
    if (uses !== undefined)
      assert.ok(
        [allowed].flat().includes(uses),
        `a job of ${file} calls a workflow outside the closed list: ${uses}`,
      );
  }
}

function assertNpmCiSafe(text: string): void {
  for (const { run } of steps(text)) {
    for (const line of (run ?? '').split('\n').filter((l) => /\bnpm ci\b/.test(l))) {
      assert.match(line, /--ignore-scripts/, `npm ci without --ignore-scripts: ${line}`);
    }
  }
}

function assertCheckoutWithoutCredentials(text: string): void {
  for (const { uses, with: inputs } of steps(text)) {
    if (uses?.startsWith('actions/checkout@') === true) {
      assert.equal(inputs?.['persist-credentials'], false, 'checkout without persist-credentials: false');
    }
  }
}

/**
 * The two entries of the gate, and the triggers of each (docs/infrastructure.md, "The two entries of the gate").
 * gate.yml is the pull-request entry: `pull_request` alone, without a filter, so that every run of it has the number
 * of a pull request. gate-push.yml is the push entry: `main` and the trial branches of the delivery, nothing else.
 */
export const GATE_ENTRIES: Record<string, (on: Record<string, unknown>, file: string) => void> = {
  'gate.yml': (on, file) => {
    assert.ok(
      isDeepStrictEqual(Object.keys(on), ['pull_request']),
      `${file} is triggered by pull_request alone`,
    );
    assert.ok(
      on['pull_request'] === null || isDeepStrictEqual(on['pull_request'], {}),
      `the pull_request trigger of ${file} has no filter`,
    );
  },
  'gate-push.yml': (on, file) => {
    assert.ok(
      isDeepStrictEqual(on, {
        push: { branches: ['main', 'sentinel/gate-1a-*'] },
        workflow_dispatch: DISPATCH,
      }),
      `${file} is triggered by a push to main or to a trial branch, or by a dispatch that names its commit, alone`,
    );
  },
};

/**
 * The dispatch of the push entry: the resolver of pipeline-after-merge.yml (job `test`) gives it the merge commit it
 * made with GITHUB_TOKEN, which starts no push run. One input, required: the commit the run must judge.
 */
const DISPATCH = {
  inputs: { sha: { description: 'The merge commit of main to judge', required: true, type: 'string' } },
};

/**
 * The step that follows the checkout in each job of the gate that has steps: a dispatched run judges main's head as it
 * is when the run starts, so it refuses unless that head is the commit the dispatch names. It reads the input through
 * its environment, and has no condition (a step of the plan job has none): it does nothing on another event. The
 * jobs are those of gate-run.yml, a called workflow, where `inputs` would be its own: it takes none, and reads the
 * commit the dispatch names from the event of the run, which no caller writes.
 */
export const DISPATCH_GUARD = {
  name: 'Refuse a dispatch for another commit',
  env: { DISPATCHED_SHA: '${{ github.event.inputs.sha }}' },
  run:
    'case "$GITHUB_EVENT_NAME" in\n' +
    '  workflow_dispatch) test "$GITHUB_REF" = refs/heads/main && test "$DISPATCHED_SHA" = "$GITHUB_SHA" && test "$(git rev-parse HEAD)" = "$GITHUB_SHA" ;;\n' +
    'esac\n',
};

/** What `gate-linux-plan` says of a commit that does not hold the commands of this gate (docs/design/journal/453.md). */
const DIVISION_GUARD = {
  name: 'Refuse a commit made before the gate divided its work',
  run: [
    'if [ ! -f tools/test-gate/hosted-work.json ]; then',
    "  echo '::error title=Take main into the branch::This commit was made before the gate divided its work: it has no tools/test-gate/hosted-work.json and does not know the commands of this gate. Merge main into the branch and push, and the gate judges the new head. Starting this run again judges the same commit again.'",
    '  exit 1',
    'fi',
    '',
  ].join('\n'),
};

/** The plan comes first of the jobs that run commands of the gate, so it says it, before it installs anything. */
function assertDivisionGuarded(doc: Workflow): void {
  const steps = doc.jobs['gate-linux-plan']?.steps ?? [];
  const at = steps.findIndex((step) => isDeepStrictEqual(step, DISPATCH_GUARD));
  assert.deepEqual(
    steps[at + 1],
    DIVISION_GUARD,
    'the plan job does not say to a commit from before the division to take main in',
  );
}

function assertDispatchGuarded(doc: Workflow, file: string): void {
  for (const [id, job] of Object.entries(doc.jobs)) {
    // The lanes and the proof are called workflows. The jobs that sign and the admission run no file of the judged commit.
    if (job.uses !== undefined || ['sign', RECORDS, 'gate-linux-admission'].includes(id)) continue;
    // Right after the provisioning of the runtime root, which follows the checkout (the rule of hosted admission).
    const at = job.steps.findIndex((step) => step.run === provision);
    assert.ok(at !== -1, `the job ${id} of ${file} does not provision its runtime root`);
    assert.ok(
      isDeepStrictEqual(job.steps[at + 1], DISPATCH_GUARD),
      `the job ${id} of ${file} does not refuse a dispatch for another commit after its checkout`,
    );
  }
}

/**
 * The runner images a job may name: each with its version. A label such as `ubuntu-latest` moves to another image
 * without a commit of this repository (docs.github.com, "GitHub-hosted runners": the `-latest` labels), and what a
 * job finds installed moves with it: on 26 November 2026 it gave Ubuntu 26.04 with bubblewrap to two workflows while
 * the third, on `ubuntu-24.04`, had none (docs/infrastructure.md, "Bubblewrap before the scrub"). A new image is a
 * line here.
 */
const RUNNER_IMAGES = ['ubuntu-24.04', 'macos-26'];
const MATRIX_KEY = /^\$\{\{\s*matrix\.([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}$/;

/**
 * The labels a job can run on: its `runs-on`, or what its matrix gives the one key it names, in the list of that key
 * and in every entry of `include` that sets it. An `include` that sets other keys adds no label.
 */
function runnerLabels(job: Workflow['jobs'][string]): unknown[] {
  const label = job['runs-on'];
  const key = typeof label === 'string' ? MATRIX_KEY.exec(label)?.[1] : undefined;
  if (key === undefined) return [label];
  const matrix = (job.strategy as { matrix?: Record<string, unknown> } | undefined)?.matrix ?? {};
  const listed = matrix[key] ?? [];
  const included = matrix['include'] ?? [];
  assert.ok(Array.isArray(listed) && Array.isArray(included), `matrix.${key} is not a list of labels`);
  const added = (included as unknown[]).flatMap((entry) =>
    typeof entry === 'object' && entry !== null && key in entry
      ? [(entry as Record<string, unknown>)[key]]
      : [],
  );
  assert.ok(listed.length + added.length > 0, `matrix.${key} is not a list of labels`);
  return [...listed, ...added];
}

function assertNamedImages(text: string, file?: string): void {
  for (const [id, job] of Object.entries(workflow(text).jobs)) {
    // A job that calls a reusable workflow has no runner of its own: the called file is judged as a workflow.
    if (job.uses !== undefined) continue;
    for (const label of runnerLabels(job)) {
      assert.ok(
        typeof label === 'string' &&
          (RUNNER_IMAGES.includes(label) ||
            (file === 'openai-image.yml' && id === 'image' && label === 'ubuntu-24.04-arm')),
        `job ${id} runs on ${JSON.stringify(label)}, not on an image named with its version`,
      );
    }
  }
}

/** A validator for assert.throws: an assertion of the rule whose first line is the refusal named. */
function refusedFor(refusal: RegExp): (error: unknown) => boolean {
  return (error) =>
    error instanceof assert.AssertionError && refusal.test(error.message.split('\n')[0] ?? '');
}

/** The file that holds the jobs of the gate, which each entry calls (docs/infrastructure.md, "The receipt of the gate"). */
export const GATE_RUN = 'gate-run.yml';

/** What the call job of an entry holds: the rights of the gate, and those the called file gives its job `sign`. */
const CALL_PERMISSIONS = { contents: 'read', actions: 'read', 'id-token': 'write', attestations: 'write' };

/** The two required checks, and the output of gate-run.yml each repeats. */
const VERDICTS: [string, string][] = [
  ['gate-linux', 'linux'],
  ['gate-macos', 'macos'],
];

/**
 * An entry of the gate: its triggers, the rights of the gate, one job that calls gate-run.yml and gives it nothing (no
 * input, no secret, no condition, no matrix), and one job per required check. A job of a called workflow reports as
 * `<caller job> / <job>` while the ruleset of main requires gate-linux and gate-macos, so each entry keeps a job of
 * each name. It always runs (a skipped required job counts as passed), reads the result the called file gives of its
 * verdict job through its environment, and is green for `success` alone: an output never set is empty, and red.
 */
function assertGateEntry(text: string, file: string): void {
  const doc = workflow(text);
  assert.ok(typeof doc.on === 'object' && !Array.isArray(doc.on), 'on is a mapping');
  const triggers = GATE_ENTRIES[file];
  assert.ok(triggers !== undefined, `${file} is not an entry of the gate`);
  triggers(doc.on, file);
  assert.deepEqual(
    doc.permissions,
    { contents: 'read', actions: 'read' },
    `the permissions of ${file} are not contents: read and actions: read`,
  );
  assert.ok(!text.includes('secrets.'), `${file} must not use a secret`);
  assert.ok(!text.includes('continue-on-error'), `${file} must not let a job or a step fail unseen`);
  assert.deepEqual(
    Object.keys(doc.jobs).sort(),
    ['gate', 'gate-linux', 'gate-macos'],
    `the jobs of ${file} are not the call of the gate and its two verdicts`,
  );
  const call = doc.jobs['gate'];
  assert.equal(call?.uses, GATE_RUN_CALL, `the job gate of ${file} does not call ${GATE_RUN}`);
  assert.equal(call?.name, 'gate', `the job gate of ${file} has another name`);
  assert.ok(
    call?.with === undefined && call?.secrets === undefined,
    `the job gate of ${file} gives ${GATE_RUN} an input or a secret`,
  );
  assert.ok(
    call?.if === undefined && call?.needs === undefined && call?.strategy === undefined,
    `the job gate of ${file} is conditional, waits for another job or is a matrix`,
  );
  assert.deepEqual(
    call?.permissions,
    CALL_PERMISSIONS,
    `the job gate of ${file} does not hold exactly the rights of the gate and of its receipt`,
  );
  for (const [id, output] of VERDICTS) {
    const job = doc.jobs[id];
    const repeats = `the job ${id} of ${file} does not repeat the ${output} verdict of the called gate`;
    assert.equal(job?.name, id, `the job ${id} has another name`);
    assert.equal(job?.needs, 'gate', `the job ${id} of ${file} does not wait for the called gate alone`);
    assert.equal(job?.if, '${{ always() }}', `the job ${id} of ${file} does not always run`);
    assert.equal(job?.permissions, undefined, `the job ${id} sets its own permissions`);
    assert.equal(job?.secrets, undefined, `the job ${id} receives secrets`);
    assert.equal(job?.strategy, undefined, `the job ${id} of ${file} is a matrix`);
    assert.equal(job?.['runs-on'], 'ubuntu-24.04', `the job ${id} of ${file} does not run on ubuntu-24.04`);
    assert.equal(job?.steps.length, 1, repeats);
    const [step] = job?.steps ?? [];
    assert.ok(step?.uses === undefined && step?.if === undefined && step?.with === undefined, repeats);
    assert.deepEqual(step?.env, { VERDICT: '${{ needs.gate.outputs.' + output + ' }}' }, repeats);
    assert.equal(step?.run, 'test "$VERDICT" = success', repeats);
  }
}

/** The action that signs the receipt (github.com/actions/attest, v4.2.2), and what the job `sign` gives it. */
const ATTEST = 'actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6';
const RECEIPT_FILE = '${{ runner.temp }}/gate-receipt.json';
const PREDICATE_FILE = '${{ runner.temp }}/gate-predicate.json';
export const RECEIPT_PREDICATE = 'https://github.com/cdeust/architect-os/gate-receipt/v2';

/**
 * The job `sign` of gate-run.yml: the only job with the identity token of the run. It needs the two verdict jobs and the
 * proof, runs unless the run is cancelled, and has two steps: one writes the receipt from what GitHub records of the run
 * (the results of the two verdict jobs and the head and base of the pull request, through its environment; the rest from
 * the variables of the runner) and from what the proof gives, and one attests it. The resolver merges nothing without the
 * receipt, so neither may fail unseen: a run without one is red at this job. No checkout, no artifact, no file of the
 * judged tree: a pull request decides nothing of what is signed but the results of the jobs this file runs.
 */
function assertSign(doc: Workflow, text: string): void {
  const sign = doc.jobs['sign'];
  assert.deepEqual(
    sign?.needs,
    ['gate-linux', 'gate-macos', 'gate-linux-proof'],
    'the job sign does not need the two verdict jobs and the proof',
  );
  assert.equal(
    sign?.if,
    '${{ !cancelled() }}',
    'the job sign does not run for every run that is not cancelled',
  );
  assert.equal(sign?.['runs-on'], 'ubuntu-24.04', 'the job sign does not run on ubuntu-24.04');
  // The bound of a signing service that does not answer, now that the attestation fails the job (journal 259): the
  // limit of the job, read from the text since the schema of a job keeps no time limit.
  assert.equal(
    (parse(text) as { jobs: Record<string, Record<string, unknown>> }).jobs['sign']?.['timeout-minutes'],
    10,
    'the job sign is not bounded to ten minutes',
  );
  assert.deepEqual(
    sign?.permissions,
    { 'id-token': 'write', attestations: 'write' },
    'the job sign does not hold exactly the identity token of the run and the right to record an attestation',
  );
  assert.equal(
    text.match(/\bid-token\b/g)?.length,
    2,
    'the identity token of the run is named outside the permissions of the two jobs that sign',
  );
  const steps = sign?.steps ?? [];
  assert.deepEqual(
    steps.map(({ name }) => name),
    ['Write the receipt', 'Attest the receipt'],
    'the job sign has other steps than the writing of the receipt and its attestation',
  );
  const [write, attest] = steps;
  assert.deepEqual(
    [attest?.id, attest?.['timeout-minutes']],
    [undefined, undefined],
    'the attestation has an id or a time limit of its own',
  );
  assert.ok(
    write?.uses === undefined && write?.if === undefined && attest?.if === undefined,
    'a step of the job sign is an action it does not name, or has a condition',
  );
  assert.deepEqual(
    write?.env,
    {
      PULL_REQUEST_HEAD: '${{ github.event.pull_request.head.sha }}',
      PULL_REQUEST_BASE: '${{ github.event.pull_request.base.ref }}',
      LINUX_RESULT: '${{ needs.gate-linux.result }}',
      MACOS_RESULT: '${{ needs.gate-macos.result }}',
      PROVED_COMMIT: '${{ needs.gate-linux-proof.outputs.commit }}',
      PROOF_JUDGE: '${{ needs.gate-linux-proof.outputs.judge }}',
      PROOF_RECORD: '${{ needs.gate-linux-proof.outputs.record }}',
      PROOF_RUN: '${{ needs.gate-linux-proof.outputs.run }}',
      PROOF_ATTEMPT: '${{ needs.gate-linux-proof.outputs.attempt }}',
      PROVED_SURFACE: '${{ needs.gate-linux-proof.outputs.surface }}',
    },
    'the receipt is not written from the results of the verdict jobs, the pull request and the proof',
  );
  assert.ok(
    (write?.run ?? '').startsWith(
      'python3 - "$RUNNER_TEMP/gate-receipt.json" "$RUNNER_TEMP/gate-predicate.json" <<\'RECEIPT\'\n',
    ),
    'the receipt is not written by the script of the job sign',
  );
  assert.equal(attest?.uses, ATTEST, 'the receipt is not attested by the pinned action');
  assert.equal(attest?.run, undefined, 'the attestation of the receipt runs a command');
  assert.deepEqual(
    attest?.with,
    {
      'subject-path': RECEIPT_FILE,
      'predicate-type': RECEIPT_PREDICATE,
      'predicate-path': PREDICATE_FILE,
      'create-storage-record': false,
    },
    'the attestation is not that of the receipt, as subject and as predicate, under its type',
  );
}

/** The job of gate-run.yml that signs the record of a proof. */
const RECORDS = 'gate-linux-record';
/** What each job of gate-run.yml that judges waits for: every job but `sign`. */
const WAITS: Record<string, string | string[] | undefined> = {
  'gate-linux': ['gate-linux-plan', 'gate-linux-units', 'gate-linux-admission'],
  // The units are the last stage of the mutants: their success is that of every stage before them.
  'gate-linux-admission': ['gate-linux-plan', 'gate-linux-cucumber', 'gate-linux-unit', 'gate-linux-proof'],
  'gate-linux-cucumber': 'gate-linux-plan',
  'gate-linux-evidence': ['gate-linux-plan', 'gate-linux-cucumber', 'gate-linux-first'],
  'gate-linux-first': 'gate-linux-plan',
  'gate-linux-lane': ['gate-linux-plan', 'gate-linux-evidence'],
  'gate-linux-plan': undefined,
  'gate-linux-proof': undefined,
  'gate-linux-unit': ['gate-linux-plan', 'gate-linux-evidence', 'gate-linux-units'],
  'gate-linux-units': ['gate-linux-plan', 'gate-linux-evidence', 'gate-linux-lane'],
  'gate-macos': undefined,
};
const JUDGING = Object.keys(WAITS);
const output = (job: string, name: string) => `needs.${job}.outputs.${name}`;
/** The artifacts of the three jobs that hand the others what to work from, by their numbers. */
const HANDED = ['gate-linux-plan', 'gate-linux-evidence', 'gate-linux-units'].map(
  (job) => `\${{ ${output(job, 'artifact')} }}`,
);
/** The jobs GitHub runs at once for an account of the plan Free, and those a run of the gate always leaves to others. */
const ACCOUNT_RUNNERS = 20;
const LEFT_TO_OTHERS = 2;
/** What the matrices of one run take together at most: the number the division is computed with (hosted-work.json). */
const GATE_RUNNERS = (
  JSON.parse(readFileSync(join(ROOT, 'tools/test-gate/hosted-work.json'), 'utf8')) as { runners: number }
).runners;
/** The divisions of the gate: the variable of each matrix, and the list it is, which the run itself derived. */
const DIVISIONS: Record<string, { variable: string; list: string; called?: Record<string, unknown> }> = {
  'gate-linux-cucumber': { variable: 'shard', list: output('gate-linux-plan', 'suite') },
  'gate-linux-first': {
    variable: 'part',
    list: output('gate-linux-plan', 'first'),
    called: { work: 'first', given: HANDED[0], left: 'first-run', minutes: 40 },
  },
  'gate-linux-lane': {
    variable: 'lane',
    list: output('gate-linux-plan', 'lanes'),
    called: {
      work: 'lane',
      given: HANDED.slice(0, 2).join(','),
      left: 'lanes/${{ matrix.lane }}',
      minutes: 50,
    },
  },
  'gate-linux-unit': {
    variable: 'unit',
    list: output('gate-linux-units', 'units'),
    called: { work: 'unit', given: HANDED.join(','), left: 'units/${{ matrix.unit }}', minutes: 135 },
  },
};
/** The limits of the jobs of gate-run.yml, in minutes, whose source is `jobLimits` of tools/test-gate/hosted-work.json. */
const LIMITS: Record<string, number> = {
  'gate-linux': 15,
  'gate-linux-admission': 5,
  'gate-linux-cucumber': 35,
  'gate-linux-evidence': 15,
  'gate-linux-plan': 10,
  'gate-linux-units': 15,
  'gate-macos': 60,
};
const ADMITTED = 'sh tools/runtime/gate-job.sh -- ';
const HOSTED = ADMITTED + 'node --import tsx tools/test-gate/src/hosted.ts ';
const CHOOSE = ADMITTED + 'sh tools/test-gate/fetch-ci-artifacts.sh ';
const FILES = ADMITTED + 'node tools/test-gate/report-files.mjs ';
const DOWNLOAD = /^actions\/download-artifact@/;
const UPLOAD = /^actions\/upload-artifact@/;

/**
 * The steps of a job after its installation, as the feature of the gate reads them: the command of a step, or
 * `download <what>` and `upload <what>` for the two actions.
 */
function work(job: Workflow['jobs'][string] | undefined): string[] {
  const all = job?.steps ?? [];
  const installed = all.findIndex(({ run }) => run === ADMITTED + 'npm ci --ignore-scripts');
  return all.slice(installed + 1).map(({ uses, run, with: given = {} }) => {
    if (DOWNLOAD.test(uses ?? '')) {
      // What a job works from goes where the gate reads it; what it chose waits for `place`.
      const chosen = given['artifact-ids'] === '${{ steps.producers.outputs.ids }}';
      assert.deepEqual(
        given,
        chosen
          ? {
              'artifact-ids': '${{ steps.producers.outputs.ids }}',
              path: '${{ steps.producers.outputs.path }}',
            }
          : {
              'artifact-ids': given['artifact-ids'],
              path: '${{ steps.tree.outputs.reports }}',
              'merge-multiple': true,
            },
        'a download that is not by the numbers of its artifacts, in the reports of the job',
      );
      return 'download ' + given['artifact-ids'];
    }
    if (UPLOAD.test(uses ?? '')) return 'upload ' + given['name'] + ' ' + given['path'];
    return run ?? '';
  });
}

/** The steps of the three jobs that hand the others what to work from, after their installation. */
function assertHandingJobs(doc: Workflow): void {
  const uploaded = (name: string, file: string) => [
    FILES + 'publish',
    `upload gate-${name}-linux-\${{ github.run_attempt }} \${{ steps.exports.outputs.reports }}/${file}`,
  ];
  const chosen = (asks: string) => [
    CHOOSE + asks,
    'download ${{ steps.producers.outputs.ids }}',
    FILES + 'place',
  ];
  const expected: Record<string, string[]> = {
    'gate-linux-plan': [HOSTED + 'plan', FILES + 'announce', ...uploaded('plan', 'mutation-plan.json')],
    'gate-linux-evidence': [
      FILES + 'publish',
      'download ' + HANDED[0],
      ...chosen('first'),
      HOSTED + 'evidence',
      ...uploaded('evidence', 'first-run.json'),
    ],
    'gate-linux-units': [
      FILES + 'publish',
      'download ' + HANDED.slice(0, 2).join(','),
      ...chosen('lanes'),
      HOSTED + 'units',
      FILES + 'announce',
      ...uploaded('units', 'mutant-units.json'),
    ],
  };
  const announced: Record<string, string[]> = {
    'gate-linux-plan': ['suite', 'first', 'lanes'],
    'gate-linux-units': ['units'],
  };
  for (const [id, commands] of Object.entries(expected)) {
    const job = doc.jobs[id];
    assert.equal(job?.if, undefined, `the job ${id} has a condition`);
    assert.equal(job?.['runs-on'], 'ubuntu-24.04', `the job ${id} does not run on ubuntu-24.04`);
    assert.deepEqual(work(job), commands, `the job ${id} does something else than its part`);
    for (const step of job?.steps ?? [])
      assert.equal(step.if, undefined, `a step of the job ${id} has a condition`);
    assert.deepEqual(
      job?.outputs,
      Object.fromEntries([
        ...(announced[id] ?? []).map((name) => [name, `\${{ steps.jobs.outputs.${name} }}`]),
        ['artifact', '${{ steps.upload.outputs.artifact-id }}'],
      ]),
      `the job ${id} does not output what its steps wrote`,
    );
    const named = (name: string) => (job?.steps ?? []).filter((step) => step.id === name);
    assert.deepEqual(
      named('jobs').map(({ run }) => run),
      id in announced ? [FILES + 'announce'] : [],
      `the step jobs of ${id} does not announce its lists`,
    );
    assert.equal(named('upload').length, 1, `the job ${id} has not one step upload`);
  }
}

/**
 * The most runners these jobs hold at the same time. Two jobs can run together unless one waits for the other, itself or
 * through a third; a matrix holds its `max-parallel`, and has no bound without one. A job that calls a workflow of this
 * repository holds what the jobs of that workflow hold together.
 */
function runnersAtOnce(
  jobs: Workflow['jobs'],
  counted: readonly string[],
  callee: (path: string) => string = (path) => readFileSync(join(ROOT, path), 'utf8'),
): number {
  const waits = (id: string): string[] =>
    [jobs[id]?.needs ?? []].flat().flatMap((earlier) => [earlier, ...waits(earlier)]);
  const before = new Map(counted.map((id) => [id, new Set(waits(id))]));
  const held = (id: string) => {
    const { uses, strategy } = jobs[id] ?? {};
    const copies =
      strategy === undefined ? 1 : ((strategy as { 'max-parallel'?: number })['max-parallel'] ?? Infinity);
    if (uses === undefined) return copies;
    assert.ok(uses.startsWith('./'), `the job ${id} calls a workflow whose runners cannot be counted`);
    const called = workflow(callee(uses)).jobs;
    return copies * runnersAtOnce(called, Object.keys(called), callee);
  };
  const most = ([id, ...rest]: readonly string[]): number =>
    id === undefined
      ? 0
      : Math.max(
          most(rest),
          held(id) + most(rest.filter((other) => !before.get(id)!.has(other) && !before.get(other)!.has(id))),
        );
  return most(counted);
}

/** A run of the gate never holds every runner of the account: the reviews and the other workflows share them. */
function assertRunners(doc: Workflow): void {
  assert.equal(
    runnersAtOnce(doc.jobs, Object.keys(DIVISIONS)),
    GATE_RUNNERS,
    'the matrices do not take the runners their plan counts on',
  );
  assert.ok(
    runnersAtOnce(doc.jobs, Object.keys(doc.jobs)) <= ACCOUNT_RUNNERS - LEFT_TO_OTHERS,
    'a run of the gate leaves no runner to the reviews',
  );
}

/** Each division is a matrix over a list the run derived, never a list of the workflow. */
function assertDivisions(doc: Workflow): void {
  for (const [id, { variable, list, called }] of Object.entries(DIVISIONS)) {
    const job = doc.jobs[id];
    const { 'max-parallel': _, ...strategy } = (job?.strategy ?? {}) as Record<string, unknown>;
    assert.deepEqual(
      strategy,
      { 'fail-fast': false, matrix: { [variable]: `\${{ fromJSON(${list}) }}` } },
      `the matrix of ${id} is not the list the run derived`,
    );
    assert.equal(job?.if, undefined, `the condition of ${id}`);
    if (called === undefined) continue;
    assert.equal(job?.uses, GATE_LANE_CALL, `the job ${id} does not call gate-lane.yml`);
    assert.deepEqual(
      job?.with,
      { ...called, number: `\${{ matrix.${variable} }}` },
      `the job ${id} does not give gate-lane.yml its part`,
    );
  }
  const shard = doc.jobs['gate-linux-cucumber']?.steps.find(({ run }) =>
    /cucumber-js --shard/.test(run ?? ''),
  );
  assert.equal(shard?.env?.['AOS_SHARD'], '${{ matrix.shard }}', 'a shard does not read its number');
  assert.equal(shard?.env?.['AOS_SHARDS'], '${{ strategy.job-total }}', 'a shard does not read their count');
  assert.ok(
    shard?.run?.includes('--shard "$AOS_SHARD/$AOS_SHARDS"'),
    'a shard plays another part of the suite',
  );
}

/**
 * The job that signs the record of a proof (docs/design/journal/430.md), whole: it runs when this run proved, reads the two
 * commits, and runs the script of the one that judges. A job that runs programs of the judged commit has no such right.
 */
function assertRecord(text: string): void {
  const jobs = (parse(text) as { jobs: Record<string, unknown> }).jobs;
  const proof = (output: string): string => `\${{ needs.gate-linux-proof.outputs.${output} }}`;
  const checkout = (name: string, more: Record<string, unknown>): Record<string, unknown> => ({
    name,
    uses: 'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
    with: { ...more, 'persist-credentials': false },
  });
  assert.deepEqual(
    jobs[RECORDS],
    {
      name: RECORDS,
      needs: 'gate-linux-proof',
      if: "${{ needs.gate-linux-proof.outputs.proved == 'true' }}",
      'runs-on': 'ubuntu-24.04',
      'timeout-minutes': 10,
      permissions: { contents: 'read', 'id-token': 'write', attestations: 'write' },
      steps: [
        checkout('Checkout the commit that was judged', { path: 'judged' }),
        checkout('Checkout the files that judged it', { ref: '${{ job.workflow_sha }}', path: 'judge' }),
        {
          name: 'Write the manifest and what its record says',
          env: {
            RECORD: proof('record'),
            COMMIT: proof('commit'),
            JUDGE: proof('judge'),
            PROOF_RUN: proof('run'),
            PROOF_ATTEMPT: proof('attempt'),
          },
          run: 'python3 -I judge/rattle/record.py sign judged "$RUNNER_TEMP/record"',
        },
        {
          name: 'Attest the record',
          uses: ATTEST,
          with: {
            'subject-path': '${{ runner.temp }}/record/manifest.json',
            'predicate-type': 'https://github.com/cdeust/architect-os/rattle-proof/v1',
            'predicate-path': '${{ runner.temp }}/record/predicate.json',
            'create-storage-record': false,
          },
        },
      ],
    },
    'the record of a proof is not signed as journal 430 decided it',
  );
}

/**
 * What gate-linux judges on: the job `gate-linux-admission` hands the results of its producers and the commit that was
 * proved to `.github/claude/admit.py`, which takes the decision proved in `rattle/gate_admission`. The whole job is
 * compared. It runs whatever the producers ended in, and checks out the commit of the file that defines it, main in
 * every run of the gate, so the judged tree brings neither the decision nor its reader.
 */
function assertAdmission(doc: Workflow): void {
  const { steps: list = [], ...job } = doc.jobs['gate-linux-admission'] ?? {};
  assert.deepEqual(
    job,
    {
      name: 'gate-linux-admission',
      needs: WAITS['gate-linux-admission'],
      if: '${{ always() }}',
      'runs-on': 'ubuntu-24.04',
      'timeout-minutes': LIMITS['gate-linux-admission'],
      outputs: { answer: '${{ steps.admission.outputs.answer }}' },
    },
    'the admission does not run on the results of the suite, the plan, the units and the proof',
  );
  const [checkout, decide, ...more] = list;
  assert.deepEqual(more, [], 'the admission has more than its two steps');
  assert.match(checkout?.uses ?? '', /^actions\/checkout@[0-9a-f]{40}$/, 'the admission checks nothing out');
  assert.deepEqual(
    checkout?.with,
    {
      ref: '${{ job.workflow_sha }}',
      'persist-credentials': false,
      'sparse-checkout': '/.github/claude/admit.py\n/.github/claude/decisions.py\n/rattle/tables/\n',
      'sparse-checkout-cone-mode': false,
    },
    'the admission does not read the decision at the commit of its own file',
  );
  assert.deepEqual(
    decide,
    {
      name: 'Decide on the results of the producers',
      id: 'admission',
      env: {
        SUITE_RESULT: '${{ needs.gate-linux-cucumber.result }}',
        PLAN_RESULT: '${{ needs.gate-linux-plan.result }}',
        LANES_RESULT: '${{ needs.gate-linux-unit.result }}',
        PROOF_RESULT: '${{ needs.gate-linux-proof.result }}',
        PROVED_COMMIT: '${{ needs.gate-linux-proof.outputs.commit }}',
      },
      run: 'python3 -I .github/claude/admit.py',
    },
    'the admission does not hand each result and the proved commit to the script that decides',
  );
}

/**
 * How long a step may wait for a server that answers no more, in minutes: three times the slowest one that ended, 165 s
 * for the packages of Ubuntu (run 51757184557, 286 jobs), and up to the next five minutes. The limit of a job is that of
 * its work (`jobLimits` of tools/test-gate/hosted-work.json), over two hours for a unit: one archive that answered no
 * more held a machine for six hours (run 51032414070).
 */
const WAITING_MINUTES = 10;
/** The commands of a step that install or download. An action of GitHub always asks a server something. */
const ASKS_A_SERVER =
  /\/install-host-packages\.sh\b|\/fetch-[\w-]+\.sh\b|\bnpm (?:ci|install)\b|\b(?:apt-get|curl|gh|wget) /;
const waitsForAServer = ({ uses, run }: z.infer<typeof StepSchema>): boolean =>
  uses !== undefined || ASKS_A_SERVER.test(run ?? '');

function assertWaitsBounded({ steps }: Workflow['jobs'][string]): void {
  for (const step of steps.filter(waitsForAServer))
    assert.equal(
      step['timeout-minutes'],
      WAITING_MINUTES,
      `the step "${step.name}" does not stop waiting for a server after ${WAITING_MINUTES} minutes`,
    );
}

function assertGate(text: string, file: string): void {
  if (file !== GATE_RUN) return assertGateEntry(text, file);
  const doc = workflow(text);
  // A called workflow, and nothing else: no input and no secret, so that nothing a caller writes reaches a job, and
  // the result of each verdict job as GitHub records it, which the entries repeat.
  assert.ok(typeof doc.on === 'object' && !Array.isArray(doc.on), 'on is a mapping');
  assert.ok(
    isDeepStrictEqual(Object.keys(doc.on), ['workflow_call']),
    `${file} is triggered by workflow_call alone`,
  );
  const called = doc.on['workflow_call'] as Record<string, unknown> | null;
  assert.ok(
    called !== null && isDeepStrictEqual(Object.keys(called), ['outputs']),
    `${file} takes an input or a secret from its caller`,
  );
  const outputs = called['outputs'] as Record<string, { value?: unknown }>;
  assert.ok(
    isDeepStrictEqual(
      Object.fromEntries(Object.entries(outputs).map(([name, output]) => [name, output.value])),
      Object.fromEntries(VERDICTS.map(([id, output]) => [output, '${{ jobs.' + id + '.result }}'])),
    ),
    `${file} does not give its caller the results of its two verdict jobs`,
  );
  assert.deepEqual(
    doc.permissions,
    { contents: 'read', actions: 'read' },
    `the permissions of ${file} are not contents: read and actions: read`,
  );
  assert.ok(!text.includes('secrets.'), `${file} must not use a secret`);
  assert.ok(!/\binputs\./.test(text.replace(/github\.event\.inputs\./g, '')), `${file} reads an input`);
  assert.deepEqual(
    Object.keys(doc.jobs).sort(),
    [...JUDGING, RECORDS, 'sign'].sort(),
    `the jobs of ${file} are not the jobs of the gate and the two jobs that sign`,
  );
  assertSign(doc, text);
  assertRecord(text);
  assert.ok(!text.includes('continue-on-error'), `${file} must not let a job or a step fail unseen`);
  for (const [id, needs] of Object.entries(WAITS))
    assert.deepEqual(doc.jobs[id]?.needs, needs, `the job ${id} waits for other jobs`);
  for (const [id, job] of Object.entries(doc.jobs))
    if (JUDGING.includes(id)) {
      assert.equal(job['timeout-minutes'], LIMITS[id], `the job ${id} has another time limit`);
      if (LIMITS[id]! > WAITING_MINUTES) assertWaitsBounded(job);
    }
  assertDispatchGuarded(doc, file);
  assertDivisionGuarded(doc);
  assertHandingJobs(doc);
  assertAdmission(doc);
  // No expression is written into a command: what a job announces reaches a step through its environment.
  for (const job of Object.values(doc.jobs))
    for (const { run } of job.steps)
      assert.ok(!(run ?? '').includes('${{'), `${file}: expression in a command`);
  assertRunners(doc);
  assertDivisions(doc);
  assert.deepEqual(
    doc.jobs['gate-linux-proof'],
    {
      name: 'gate-linux-proof',
      uses: './.github/workflows/gate-proof.yml',
      permissions: { contents: 'read', attestations: 'read' },
      steps: [],
    },
    'the proof is not a call of gate-proof.yml, with no condition',
  );
  assert.equal(doc.jobs['gate-linux']?.if, '${{ always() }}', 'the judge does not always run');
  const linuxSteps = doc.jobs['gate-linux']?.steps ?? [];
  assert.equal(linuxSteps[0]?.id, 'admission', 'the first step of the judge is not the admission');
  assert.equal(
    linuxSteps[0]?.name,
    'Require all producers',
    'the admission is not named Require all producers',
  );
  assert.deepEqual(
    linuxSteps[0]?.env,
    { ADMISSION: '${{ needs.gate-linux-admission.outputs.answer }}' },
    'the judge does not read the answer of the admission',
  );
  assert.equal(
    linuxSteps[0]?.run,
    'test "$ADMISSION" = admitted',
    'the judge does not require the answer of the admission to be admitted',
  );
  assert.equal(linuxSteps[0]?.if, undefined, 'the admission has a condition');
  // The judge derives the plan from its own checkout before it downloads, and judges on that plan alone.
  const commands = work(doc.jobs['gate-linux']);
  const parts = [
    HOSTED + 'plan',
    FILES + 'announce',
    CHOOSE + 'judge "$AOS_ANNOUNCED_UNITS"',
    'download ${{ steps.producers.outputs.ids }}',
    FILES + 'place',
  ];
  assert.deepEqual(
    commands.slice(0, parts.length),
    parts,
    'the judge does not derive the plan, then download by it',
  );
  const collect = linuxSteps.findIndex(({ run }) => /hosted\.ts collect/.test(run ?? ''));
  assert.equal(
    linuxSteps[collect]?.run,
    HOSTED +
      'collect "$AOS_ANNOUNCED_SUITE" "$AOS_ANNOUNCED_FIRST" "$AOS_ANNOUNCED_LANES" "$AOS_ANNOUNCED_UNITS"',
    'the judge does not collect against what the jobs before it announced',
  );
  const { AOS_GATE_CONTEXT_SHA: _, ...announced } = linuxSteps[collect]?.env ?? {};
  assert.deepEqual(
    announced,
    {
      AOS_ANNOUNCED_SUITE: `\${{ ${output('gate-linux-plan', 'suite')} }}`,
      AOS_ANNOUNCED_FIRST: `\${{ ${output('gate-linux-plan', 'first')} }}`,
      AOS_ANNOUNCED_LANES: `\${{ ${output('gate-linux-plan', 'lanes')} }}`,
      AOS_ANNOUNCED_UNITS: `\${{ ${output('gate-linux-units', 'units')} }}`,
    },
    'the judge does not read what was announced from the jobs that announced it',
  );
  const verdict = linuxSteps.findIndex((step) => step.name === 'Gate');
  assert.ok(0 < collect && collect < verdict, `${file}: order of the judge`);
  // The parts of the suite are counted by the plan this job derived.
  assert.equal(
    linuxSteps[verdict]?.env?.['AOS_CUCUMBER_SHARDS'],
    '${{ steps.jobs.outputs.suite }}',
    'the judge does not count the shards of its own plan',
  );
  for (const step of linuxSteps.slice(1, verdict + 1))
    assert.equal(step.if, undefined, 'a step of the judge has a condition');
  assert.equal(
    linuxSteps.filter(({ run }) => (run ?? '').startsWith(HOSTED)).length,
    2,
    'the judge runs hosted.ts for more than deriving and collecting',
  );
  assert.equal(
    linuxSteps.find(({ name }) => name === 'Upload reports')?.if,
    '$' + "{{ always() && steps.admission.outcome == 'success' && steps.exports.outcome == 'success' }}",
    'the reports are uploaded on another condition',
  );
  for (const [id, job] of Object.entries(doc.jobs)) {
    if (!['sign', RECORDS, 'gate-linux-proof'].includes(id))
      assert.equal(job.permissions, undefined, `the job ${id} sets its own permissions`);
    assert.equal(job.secrets, undefined, `the job ${id} receives secrets`);
    assert.equal(
      job.name,
      DIVISIONS[id] === undefined ? id : `${id}-\${{ matrix.${DIVISIONS[id].variable} }}`,
      `the job ${id} has another name`,
    );
  }
  for (const [id, step] of JUDGING.flatMap((name) =>
    (doc.jobs[name]?.steps ?? []).map((it) => [name, it] as const),
  )) {
    assert.ok(!('cache' in (step.with ?? {})), `${file} must not use a cache`);
    if (id !== 'gate-linux-admission' && step.uses?.startsWith('actions/checkout@') === true) {
      assert.equal(step.with?.['fetch-depth'], 2, 'checkout with fetch-depth: 2');
    }
  }
}

/** The inputs of gate-lane.yml, all required: what the job does, its number, and what it reads, leaves and may take. */
const PART_INPUTS = { work: 'string', number: 'number', given: 'string', left: 'string', minutes: 'number' };

export function assertGateLane(text: string): void {
  const doc = workflow(text);
  assert.deepEqual(
    doc.on,
    {
      workflow_call: {
        inputs: Object.fromEntries(
          Object.entries(PART_INPUTS).map(([name, type]) => [name, { type, required: true }]),
        ),
      },
    },
    'gate-lane.yml takes other inputs',
  );
  assert.deepEqual(
    doc.permissions,
    { contents: 'read', actions: 'read' },
    'the permissions of gate-lane.yml are not contents: read and actions: read',
  );
  assert.ok(
    !text.includes('secrets.') && !text.includes('github.token'),
    'gate-lane.yml must not use a secret',
  );
  assert.deepEqual(Object.keys(doc.jobs), ['work']);
  assertPinned(text, 'gate-lane.yml');
  assertNpmCiSafe(text);
  assertCheckoutWithoutCredentials(text);
  const job = doc.jobs['work']!;
  assert.equal(job.permissions, undefined, 'the job work sets its own permissions');
  assert.equal(job.secrets, undefined, 'the job work receives secrets');
  assert.equal(job.name, 'work');
  assert.equal(job.needs, undefined);
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.equal(
    job['timeout-minutes'],
    '${{ inputs.minutes }}',
    'the job work does not take the limit it is given',
  );
  assertWaitsBounded(job);
  for (const step of job.steps) {
    assert.ok(!('cache' in (step.with ?? {})));
    assert.ok(!(step.run ?? '').includes('${{'), 'gate-lane.yml: expression in a command');
    if (step.uses?.startsWith('actions/checkout@')) assert.equal(step.with?.['fetch-depth'], 2);
  }
  const guarded = '/usr/bin/python3 -I tools/test-gate/with-tree-lock.py';
  assert.deepEqual(
    work(job),
    [
      FILES + 'publish',
      'download ${{ inputs.given }}',
      [
        `${ADMITTED}${guarded} exec bash -e -o pipefail <<'ADMITTED'`,
        `${guarded} candidate npm exec --no -- tsc -b`,
        'node --import tsx tools/test-gate/src/hosted.ts "$AOS_WORK" "$AOS_NUMBER"',
        'if [ "$AOS_WORK" = first ]; then',
        `  ${guarded} candidate npm exec --no -- stryker run tools/test-gate/first-run.config.mjs`,
        'fi',
        'git rev-parse --verify HEAD > "$ARCHITECT_OS_RUN_DIR/reports/$AOS_LEFT/head"',
        'ADMITTED',
        '',
      ].join('\n'),
      FILES + 'publish',
      'upload gate-${{ inputs.work }}-linux-${{ github.run_attempt }}-${{ inputs.number }} ${{ steps.exports.outputs.reports }}/${{ inputs.left }}/',
    ],
    'the job work does something else than its part',
  );
  assert.deepEqual(
    job.steps.map((step) => step.if).filter((condition) => condition !== undefined),
    ["always() && steps.runtime.outcome == 'success'"],
    'a step of the job work has a condition',
  );
  const { AOS_GATE_CONTEXT_SHA: _, ...given } =
    job.steps.find(({ run }) => /hosted\.ts/.test(run ?? ''))?.env ?? {};
  assert.deepEqual(
    given,
    {
      AOS_WORK: '${{ inputs.work }}',
      AOS_NUMBER: '${{ inputs.number }}',
      AOS_LEFT: '${{ inputs.left }}',
    },
    'the job work does not read its part from its inputs',
  );
}

Then('it satisfies the native lane workflow rules', function () {
  assertGateLane(text(this));
});

/** The parts of gate-lane.yml a fault below edits: the inputs of its call, and its job. */
type Lane = {
  on: { workflow_call: { inputs: Record<string, Record<string, unknown>> } };
  jobs: { work: { 'timeout-minutes'?: unknown; steps: { name: string; run?: string; if?: string }[] } };
};
const DOES = 'Do this part of the work';
const stepNamed = ({ jobs }: Lane, name: string) => jobs.work.steps.find((step) => step.name === name)!;

/** Each fault of a copy of gate-lane.yml, by the name the scenario gives it, and the edit that makes it. */
const LANE_FAULTS: Record<string, (doc: Lane) => void> = {
  'one more input': ({ on }) => {
    on.workflow_call.inputs['scope'] = { type: 'string', required: false, default: 'diff' };
  },
  'a number its caller may omit': ({ on }) => {
    on.workflow_call.inputs['number']!['required'] = false;
  },
  'a number that is a text': ({ on }) => {
    on.workflow_call.inputs['number']!['type'] = 'string';
  },
  'its work done twice': ({ jobs }) => {
    jobs.work.steps.push({ ...jobs.work.steps.find(({ name }) => name === DOES)! });
  },
  'no download of what it works from': ({ jobs }) => {
    jobs.work.steps = jobs.work.steps.filter(({ name }) => name !== 'Download what this job works from');
  },
  'no time limit': ({ jobs }) => {
    delete jobs.work['timeout-minutes'];
  },
  'a limit of its own': ({ jobs }) => {
    jobs.work['timeout-minutes'] = 360;
  },
  'a condition on its work': (doc) => {
    stepNamed(doc, DOES).if = "github.event_name == 'push'";
  },
  'no commit in what it leaves': (doc) => {
    const step = stepNamed(doc, DOES);
    step.run = step.run!.replace(/^git rev-parse .+\n/m, '');
  },
};

Then(
  'a copy of gate-lane.yml with {string} is refused by the rules of the native lane',
  function (fault: string) {
    const original = text(this);
    assertGateLane(original);
    const doc = parse(original) as Lane;
    const edit = LANE_FAULTS[fault];
    assert.ok(edit !== undefined, 'no such fault: ' + fault);
    edit(doc);
    const broken = stringify(doc);
    assert.notEqual(broken, stringify(parse(original)));
    assert.throws(() => assertGateLane(broken), assert.AssertionError);
  },
);

/** Holds `yaml` to the rules of the file that this scenario reads. */
const assertRules = (world: Parameters<typeof stored>[0], yaml: string): void =>
  file(world) === 'gate-lane.yml' ? assertGateLane(yaml) : assertGate(yaml, file(world));

Then(
  'the steps of its job {string} that wait for a server are, each with a limit of {int} minutes:',
  function (id: string, minutes: number, steps: DataTable) {
    assertRules(this, text(this));
    const { steps: all } = workflow(text(this)).jobs[id]!;
    assert.deepEqual(
      all.filter((step) => step['timeout-minutes'] !== undefined).map((step) => step.name),
      steps.raw().flat(),
    );
    assert.ok(all.every((step) => [undefined, minutes].includes(step['timeout-minutes'] as number)));
  },
);

Then('a copy where one of them has no limit, or waits for an hour, is refused', function () {
  const parts = text(this).split(/(?<=\n)(?= {8}timeout-minutes: )/);
  assert.ok(parts.length > 1);
  for (const at of parts.slice(1).keys())
    for (const limit of ['', '        timeout-minutes: 60\n']) {
      const broken = parts.map((part, n) =>
        n === at + 1 ? part.replace(/^ {8}timeout-minutes: \d+\n/, limit) : part,
      );
      assert.throws(
        () => assertRules(this, broken.join('')),
        refusedFor(/^the step ".+" does not stop waiting for a server after 10 minutes$/),
      );
    }
});

/** The environment that holds the test key of T-04R, and its one secret (docs/infrastructure.md, Secrets broker). */
/** A workflow that may ask GitHub for the identity token of a run. */
const ASKS_IDENTITY = /\bid-token\b/;

/** A federation rule or identity provider identifier, regardless of provider prefix. */
const RULE_IDENTIFIER =
  /\b[A-Z][A-Z_]*(?:FEDERATION_RULE|IDENTITY_PROVIDER|ORGANIZATION|SERVICE_ACCOUNT|WORKSPACE)_ID\b/g;

/** What exchanges an identity token or names an identifier of a federation rule. */
const EXCHANGES = new RegExp(
  `ACTIONS_ID_TOKEN_REQUEST|${RULE_IDENTIFIER.source}|/oauth/token|anthropic_federation_rule_id`,
);

/**
 * The four identifiers of the owner's rule. They give no access by themselves, but the log of a run is public and
 * GitHub prints the environment of a step: the secret store is where a value is masked (platform-v3-srt.md, §2).
 */
const RULE_IDENTIFIERS = [
  'secrets.ANTHROPIC_FEDERATION_RULE_ID',
  'secrets.ANTHROPIC_ORGANIZATION_ID',
  'secrets.ANTHROPIC_SERVICE_ACCOUNT_ID',
  'secrets.ANTHROPIC_WORKSPACE_ID',
];

/** A GitHub expression, and what is between its braces. */
const EXPRESSION = /\$\{\{(.*?)\}\}/g;

/**
 * broker-live.yml: the only workflow that reaches the real upstream. It stores no credential: it exchanges the
 * identity token of its run (`id-token: write`, the only permission beside `contents: read`) for a short-lived access
 * token. It runs on main only (push, schedule, dispatch; never a pull request) and names no environment: the owner's
 * rule accepts the subject of a run on refs/heads/main, and an environment would change that subject. Its expressions
 * are the four identifiers of the rule, once each, in the environment of a step and never in a command: any other
 * expression (a repository variable, which the log prints; another secret; another context) is refused.
 */
function assertLive(text: string): void {
  const doc = workflow(text);
  assert.ok(typeof doc.on === 'object' && !Array.isArray(doc.on), 'on is a mapping');
  for (const trigger of Object.keys(doc.on)) {
    assert.ok(['push', 'schedule', 'workflow_dispatch'].includes(trigger), `trigger refused: ${trigger}`);
  }
  assert.deepEqual((doc.on['push'] as { branches?: unknown } | undefined)?.branches, ['main']);
  assert.deepEqual(doc.permissions, { contents: 'read', 'id-token': 'write' });
  assert.deepEqual(Object.keys(doc.jobs), ['broker-live']);
  const job = doc.jobs['broker-live'];
  assert.equal(job?.environment, undefined, 'an environment changes the subject of the identity token');
  assert.equal(job?.if, "github.ref == 'refs/heads/main'");
  const expressions = [...text.matchAll(EXPRESSION)].map((match) => (match[1] ?? '').trim());
  assert.deepEqual(
    expressions.sort(),
    RULE_IDENTIFIERS,
    'the expressions are the four identifiers of the rule',
  );
  assert.ok(
    !/\b(secrets|vars)\b/.test(text.replace(EXPRESSION, '')),
    'a secret or a variable outside an expression',
  );
  for (const step of job?.steps ?? []) {
    assert.ok(!/\bset -[a-z]*x|\bxtrace\b/.test(step.run ?? ''), 'a traced run line would print a token');
    assert.ok(!(step.run ?? '').includes('${{'), 'an expression in a command is printed with the command');
  }
}

Given('the committed workflow {string}', function (name: string) {
  const path = `.github/workflows/${name}`;
  this.state['workflow'] = { path, text: readFileSync(join(ROOT, path), 'utf8') } satisfies Loaded;
});

const text = (world: Parameters<typeof stored>[0]): string => stored<Loaded>(world, 'workflow').text;

/** The file name of the loaded workflow: what tells one entry of the gate from the other. */
const file = (world: Parameters<typeof stored>[0]): string =>
  basename(stored<Loaded>(world, 'workflow').path);

Then('every action it uses is pinned by a commit SHA', function () {
  assertPinned(text(this), file(this));
});

Then('every npm ci in it has --ignore-scripts', function () {
  assertNpmCiSafe(text(this));
});

Then('every checkout in it has persist-credentials false', function () {
  assertCheckoutWithoutCredentials(text(this));
});

Then('the ARM64 image job has read access alone and tests the guest before exporting it', function () {
  const raw = text(this);
  const spec = parse(raw);
  assert.deepEqual(spec.on, { workflow_dispatch: null });
  assert.deepEqual(spec.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(spec.jobs), ['image']);
  const job = spec.jobs.image;
  assert.deepEqual(Object.keys(job).sort(), ['if', 'runs-on', 'steps', 'timeout-minutes']);
  assert.equal(job.if, "github.repository == 'cdeust/architect-os' && github.ref == 'refs/heads/main'");
  assert.equal(job['runs-on'], 'ubuntu-24.04-arm');
  assert(!/secrets\b|github\.token|id-token|continue-on-error/.test(raw));
  assert.equal(job.steps.length, 4);
  const [checkout, unit, build, publish] = job.steps;
  assert.match(checkout.uses, /^actions\/checkout@/);
  assert.equal(checkout.with['sparse-checkout'], 'packages/sandbox/docker');
  assert.equal(unit.run, 'python3 -IB packages/sandbox/docker/portable_test.py');
  assert.equal(build.run, 'python3 -IB packages/sandbox/docker/build-image.py');
  assert.equal(unit.if, undefined);
  assert.equal(build.if, undefined);
  assert.equal(publish.if, undefined);
  assert.match(publish.uses, /^actions\/upload-artifact@/);
  assert.equal(publish.with.path, '${{ runner.temp }}/openai-image/');
  assert.equal(publish.with['if-no-files-found'], 'error');
});

/** Every file of the directory, found and not listed: a new workflow is judged without a row anywhere. */
function assertEveryFileNamesItsImages(files: { file: string; text: string }[]): void {
  assert.ok(files.length > 0, 'no workflow file');
  for (const { file, text } of files) {
    try {
      assertNamedImages(text, file);
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
}

Then('every job of every workflow file runs on an image named with its version', function () {
  assertEveryFileNamesItsImages(workflowFiles());
});

Then('a new workflow file whose job runs on ubuntu-latest is refused by its name', function () {
  const added = {
    file: 'eleventh.yml',
    text: 'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps: []\n',
  };
  assert.throws(
    () => assertEveryFileNamesItsImages([...workflowFiles(), added]),
    /^Error: eleventh\.yml: job a runs on "ubuntu-latest", not on an image named with its version/,
  );
});

Then('a copy of the workflow whose matrix includes a key that is not its runner is accepted', function () {
  const copy = text(this).replace(/^( {8}os: \[.+\])$/m, '$1\n        include:\n          - artifact: bench');
  assert.notEqual(copy, text(this));
  assertNamedImages(copy);
});

/** Each replaces the first runner of the workflow, or the list of its matrix. */
const IMAGE_BREAKS: Record<string, (yaml: string) => string> = {
  'on ubuntu-latest': (yaml) => yaml.replace(/^( {4}runs-on: ).+$/m, '$1ubuntu-latest'),
  'on macos-latest': (yaml) => yaml.replace(/^( {4}runs-on: ).+$/m, '$1macos-latest'),
  'on an image this repository does not name': (yaml) =>
    yaml.replace(/^( {4}runs-on: ).+$/m, '$1ubuntu-22.04'),
  'on a label taken from an input': (yaml) => yaml.replace(/^( {4}runs-on: ).+$/m, '$1${{ inputs.runner }}'),
  'on a list of labels': (yaml) => yaml.replace(/^( {4}runs-on: ).+$/m, '$1[self-hosted, linux]'),
  'without a runner': (yaml) => yaml.replace(/^ {4}runs-on: .+\n/m, ''),
  'with a floating label in its matrix': (yaml) =>
    yaml.replace(/^( {8}os: )\[.+\]$/m, '$1[ubuntu-24.04, macos-latest]'),
  'with a label added by the include of its matrix': (yaml) =>
    yaml.replace(/^( {8}os: \[.+\])$/m, '$1\n        include:\n          - os: ubuntu-latest'),
};

Then('a copy of the workflow whose job runs {} is rejected', function (kind: string) {
  const breakIt = IMAGE_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken workflow named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  assert.throws(() => assertNamedImages(broken), /not on an image named with its version/);
});

Then('it satisfies the gate workflow rules', function () {
  assertGate(text(this), file(this));
});

Then('Gate jobs reject explicit secrets and permissions', function () {
  const original = text(this);
  const entry = file(this);
  const verify = entry === 'gate-lane.yml' ? assertGateLane : (source: string) => assertGate(source, entry);
  for (const [setting, refusal] of [
    ['secrets: inherit', /^the job \S+ receives secrets$/],
    ['permissions: write-all', /^the job \S+ sets its own permissions$/],
  ] as const) {
    const edited = original.replace(/^(    name: .+)$/m, '$1\n    ' + setting);
    assert.notEqual(edited, original);
    assert.throws(() => verify(edited), refusedFor(refusal));
  }
});

type Edit = [from: string | RegExp, to: string, refusal: RegExp];
const ADMISSION_NEEDS = 'needs: [gate-linux-plan, gate-linux-cucumber, gate-linux-unit, gate-linux-proof]';
const ADMISSION_WAITS = /^the job gate-linux-admission waits for other jobs$/;
const ON_THE_RESULTS =
  /^the admission does not run on the results of the suite, the plan, the units and the proof$/;
const AT_ITS_OWN_COMMIT = /^the admission does not read the decision at the commit of its own file$/;
const TO_THE_SCRIPT =
  /^the admission does not hand each result and the proved commit to the script that decides$/;
const UNTOLD_TREE = /^the plan job does not say to a commit from before the division to take main in$/;
/** Each edit of gate-run.yml that starts, skips or judges another division than the plan derives, and its refusal. */
const DIVISION_FAULTS: Edit[] = [
  [
    'lane: ${{ fromJSON(needs.gate-linux-plan.outputs.lanes) }}',
    'lane: [1, 2, 3]',
    /^the matrix of gate-linux-lane is not the list the run derived$/,
  ],
  [
    'shard: ${{ fromJSON(needs.gate-linux-plan.outputs.suite) }}',
    'shard: [1, 2]',
    /^the matrix of gate-linux-cucumber is not the list the run derived$/,
  ],
  [
    'part: ${{ fromJSON(needs.gate-linux-plan.outputs.first) }}',
    "part: ${{ fromJSON('[1]') }}",
    /^the matrix of gate-linux-first is not the list the run derived$/,
  ],
  [
    'unit: ${{ fromJSON(needs.gate-linux-units.outputs.units) }}',
    'unit: ${{ fromJSON(needs.gate-linux-plan.outputs.lanes) }}',
    /^the matrix of gate-linux-unit is not the list the run derived$/,
  ],
  [
    '    name: gate-linux-unit-${{ matrix.unit }}\n',
    "    name: gate-linux-unit-${{ matrix.unit }}\n    if: github.event_name == 'push'\n",
    /^the condition of gate-linux-unit$/,
  ],
  [
    '      max-parallel: 16\n      matrix:\n        lane:',
    '      matrix:\n        lane:',
    /^the matrices do not take the runners their plan counts on$/,
  ],
  [
    '      max-parallel: 16\n      matrix:\n        unit:',
    '      max-parallel: 20\n      matrix:\n        unit:',
    /^the matrices do not take the runners their plan counts on$/,
  ],
  [
    '      max-parallel: 8\n      matrix:\n        part:',
    '      max-parallel: 16\n      matrix:\n        part:',
    /^the matrices do not take the runners their plan counts on$/,
  ],
  ['AOS_SHARDS: ${{ strategy.job-total }}', "AOS_SHARDS: '2'", /^a shard does not read their count$/],
  ['--shard "$AOS_SHARD/$AOS_SHARDS"', '--shard "$AOS_SHARD/2"', /^a shard plays another part of the suite$/],
  [
    '    needs: [gate-linux-plan, gate-linux-evidence]\n',
    '    needs: gate-linux-plan\n',
    /^the job gate-linux-lane waits for other jobs$/,
  ],
  [
    'needs: [gate-linux-plan, gate-linux-units, gate-linux-admission]',
    'needs: [gate-linux-plan, gate-linux-units]',
    /^the job gate-linux waits for other jobs$/,
  ],
  [ADMISSION_NEEDS, ADMISSION_NEEDS.replace('gate-linux-cucumber, ', ''), ADMISSION_WAITS],
  [ADMISSION_NEEDS, ADMISSION_NEEDS.replace('gate-linux-unit, ', 'gate-linux-lane, '), ADMISSION_WAITS],
  [ADMISSION_NEEDS, ADMISSION_NEEDS.replace(', gate-linux-proof', ''), ADMISSION_WAITS],
  ['answer: ${{ steps.admission.outputs.answer }}', 'answer: admitted', ON_THE_RESULTS],
  [
    '    name: gate-linux-admission\n',
    '    name: gate-linux-admission\n    environment: claude-bot\n',
    ON_THE_RESULTS,
  ],
  ['    if: ${{ always() }}', "    if: ${{ needs.gate-linux-plan.result == 'success' }}", ON_THE_RESULTS],
  // The checkout of the admission: the one of the job that signs the record of a proof names a folder.
  ...['', '          ref: ${{ github.sha }}\n'].map((to): Edit => [
    /^ {10}ref: \$\{\{ job\.workflow_sha \}\}\n(?! {10}path:)/m,
    to,
    AT_ITS_OWN_COMMIT,
  ]),
  ['            /rattle/tables/\n', '            /rattle/\n', AT_ITS_OWN_COMMIT],
  ...['SUITE_RESULT', 'PLAN_RESULT', 'LANES_RESULT', 'PROOF_RESULT'].map((name): Edit => [
    new RegExp(name + ': \\$\\{\\{ needs\\.[a-z-]+\\.result \\}\\}'),
    name + ': success',
    TO_THE_SCRIPT,
  ]),
  // The looks can succeed where the units after them failed.
  [
    'LANES_RESULT: ${{ needs.gate-linux-unit.result }}',
    'LANES_RESULT: ${{ needs.gate-linux-lane.result }}',
    TO_THE_SCRIPT,
  ],
  [
    'PROVED_COMMIT: ${{ needs.gate-linux-proof.outputs.commit }}',
    'PROVED_COMMIT: ${{ github.sha }}',
    TO_THE_SCRIPT,
  ],
  ['run: python3 -I .github/claude/admit.py', 'run: python3 .github/claude/admit.py', TO_THE_SCRIPT],
  [
    'run: python3 -I .github/claude/admit.py',
    'run: echo "answer=admitted" >> "$GITHUB_OUTPUT"',
    TO_THE_SCRIPT,
  ],
  [
    '        run: python3 -I .github/claude/admit.py\n',
    "        run: python3 -I .github/claude/admit.py\n      - run: 'true'\n",
    /^the admission has more than its two steps$/,
  ],
  [
    'ADMISSION: ${{ needs.gate-linux-admission.outputs.answer }}',
    'ADMISSION: admitted',
    /^the judge does not read the answer of the admission$/,
  ],
  [
    'test "$ADMISSION" = admitted',
    'test "$ADMISSION" != refused',
    /^the judge does not require the answer of the admission to be admitted$/,
  ],
  [
    '      - name: Require all producers\n',
    '      - name: Require all producers\n        continue-on-error: true\n',
    / must not let a job or a step fail unseen$/,
  ],
  [
    '    name: gate-linux-proof\n',
    "    name: gate-linux-proof\n    if: github.event_name == 'push'\n",
    /^the proof is not a call of gate-proof.yml, with no condition$/,
  ],
  [
    'uses: ./.github/workflows/gate-proof.yml',
    'uses: ./.github/workflows/gate-lane.yml',
    /^the proof is not a call of gate-proof.yml, with no condition$/,
  ],
  [
    '"$AOS_ANNOUNCED_LANES" "$AOS_ANNOUNCED_UNITS"',
    '"$AOS_ANNOUNCED_LANES" "[]"',
    /^the judge does not collect/,
  ],
  [
    '"$AOS_ANNOUNCED_LANES" "$AOS_ANNOUNCED_UNITS"',
    '"${{ needs.gate-linux-plan.outputs.lanes }}" "$AOS_ANNOUNCED_UNITS"',
    /: expression in a command$/,
  ],
  [
    'AOS_ANNOUNCED_LANES: ${{ needs.gate-linux-plan.outputs.lanes }}',
    "AOS_ANNOUNCED_LANES: '[1]'",
    /^the judge does not read what was announced from the jobs/,
  ],
  [
    'AOS_CUCUMBER_SHARDS: ${{ steps.jobs.outputs.suite }}',
    'AOS_CUCUMBER_SHARDS: ${{ needs.gate-linux-plan.outputs.suite }}',
    /^the judge does not count the shards of its own plan$/,
  ],
  [
    '      lanes: ${{ steps.jobs.outputs.lanes }}',
    "      lanes: '[1]'",
    /^the job gate-linux-plan does not output what its steps wrote$/,
  ],
  [
    'node tools/test-gate/report-files.mjs announce',
    'echo "lanes=[1]" >> "$GITHUB_OUTPUT"',
    /^the job gate-linux-plan does something else than its part$/,
  ],
  [
    '          if [ ! -f tools/test-gate/hosted-work.json ]; then\n',
    '          if false; then\n',
    UNTOLD_TREE,
  ],
  [
    '      - name: Refuse a commit made before the gate divided its work\n',
    "      - name: Refuse a commit made before the gate divided its work\n        if: github.event_name == 'push'\n",
    UNTOLD_TREE,
  ],
  [
    'fetch-ci-artifacts.sh first',
    'fetch-ci-artifacts.sh lanes',
    /^the job gate-linux-evidence does something else than its part$/,
  ],
  [
    'gate-linux-admission]\n    if: ${{ always() }}',
    'gate-linux-admission]\n    if: ${{ success() }}',
    /^the judge does not always run$/,
  ],
  [
    '    name: gate-linux-plan\n',
    '    name: gate-linux-plan\n    continue-on-error: true\n',
    / must not let a job or a step fail unseen$/,
  ],
  [
    '    name: gate-linux-plan\n',
    "    name: gate-linux-plan\n    if: github.event_name == 'push'\n",
    /^the job gate-linux-plan has a condition$/,
  ],
  [
    '      minutes: 135\n',
    '      minutes: 360\n',
    /^the job gate-linux-unit does not give gate-lane.yml its part$/,
  ],
  ['    timeout-minutes: 35\n', '', /^the job gate-linux-cucumber has another time limit$/],
];

Then('a gate workflow that starts or judges lanes outside the plan it derives is rejected', function () {
  const original = text(this);
  const file = stored<Loaded>(this, 'workflow').path.split('/').at(-1) as string;
  assertGate(original, file);
  // Each edit is refused for its own reason: an edit refused for another reason proves nothing of the rule it breaks.
  for (const [from, to, refusal] of DIVISION_FAULTS) {
    const edited = original.replace(from, () => to);
    assert.notEqual(edited, original, String(from));
    assert.throws(() => assertGate(edited, file), refusedFor(refusal), `${from} -> ${to}`);
  }
  // The judge that derives its plan after it chose what to download would read what a producer announced.
  const from = original.indexOf('      - name: Derive the plan again from this checkout');
  const derive = original.slice(from, original.indexOf('      - name: Choose the reports of every producer'));
  assert.ok(derive.includes(HOSTED + 'plan'));
  const after = '      - name: Bind the Gate plan';
  const moved = original.replace(derive, '').replace(after, () => derive + after);
  assert.throws(
    () => assertGate(moved, file),
    refusedFor(/^the judge does not derive the plan, then download by it$/),
  );
});

Then(
  'its Linux judge, told {string} by the admission, exits {string}',
  function (answer: string, outcome: string) {
    const step = workflow(text(this)).jobs['gate-linux']?.steps[0];
    assert.equal(step?.id, 'admission');
    const result = spawnSync('/bin/sh', ['-e', '-c', step?.run as string], {
      env: { PATH: '/usr/bin:/bin', ADMISSION: answer },
      encoding: 'utf8',
    });
    assert.equal(result.status === 0 ? 'green' : 'red', outcome, result.stderr);
  },
);

Then('it satisfies the live workflow rules', function () {
  assertLive(text(this));
});

const LIVE_BREAKS: Record<string, (yaml: string) => string> = {
  'triggered by pull_request': (yaml) => yaml.replace(/^on:\n/m, 'on:\n  pull_request:\n'),
  'pushed from another branch': (yaml) => yaml.replace('      - main\n', '      - main\n      - feat/x\n'),
  'with an environment': (yaml) =>
    yaml.replace('    runs-on: ubuntu-24.04\n', '    runs-on: ubuntu-24.04\n    environment: broker-live\n'),
  'without its main-only condition': (yaml) => yaml.replace("    if: github.ref == 'refs/heads/main'\n", ''),
  'with broader permissions': (yaml) => yaml.replace('  contents: read\n', '  contents: write\n'),
  'with one more permission': (yaml) =>
    yaml.replace('  id-token: write\n', '  id-token: write\n  actions: read\n'),
  'with a stored secret': (yaml) =>
    yaml.replace(
      'run: ./aos -- npm run broker:live',
      () => 'run: echo "${{ secrets.ANTHROPIC_TEST_KEY }}" && ./aos -- npm run broker:live',
    ),
  'with a traced run line': (yaml) =>
    yaml.replace('          set -euo pipefail\n', '          set -euxo pipefail\n'),
  'with an identifier read from a repository variable': (yaml) =>
    yaml.replace('${{ secrets.ANTHROPIC_WORKSPACE_ID }}', () => '${{ vars.ANTHROPIC_WORKSPACE_ID }}'),
  'with an identifier written into a command': (yaml) =>
    yaml
      .replace('          WORKSPACE_ID: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}\n', '')
      .replace(
        '--arg workspace "$WORKSPACE_ID"',
        () => '--arg workspace "${{ secrets.ANTHROPIC_WORKSPACE_ID }}"',
      ),
  'with another context in an expression': (yaml) =>
    yaml.replace(
      '          WORKSPACE_ID: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}\n',
      () =>
        '          WORKSPACE_ID: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}\n          ACTOR: ${{ github.actor }}\n',
    ),
  'with an identifier named twice': (yaml) =>
    yaml.replace(
      '          WORKSPACE_ID: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}\n',
      () =>
        '          WORKSPACE_ID: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}\n          COPY: ${{ secrets.ANTHROPIC_WORKSPACE_ID }}\n',
    ),
};

Then('a live workflow {} is rejected', function (kind: string) {
  const breakIt = LIVE_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken live workflow named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  assert.throws(() => assertLive(broken));
});

const workflowFiles = (): { file: string; text: string }[] => {
  const dir = join(ROOT, '.github/workflows');
  return readdirSync(dir).map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));
};

Then('the workflows that ask for the identity token of a run are exactly:', function (table: DataTable) {
  const asking = workflowFiles()
    .filter(({ text }) => ASKS_IDENTITY.test(text))
    .map(({ file }) => file);
  assert.deepEqual(asking.sort(), table.raw().flat().sort());
});

/**
 * Every workflow file that names a rule or exchanges an identity token, with the identifiers it names, read in
 * the directory: a file outside the table, or one that names another identifier, fails the comparison.
 */
Then(
  'the workflows that name a rule or exchange an identity token use exactly these identifiers:',
  function (table: DataTable) {
    const exchanging = Object.fromEntries(
      workflowFiles()
        .filter(({ text }) => EXCHANGES.test(text))
        .map(({ file, text }) => [file, [...new Set(text.match(RULE_IDENTIFIER) ?? [])].sort().join(' ')]),
    );
    assert.deepEqual(exchanging, Object.fromEntries(table.raw().map(([file, names]) => [file, names])));
  },
);

Then('a line that exchanges an identity token or names the rule is seen: {}', function (line: string) {
  assert.equal(EXCHANGES.test(line), true);
});

Then('a line that does neither is not seen: {}', function (line: string) {
  assert.equal(EXCHANGES.test(line), false);
});

Then('a workflow with an unpinned action is rejected', function () {
  const broken = text(this).replace(/(actions\/checkout)@[0-9a-f]{40}/, '$1@v6');
  assert.notEqual(broken, text(this));
  assert.throws(() => assertPinned(broken, file(this)));
});

Then('a workflow with an npm ci without --ignore-scripts is rejected', function () {
  const broken = text(this).replace('npm ci --ignore-scripts', 'npm ci');
  assert.notEqual(broken, text(this));
  assert.throws(() => assertNpmCiSafe(broken));
});

Then('a workflow with a checkout that keeps its credentials is rejected', function () {
  const broken = text(this).replace('persist-credentials: false', 'persist-credentials: true');
  assert.notEqual(broken, text(this));
  assert.throws(() => assertCheckoutWithoutCredentials(broken));
});

Then('a gate workflow triggered by pull_request_target is rejected', function () {
  const broken = text(this).replace(/^ {2}pull_request:$/m, '  pull_request_target:');
  assert.notEqual(broken, text(this));
  assert.throws(
    () => assertGate(broken, file(this)),
    refusedFor(/ is triggered by pull_request alone$|^the pull_request trigger of /),
  );
});

const PUSH_ENTRY_BREAKS: Record<string, (yaml: string) => string> = {
  'triggered by pull_request too': (yaml) => yaml.replace(/^on:\n/m, 'on:\n  pull_request:\n'),
  'triggered by pull_request_target': (yaml) => yaml.replace(/^on:\n/m, 'on:\n  pull_request_target:\n'),
  'dispatched without the commit it judges': (yaml) =>
    yaml.replace(/^ {2}workflow_dispatch:\n(?: {4,}.*\n)+/m, '  workflow_dispatch:\n'),
  'dispatched with the commit optional': (yaml) =>
    yaml.replace('        required: true\n', '        required: false\n'),
  'dispatched with a second input': (yaml) =>
    yaml.replace('        type: string\n', '        type: string\n      ref:\n        type: string\n'),
  'dispatched no more': (yaml) => yaml.replace(/^ {2}workflow_dispatch:\n(?: {4,}.*\n)+/m, ''),
  'pushed from every branch': (yaml) => yaml.replace(/^ {2}push:\n(?: {4,}.*\n)+/m, '  push:\n'),
  'pushed from another branch': (yaml) => yaml.replace('      - main\n', '      - main\n      - feat/x\n'),
  'without the trial branches of the delivery': (yaml) => yaml.replace('      - sentinel/gate-1a-*\n', ''),
  'without main': (yaml) => yaml.replace('      - main\n', ''),
};

Then('a push entry of the gate {} is rejected', function (kind: string) {
  const breakIt = PUSH_ENTRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken push entry named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  // The broken copy still loads as a workflow: it is refused by the rule of the entry, not by its syntax.
  workflow(broken);
  assert.throws(
    () => assertGate(broken, file(this)),
    /is triggered by a push to main or to a trial branch, or by a dispatch that names its commit, alone/,
  );
});

const GUARD_BREAKS: Record<string, (yaml: string) => string> = {
  'without the refusal of a dispatch in one job': (yaml) => {
    const at = yaml.indexOf('      - name: Refuse a dispatch for another commit\n');
    const end = yaml.indexOf('      - name:', at + 10);
    return yaml.slice(0, at) + yaml.slice(end);
  },
  'whose refusal of a dispatch does not compare the commit': (yaml) =>
    yaml.replace(' && test "$DISPATCHED_SHA" = "$GITHUB_SHA"', ''),
  'whose refusal of a dispatch accepts another branch': (yaml) =>
    yaml.replace('test "$GITHUB_REF" = refs/heads/main && ', ''),
  'whose refusal of a dispatch is skipped': (yaml) =>
    yaml.replace(
      '      - name: Refuse a dispatch for another commit\n',
      "      - name: Refuse a dispatch for another commit\n        if: github.event_name == 'push'\n",
    ),
  'whose refusal of a dispatch reads another input': (yaml) =>
    yaml.replace('${{ github.event.inputs.sha }}', () => '${{ github.event.inputs.ref }}'),
};

Then('a copy of the gate {} is rejected', function (kind: string) {
  const breakIt = GUARD_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken gate named "${kind}"`);
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  workflow(broken);
  assert.throws(() => assertGate(broken, file(this)), /does not refuse a dispatch for another commit/);
});

/** Runs the refusal of a dispatch of the committed entry, as a step of GitHub runs it (bash -e), in a repository. */
Then(
  'its refusal of a dispatch, for the event {string} on {string} naming {string} at {string}, ends {string}',
  function (event: string, ref: string, named: string, head: string, outcome: string) {
    const doc = workflow(text(this));
    const step = doc.jobs['gate-linux-plan']?.steps.find(
      (candidate) => candidate.name === DISPATCH_GUARD.name,
    );
    assert.ok(step?.run !== undefined, 'no refusal of a dispatch in the plan job');
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-guard-'));
    try {
      const git = (...args: string[]) =>
        spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
          cwd: dir,
          encoding: 'utf8',
        });
      git('init', '-q');
      git('commit', '-q', '--allow-empty', '-m', 'one');
      const sha = git('rev-parse', 'HEAD').stdout.trim();
      const name = (value: string) => (value === 'HEAD' ? sha : value === 'other' ? 'a'.repeat(40) : value);
      const run = spawnSync('bash', ['-e', '-c', step.run], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'] ?? '',
          GITHUB_EVENT_NAME: event,
          GITHUB_REF: ref,
          GITHUB_SHA: name(head),
          DISPATCHED_SHA: name(named),
        },
      });
      assert.equal(run.status === 0 ? 'green' : 'red', outcome, run.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

/** Runs what the plan job says to a tree, as a step of GitHub runs it (bash -e), in a folder that holds one file or none. */
Then(
  'its plan job, in a commit that {word} the numbers of the divided gate, ends {string} and says {string}',
  function (holds: string, outcome: string, said: string) {
    const step = workflow(text(this)).jobs['gate-linux-plan']?.steps.find(
      ({ name }) => name === DIVISION_GUARD.name,
    );
    const dir = mkdtempSync(join(tmpdir(), 'division-guard-'));
    try {
      mkdirSync(join(dir, 'tools/test-gate'), { recursive: true });
      if (holds === 'has') writeFileSync(join(dir, 'tools/test-gate/hosted-work.json'), '{}');
      const run = spawnSync('bash', ['-e', '-c', String(step?.run)], { cwd: dir, encoding: 'utf8' });
      assert.equal(run.status === 0 ? 'green' : 'red', outcome, run.stderr);
      if (said === '') assert.equal(run.stdout, '');
      else assert.match(run.stdout, new RegExp('^::error title=[^:]+::[^\\n]*' + said + '[^\\n]*\\n$'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

Then('a gate workflow that uses a secret is rejected', function () {
  const broken = text(this).replace('${{ github.token }}', '${{ secrets.GITHUB_TOKEN }}');
  assert.notEqual(broken, text(this));
  assert.throws(() => assertGate(broken, file(this)), refusedFor(/ must not use a secret$/));
});

Then('a gate workflow with a cache is rejected', function () {
  const broken = text(this).replace(
    'node-version-file: .nvmrc',
    'node-version-file: .nvmrc\n          cache: npm',
  );
  assert.notEqual(broken, text(this));
  assert.throws(() => assertGate(broken, file(this)), refusedFor(/ must not use a cache$/));
});

Then('a gate workflow with broader permissions is rejected', function () {
  const broken = text(this).replace('  actions: read\n', '  actions: write\n');
  assert.notEqual(broken, text(this));
  assert.throws(
    () => assertGate(broken, file(this)),
    refusedFor(/^the permissions of .* are not contents: read and actions: read$/),
  );
});

/** A validator for assert.throws: an assertion of the rule whose first line is exactly the refusal. */
function refusedWith(refusal: string): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof assert.AssertionError, String(error));
    assert.equal(error.message.split('\n')[0], refusal);
    return true;
  };
}

/** Replaces the first occurrence of an exact text; the replacement is taken as it is. */
const first =
  (from: string, to: string) =>
  (yaml: string): string =>
    yaml.replace(from, () => to);
const afterFirst = (line: string, added: string) => first(line, line + added);
/** The last occurrence replaced, in the last job of the file. */
const last =
  (from: string, to: string) =>
  (yaml: string): string => {
    const at = yaml.lastIndexOf(from);
    assert.notEqual(at, -1, `the committed file no longer has: ${from}`);
    return yaml.slice(0, at) + to + yaml.slice(at + from.length);
  };

const CALL = `    uses: ${GATE_RUN_CALL}\n`;
const ALWAYS = '    if: ${{ always() }}\n';
const REPEAT = '        run: test "$VERDICT" = success\n';

/** Each broken copy of an entry of the gate, as an edit of its text. */
const ENTRY_BREAKS: Record<string, (yaml: string) => string> = {
  'that calls another file': first(CALL, '    uses: ./.github/workflows/gate-lane.yml\n'),
  'that calls another file of the default branch': first(
    CALL,
    '    uses: cdeust/architect-os/.github/workflows/gate-lane.yml@main\n',
  ),
  'that calls the file of another repository': first(
    CALL,
    '    uses: someone/else/.github/workflows/gate-run.yml@main\n',
  ),
  // The first time (docs/design/journal/206.md): the copy of gate-run.yml the judged commit holds.
  'that calls the copy of the commit it judges': first(CALL, '    uses: ./.github/workflows/gate-run.yml\n'),
  'that calls the file of another branch': first(
    CALL,
    '    uses: cdeust/architect-os/.github/workflows/gate-run.yml@feat/x\n',
  ),
  'that calls the file of one commit': first(
    CALL,
    `    uses: cdeust/architect-os/.github/workflows/gate-run.yml@${'0'.repeat(40)}\n`,
  ),
  'that calls the file of a tag': first(
    CALL,
    '    uses: cdeust/architect-os/.github/workflows/gate-run.yml@v1\n',
  ),
  'that names the default branch by its full reference': first(
    CALL,
    '    uses: cdeust/architect-os/.github/workflows/gate-run.yml@refs/heads/main\n',
  ),
  'that names the repository in other capitals': first(
    CALL,
    '    uses: Cdeust/Architect-OS/.github/workflows/gate-run.yml@main\n',
  ),
  'that gives the called file an input': afterFirst(CALL, '    with:\n      sha: abc\n'),
  'that gives the called file its secrets': afterFirst(CALL, '    secrets: inherit\n'),
  'whose call is conditional': afterFirst(CALL, "    if: github.event_name == 'pull_request'\n"),
  'whose call is a matrix': afterFirst(CALL, '    strategy:\n      matrix:\n        n: [1, 2]\n'),
  'whose call holds one more right': afterFirst(
    '      attestations: write\n',
    '      pull-requests: write\n',
  ),
  'whose call may not ask for the identity token': first('      id-token: write\n', ''),
  'whose call takes another name': first('    name: gate\n', '    name: run\n'),
  'with a job of its own beside the call': (yaml) =>
    yaml + "\n  extra:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: 'true'\n",
  'without the job of one required check': (yaml) => yaml.slice(0, yaml.indexOf('\n  gate-macos:\n') + 1),
  'whose Linux verdict is skipped with the call': first(ALWAYS, ''),
  'whose macOS verdict runs only when the call succeeds': (yaml) => {
    const at = yaml.lastIndexOf(ALWAYS);
    return (
      yaml.slice(0, at) + "    if: ${{ needs.gate.result == 'success' }}\n" + yaml.slice(at + ALWAYS.length)
    );
  },
  'whose Linux verdict does not wait for the call': first('    needs: gate\n', ''),
  'whose Linux verdict reads the macOS result': first(
    'VERDICT: ${{ needs.gate.outputs.linux }}',
    'VERDICT: ${{ needs.gate.outputs.macos }}',
  ),
  'whose macOS verdict is written in the file': first(
    'VERDICT: ${{ needs.gate.outputs.macos }}',
    'VERDICT: success',
  ),
  'whose Linux verdict accepts every result but failure': first(
    REPEAT,
    '        run: test "$VERDICT" != failure\n',
  ),
  'whose Linux verdict has a second step': afterFirst(REPEAT, "      - run: 'true'\n"),
  'whose Linux verdict may fail unseen': afterFirst(
    '    timeout-minutes: 5\n',
    '    continue-on-error: true\n',
  ),
  'that names a secret': first('VERDICT: ${{ needs.gate.outputs.linux }}', 'VERDICT: ${{ secrets.VERDICT }}'),
};

Then('a copy of the entry of the gate {} is rejected: {string}', function (kind: string, refusal: string) {
  const breakIt = ENTRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken entry of the gate named "${kind}"`);
  // The committed entry satisfies the rule: the copy is refused for what the edit changed.
  assertGate(text(this), file(this));
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  workflow(broken);
  assert.throws(() => assertGate(broken, file(this)), refusedWith(refusal));
});

Then(
  'its job {string}, given the result {string} of the called gate, exits {string}',
  function (id: string, result: string, outcome: string) {
    const steps = workflow(text(this)).jobs[id]?.steps ?? [];
    assert.equal(steps.length, 1);
    const run = spawnSync('/bin/sh', ['-e', '-c', steps[0]?.run as string], {
      env: { PATH: '/usr/bin:/bin', VERDICT: result },
      encoding: 'utf8',
    });
    assert.equal(run.status === 0 ? 'green' : 'red', outcome, run.stderr);
  },
);

const WRITE_STEP = '      - name: Write the receipt\n';
const SIGN_LIMIT = '    timeout-minutes: 10\n    permissions:\n      id-token: write\n';

const ATTEST_STEP = '      - name: Attest the receipt\n';

/** Each broken copy of gate-run.yml, as an edit of its text. */
const RUN_BREAKS: Record<string, (yaml: string) => string> = {
  'that takes an input from its caller': afterFirst(
    '  workflow_call:\n',
    '    inputs:\n      sha:\n        type: string\n',
  ),
  'that takes a secret from its caller': afterFirst(
    '  workflow_call:\n',
    '    secrets:\n      token:\n        required: false\n',
  ),
  'that is also triggered by pull_request': first(
    'on:\n  workflow_call:\n',
    'on:\n  pull_request:\n  workflow_call:\n',
  ),
  'that gives its caller a result written in the file': first(
    'value: ${{ jobs.gate-linux.result }}',
    'value: success',
  ),
  'that gives its caller the result of another job': first(
    'value: ${{ jobs.gate-macos.result }}',
    'value: ${{ jobs.gate-linux-plan.result }}',
  ),
  'whose refusal of a dispatch reads an input': (yaml) =>
    yaml.replaceAll('${{ github.event.inputs.sha }}', () => '${{ inputs.sha }}'),
  'without the job that signs the receipt': (yaml) => yaml.slice(0, yaml.indexOf('\n  sign:\n') + 1),
  'where a job that judges may ask for the identity token': afterFirst(
    '    name: gate-linux-plan\n',
    '    permissions:\n      contents: read\n      id-token: write\n',
  ),
  'where every job may ask for the identity token': afterFirst('  actions: read\n', '  id-token: write\n'),
  'whose signing job holds one more right': last(
    '      attestations: write\n',
    '      attestations: write\n      contents: write\n',
  ),
  'whose signing job needs one verdict job only': first(
    '    needs: [gate-linux, gate-macos, gate-linux-proof]\n',
    '    needs: [gate-linux, gate-linux-proof]\n',
  ),
  'whose signing job does not need the proof': first(
    '    needs: [gate-linux, gate-macos, gate-linux-proof]\n',
    '    needs: [gate-linux, gate-macos]\n',
  ),
  'whose signing job runs only when the verdicts are green': first(
    '    if: ${{ !cancelled() }}\n',
    '    if: ${{ success() }}\n',
  ),
  'whose signing job checks out the judged tree': first(
    WRITE_STEP,
    '      - name: Checkout\n        uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803\n' +
      '        with:\n          persist-credentials: false\n' +
      WRITE_STEP,
  ),
  'whose signing job downloads an artifact': first(
    WRITE_STEP,
    '      - name: Reports\n        uses: actions/download-artifact@' + 'a'.repeat(40) + '\n' + WRITE_STEP,
  ),
  'whose receipt is written from a result written in the file': first(
    'LINUX_RESULT: ${{ needs.gate-linux.result }}',
    'LINUX_RESULT: success',
  ),
  'whose receipt reads the result of the plan job': first(
    'MACOS_RESULT: ${{ needs.gate-macos.result }}',
    'MACOS_RESULT: ${{ needs.gate-linux-plan.result }}',
  ),
  'whose receipt names the judged commit as the proved one': (yaml) => {
    const at = yaml.lastIndexOf('PROVED_COMMIT: ${{ needs.gate-linux-proof.outputs.commit }}');
    return (
      yaml.slice(0, at) +
      yaml.slice(at).replace('${{ needs.gate-linux-proof.outputs.commit }}', () => '${{ github.sha }}')
    );
  },
  'whose receipt leaves out what decides at the proved commit': first(
    '          PROVED_SURFACE: ${{ needs.gate-linux-proof.outputs.surface }}\n',
    '',
  ),
  'where the programs of the judged commit are proved with the right to sign': first(
    '      attestations: read\n',
    '      attestations: write\n',
  ),
  'without the job that signs the record of a proof': (yaml) =>
    yaml.replace(/\n {2}gate-linux-record:\n[^]*?\n\n(?= {2}#)/, () => '\n'),
  'that signs a record when nothing was proved': first(
    "    if: ${{ needs.gate-linux-proof.outputs.proved == 'true' }}\n",
    '',
  ),
  'that signs a record by the script of the judged commit': first(
    'python3 -I judge/rattle/record.py sign',
    'python3 -I judged/rattle/record.py sign',
  ),
  'that signs a record by the files of a branch': (yaml) =>
    yaml.replace(
      'ref: ${{ job.workflow_sha }}\n          path: judge\n',
      () => 'ref: main\n          path: judge\n',
    ),
  'that signs a record of another commit than the proved one': first(
    'COMMIT: ${{ needs.gate-linux-proof.outputs.commit }}\n          JUDGE:',
    'COMMIT: ${{ github.sha }}\n          JUDGE:',
  ),
  'that signs a record of another kind': first('rattle-proof/v1', 'rattle-proof/v2'),
  'whose job that records holds one more right': first(
    '      id-token: write\n      attestations: write\n',
    '      id-token: write\n      attestations: write\n      actions: write\n',
  ),
  'whose receipt is written by a file of the judged tree': first(
    'python3 - "$RUNNER_TEMP/gate-receipt.json"',
    'python3 tools/receipt.py "$RUNNER_TEMP/gate-receipt.json"',
  ),
  'whose receipt is attested by an action named by a tag': last(ATTEST, 'actions/attest@v4'),
  'whose attestation has another subject': first(
    'subject-path: ${{ runner.temp }}/gate-receipt.json',
    'subject-path: ${{ runner.temp }}/other.json',
  ),
  'whose attestation signs the subject alone': first(
    'predicate-path: ${{ runner.temp }}/gate-predicate.json',
    'predicate-path: ${{ runner.temp }}/gate-receipt.json',
  ),
  'whose attestation has another type': first('gate-receipt/v2', 'gate-receipt/v1'),
  'whose attestation is conditional': afterFirst(
    '      - name: Attest the receipt\n',
    "        if: github.event_name == 'push'\n",
  ),
  'whose signing job may fail unseen': afterFirst('    name: sign\n', '    continue-on-error: true\n'),
  'whose receipt may fail to be written unseen': afterFirst(WRITE_STEP, '        continue-on-error: true\n'),
  'whose attestation may fail unseen by an expression': afterFirst(
    ATTEST_STEP,
    "        continue-on-error: ${{ github.event_name == 'pull_request' }}\n",
  ),
  'whose attestation may fail unseen': afterFirst(ATTEST_STEP, '        continue-on-error: true\n'),
  'whose attestation has a time limit of its own': afterFirst(ATTEST_STEP, '        timeout-minutes: 5\n'),
  'whose signing job has no time limit': first(SIGN_LIMIT, SIGN_LIMIT.replace(/ {4}timeout.+\n/, '')),
  'whose signing job waits an hour': first(SIGN_LIMIT, SIGN_LIMIT.replace('10', '60')),
  'whose attestation is named attest': afterFirst(ATTEST_STEP, '        id: attest\n'),
  'with a step after the attestation': (yaml) => yaml + "\n      - run: 'true'\n",
};

Then('a copy of the jobs of the gate {} is rejected: {string}', function (kind: string, refusal: string) {
  const breakIt = RUN_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken copy of the jobs of the gate named "${kind}"`);
  assertGate(text(this), file(this));
  const broken = breakIt(text(this));
  assert.notEqual(broken, text(this));
  workflow(broken);
  assert.throws(() => assertGate(broken, file(this)), refusedWith(refusal));
});

Then('a copy of the workflow whose job calls {string} is rejected', function (called: string) {
  assertPinned(text(this), file(this));
  const broken = text(this).replace(/^( {4}uses: ).+$/m, (_line, key: string) => key + called);
  assert.notEqual(broken, text(this));
  workflow(broken);
  assert.throws(
    () => assertPinned(broken, file(this)),
    refusedWith(`a job of ${file(this)} calls a workflow outside the closed list: ${called}`),
  );
});

const provision = 'sh "$GITHUB_WORKSPACE/tools/runtime/provision-hosted.sh"';

/**
 * The jobs that check out nothing, a closed list: the two jobs of each entry of the gate that repeat a verdict, and the
 * job that signs the receipt. Without a tree there is no project command to admit. They hold no checkout and
 * no npm, npx or node command.
 */
const TREELESS: Record<string, string[]> = {
  'gate.yml': ['gate-linux', 'gate-macos'],
  'gate-push.yml': ['gate-linux', 'gate-macos'],
  'gate-run.yml': ['sign'],
  'stage-delivery.yml': ['publish'],
  // It says that a flaw is in no alert (docs/design/journal/421.md).
  'codebase-scan-part.yml': ['unsent'],
};
/**
 * The jobs that check out a tree to read it, for a model, for a script of the standard library of Python or for the proof
 * of rattle/, and run no command of a package: a closed list too.
 */
const READ_ONLY: Record<string, string[]> = {
  'gate-run.yml': ['gate-linux-admission', RECORDS],
  'gate-proof.yml': ['proof'],
  'bands.yml': ['diagnose'],
  'codebase-scan-part.yml': ['scan', 'whole'],
  'codebase-scan-report.yml': ['validate'],
  'codebase-scan-publish.yml': ['alerts'],
};
const PACKAGE_COMMAND = /(?:^|[\s;&|])(?:npm|npx|node)(?=\s)/m;
/** The two verbs of the tree lock: the first holds it for a command, the second keeps it from the program it starts. */
const TREE_LOCK = '/usr/bin/python3 -I tools/test-gate/with-tree-lock.py exec ';
const TREE_CANDIDATE = '/usr/bin/python3 -I tools/test-gate/with-tree-lock.py candidate ';

/**
 * In a command of the gate, what builds the tree, plays its suite or starts Stryker runs while the command holds the tree
 * lock, and is not given it: the gate writes each mutant in the tree, and Stryker copies the tree.
 */
function assertTreeLocked(payload: string, holds: boolean): void {
  for (const line of payload.split('\n').map((line) => line.trimStart())) {
    const named = line.match(/\b(?:tsc|cucumber-js|stryker)\b/g) ?? [];
    if (named.length === 0) continue;
    const kept =
      line.startsWith(TREE_CANDIDATE) &&
      /^(?:npx|npm exec --no --) (?:tsc|cucumber-js|stryker)\b/.test(line.slice(TREE_CANDIDATE.length));
    assert.ok(
      holds && kept && named.length === 1,
      `${line}: what builds the tree, plays its suite or starts Stryker runs without the lock of the tree`,
    );
  }
}

function assertHostedAdmission(source: string, file: string): void {
  for (const [id, job] of Object.entries(workflow(source).jobs)) {
    if (job.uses) continue; // The called workflow has its own runner and provisioning check.
    const list = job.steps;
    if (TREELESS[file]?.includes(id) === true) {
      assert.ok(
        list.every((step) => step.uses?.startsWith('actions/checkout@') !== true),
        id + ': a job without a tree checks one out',
      );
      assert.ok(
        list.every((step) => !PACKAGE_COMMAND.test(step.run ?? '')),
        id + ': a job without a tree runs a package command',
      );
      continue;
    }
    if (READ_ONLY[file]?.includes(id) === true) {
      assert.ok(
        list.every((step) => !PACKAGE_COMMAND.test(step.run ?? '')),
        id + ': a job that only reads its tree runs a package command',
      );
      continue;
    }
    const checkout = list.findIndex((step) => step.uses?.startsWith('actions/checkout@'));
    const setup = list.findIndex((step) => step.uses?.startsWith('actions/setup-node@'));
    assert.ok(checkout >= 0 && setup > checkout + 1, id);
    assert.deepEqual(list[checkout + 1], { name: 'Provision the job runtime root', run: provision });
    assert.equal(list.filter((step) => step.run === provision).length, 1, id);
    assert.ok(
      list.every((step) => !step.uses?.startsWith('actions/cache@') && !('cache' in (step.with ?? {}))),
    );
    if (file !== 'bench-sandbox.yml') assert.equal(list[setup]?.with?.['package-manager-cache'], false, id);
    const isGate = ['gate-run.yml', 'gate-lane.yml'].includes(file);
    const capture = './aos -- node tools/runtime/gate-job.mjs capture';
    const entry = isGate
      ? 'sh tools/runtime/gate-job.sh -- '
      : file === 'bench-sandbox.yml'
        ? '../aos -- '
        : './aos -- ';
    if (isGate) {
      assert.equal(list.filter((step) => step.id === 'runtime' && step.run === capture).length, 1, id);
      for (const step of list.filter((step) => step.uses?.startsWith('actions/upload-artifact@'))) {
        const paths = String(step.with?.path).trimEnd().split('\n');
        assert.ok(
          paths.every((path) => path.startsWith('${{ steps.exports.outputs.reports }}/')),
          id,
        );
      }
    }
    const commands = list.flatMap(({ run }) => (run ? [run.trimEnd()] : []));
    const packages = commands.filter((cmd) => PACKAGE_COMMAND.test(cmd));
    assert.ok(packages.length > 0, id);
    for (const cmd of packages) {
      assert.ok(list.findIndex((step) => step.run?.trimEnd() === cmd) > setup, cmd);
      if (isGate && cmd === capture) continue;
      if (isGate)
        assert.equal(
          list.find((step) => step.run?.trimEnd() === cmd)?.env?.AOS_GATE_CONTEXT_SHA,
          '${{ steps.runtime.outputs.context_sha }}',
        );
      assert.ok(cmd.startsWith(entry), cmd);
      if (isGate)
        assert.ok(
          list.findIndex((step) => step.run?.trimEnd() === cmd) >
            list.findIndex((step) => step.id === 'runtime'),
        );
      const invocation = cmd.slice(entry.length);
      const holds = isGate && invocation.startsWith(TREE_LOCK);
      if (isGate && invocation.includes('bash -e -o pipefail')) assert.ok(holds, cmd);
      let payload = holds ? invocation.slice(TREE_LOCK.length) : invocation;
      if (isGate) assertTreeLocked(payload, holds);
      if (holds && payload.startsWith(TREE_CANDIDATE)) payload = payload.slice(TREE_CANDIDATE.length);
      if (payload.startsWith("bash -e -o pipefail <<'ADMITTED'\n")) {
        assert.equal(payload.split('\n').indexOf('ADMITTED'), payload.split('\n').length - 1, cmd);
      } else {
        assert.match(payload, /^(?:npm|npx|node) [^\n;&|\x60<>]+$/, cmd);
      }
    }
    if (id === 'advisories') {
      assert.deepEqual(packages.slice(1), ['./aos -- npm audit --prefix bench --audit-level=moderate'], id);
      assert.equal(list.find((step) => step.run?.trimEnd() === packages[1])?.if, '${{ !cancelled() }}', id);
      assert.ok(packages[0]?.startsWith(entry + "bash -e -o pipefail <<'ADMITTED'\n"));
      assert.equal(packages[0]?.match(/^ {2}npm audit --audit-level=moderate --json$/gm)?.length, 1);
      assert.ok(packages[0]?.endsWith('} | node tools/watch/advisory-output.mjs\nADMITTED'));
    }
  }
}

Then('each hosted package job provisions its root before setup and admits its project commands', function () {
  const loaded = stored<Loaded>(this, 'workflow');
  assertHostedAdmission(loaded.text, loaded.path.split('/').at(-1) ?? '');
});

Then('the watch advisory capture preserves the one admitted audit and its exit status', function () {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--test', 'features/fixtures/watch/advisory-output.test.mjs'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

Then('a copy with {string} is refused by hosted admission policy', function (fault: string) {
  const { text: source, path } = stored<Loaded>(this, 'workflow');
  const doc = parse(source);
  const job = Object.values(doc.jobs).find((item) => {
    const steps = (item as { steps?: { run?: string }[] }).steps;
    return steps?.some((step) => step.run?.includes('npm audit'));
  }) as { steps: { run?: string; if?: string; uses?: string; with?: Record<string, unknown> }[] };
  const steps = job.steps;
  const marked = steps.findIndex((step) => step.run === provision);
  const audit = steps.find((step) => step.run?.includes('npm audit'));
  const setup = steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
  const bench = steps.find((step) => step.run?.includes('--prefix bench'));
  assert.ok(marked >= 0 && audit?.run && bench && setup?.with);
  switch (fault) {
    case 'a late marker':
      [steps[marked], steps[marked + 1]] = [steps[marked + 1]!, steps[marked]!];
      break;
    case 'a bare audit':
      audit.run = 'npm audit --audit-level=moderate';
      break;
    case 'a raised severity':
      audit.run = audit.run.replace('moderate', 'high');
      break;
    case 'a bare audit interpreter':
      audit.run = audit.run.replace(
        '} | node tools/watch/advisory-output.mjs\nADMITTED',
        '}\nADMITTED\nnode tools/watch/advisory-output.mjs',
      );
      break;
    case 'a bench left unread':
      steps.splice(steps.indexOf(bench), 1);
      break;
    case 'a bench hidden by a red root':
      delete bench.if;
      break;
    case 'a cached setup':
      setup.with['package-manager-cache'] = true;
      break;
    case 'a bare operational Node':
      steps.push({ run: 'node tools/watch/bin/run.ts' });
      break;
    case 'an unguarded npx':
      steps.push({ run: 'npx tsc' });
      break;
    default:
      assert.fail(fault);
  }
  assert.notDeepEqual(doc, parse(source));
  assert.throws(() => assertHostedAdmission(stringify(doc), path.split('/').at(-1) ?? ''));
});

/** Judges a copy of a gate workflow whose job that holds the tree lock is edited: accepted, or refused for the lock. */
function judgeLock({ text: source, path }: Loaded, verdict: string, edit: (steps: RunStep[]) => void): void {
  const doc = parse(source) as { jobs: Record<string, { steps?: RunStep[] }> };
  const jobs = Object.values(doc.jobs).map(({ steps }) => steps ?? []);
  edit(jobs.find((steps) => steps.some(({ run }) => run?.includes(TREE_LOCK))) as RunStep[]);
  const judge = () => assertHostedAdmission(stringify(doc), basename(path));
  if (verdict === 'accepted') judge();
  else assert.throws(judge, /what builds the tree, plays its suite or starts Stryker/);
}

type RunStep = { run?: string; env?: Record<string, string> };

/** The text of a command of a scenario, where LOCK and CANDIDATE stand for the two verbs of the tree lock. */
const locked = (command: string): string =>
  command.replace('LOCK ', TREE_LOCK).replace('CANDIDATE ', TREE_CANDIDATE);

Then(
  'a copy that also runs {string} is {word} by the rule of the tree lock',
  function (command: string, verdict: string) {
    judgeLock(stored<Loaded>(this, 'workflow'), verdict, (steps) => {
      const env = { AOS_GATE_CONTEXT_SHA: '${{ steps.runtime.outputs.context_sha }}' };
      steps.push({ env, run: `sh tools/runtime/gate-job.sh -- ${locked(command)}` });
    });
  },
);

Then(
  'a copy whose locked part also runs {string} is {word} by the rule of the tree lock',
  function (line: string, verdict: string) {
    judgeLock(stored<Loaded>(this, 'workflow'), verdict, (steps) => {
      const step = steps.find(({ run }) => run?.includes(TREE_LOCK)) as { run: string };
      step.run = step.run.replace(/^ADMITTED$/m, () => `${locked(line)}\nADMITTED`);
    });
  },
);

// Stryker loads helpers from the build (tools/test-gate/first-run.config.mjs): a job that runs it builds first.
function assertBuildBeforeStryker(source: string): void {
  let runs = 0;
  for (const [id, job] of Object.entries(workflow(source).jobs)) {
    const lines = (job.steps ?? []).flatMap((step) => (step.run ? step.run.split('\n') : []));
    const stryker = lines.findIndex((line) => /\bstryker run\b/.test(line));
    if (stryker === -1) continue;
    runs += 1;
    assert.ok(
      lines.slice(0, stryker).some((line) => /\btsc -b\b/.test(line)),
      id + ': stryker run without a build before it',
    );
  }
  assert.ok(runs > 0, 'no stryker run');
}

Then('each Stryker run of the workflow follows a build in its job', function () {
  assertBuildBeforeStryker(text(this));
});

Then('a copy of the workflow without the build before Stryker is refused', function () {
  const broken = text(this)
    .split('\n')
    .filter((line) => !/\btsc -b\b/.test(line))
    .join('\n');
  assert.notEqual(broken, text(this));
  assert.throws(() => assertBuildBeforeStryker(broken), /stryker run without a build before it/);
});

const runnerEnv = (dir: string): Record<string, string> => ({
  PATH: '/usr/bin:/bin',
  RUNNER_TEMP: dir,
  GITHUB_ENV: join(dir, 'job.env'),
});

Then('separate hosted jobs publish only their own private marked root and refuse reuse', function () {
  const session = mkdtempSync(join(tmpdir(), 'aos-hosted-'));
  try {
    for (const name of ['first', 'second']) {
      const dir = realpathSync(mkdtempSync(join(session, name)));
      const env = runnerEnv(dir);
      const script = join(ROOT, 'tools/runtime/provision-hosted.sh');
      const root = join(dir, 'a');
      const marker = join(root, '.architect-os-runtime-root');
      const run = () => spawnSync('/bin/sh', [script], { env, encoding: 'utf8' });
      const first = run();
      assert.equal(first.status, 0, first.stderr);
      assert.equal(readFileSync(env['GITHUB_ENV']!, 'utf8'), 'ARCHITECT_OS_RUNTIME_ROOT=' + root + '\n');
      assert.equal(readFileSync(marker, 'utf8'), 'architect-os-runtime-root/v2\nenvironment=hosted-runner\n');
      assert.equal(statSync(root).mode & 0o777, 0o700);
      assert.equal(statSync(marker).mode & 0o777, 0o600);
      writeFileSync(marker, 'protected');
      assert.notEqual(run().status, 0);
      assert.equal(readFileSync(marker, 'utf8'), 'protected');
      assert.equal(readFileSync(env['GITHUB_ENV']!, 'utf8'), 'ARCHITECT_OS_RUNTIME_ROOT=' + root + '\n');
    }
  } finally {
    rmSync(session, { recursive: true, force: true });
  }
});

Then('two payloads in a hosted job receive distinct matching admission receipts', function () {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-job-')));
  try {
    const env = runnerEnv(dir);
    const provisioned = spawnSync('/bin/sh', [join(ROOT, 'tools/runtime/provision-hosted.sh')], { env });
    assert.equal(provisioned.status, 0, provisioned.stderr.toString());
    const root = readFileSync(join(dir, 'job.env'), 'utf8')
      .trimEnd()
      .slice('ARCHITECT_OS_RUNTIME_ROOT='.length);
    const launch = () => {
      const child = spawnSync(
        join(ROOT, 'aos'),
        ['--', '/bin/sh', '-c', 'printf "%s" "$ARCHITECT_OS_RUN_DIR"'],
        {
          env: { ...env, ARCHITECT_OS_RUNTIME_ROOT: root },
          encoding: 'utf8',
        },
      );
      assert.equal(child.status, 0, child.stderr);
      const location = child.stdout;
      assert.equal(dirname(location), join(root, 'run'));
      const receipt = JSON.parse(readFileSync(join(location, 'admission.json'), 'utf8'));
      assert.equal(receipt.run, basename(location));
      assert.equal(receipt.environment, 'hosted-runner');
      return location;
    };
    const first = launch();
    assert.notEqual(launch(), first);
    // The first command has ended: the second admission retired its run, after the record of its end.
    const record = JSON.parse(readFileSync(join(root, 'state', 'runs', `${basename(first)}.json`), 'utf8'));
    assert.equal(record.run, basename(first));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then(
  'the broker workflow removes its synthetic credential after {word} exchange',
  function (outcome: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-exchange-')));
    try {
      const list = workflow(text(this)).jobs['broker-live']?.steps ?? [];
      const exchange = list.find((step) => step.name?.startsWith('Access token file'));
      const cleanup = list.find((step) => step.name === 'Remove the access token file');
      assert.equal(cleanup?.if, 'always()');
      assert.ok(exchange?.run && cleanup?.run);
      const env = {
        ...runnerEnv(dir),
        FEDERATION_RULE_ID: 'rule',
        ORGANIZATION_ID: 'org',
        SERVICE_ACCOUNT_ID: 'acct',
        WORKSPACE_ID: 'space',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'synthetic',
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://offline.invalid/?test',
        OUTCOME: outcome,
      };
      const stub = [
        'curl() {',
        '  if [[ "$*" == *"--data @-"* ]]; then',
        '    cat >/dev/null',
        '    printf \'{"access_token":"fixture-access"}\' > "$RUNNER_TEMP/anthropic-exchange.json"',
        '    [[ "$OUTCOME" == successful ]]',
        '  else',
        '    printf \'{"value":"fixture-identity"}\'',
        '  fi',
        '}',
      ].join('\n');
      const attempt = spawnSync('/bin/bash', ['-c', stub + '\n' + exchange.run], { env, encoding: 'utf8' });
      assert.equal(attempt.status, outcome === 'successful' ? 0 : 1, attempt.stderr);
      const key = join(dir, 'anthropic-test-key');
      const exchangeFile = join(dir, 'anthropic-exchange.json');
      if (outcome === 'successful') {
        assert.equal(readFileSync(key, 'utf8'), 'fixture-access');
        assert.equal(statSync(key).mode & 0o777, 0o600);
        assert.ok(attempt.stdout.includes('::add-mask::fixture-access'));
      } else {
        assert.ok(!existsSync(key));
      }
      assert.ok(!existsSync(exchangeFile));
      const removed = spawnSync('/bin/sh', ['-c', cleanup.run], { env });
      assert.equal(removed.status, 0, removed.stderr.toString());
      assert.ok(!existsSync(key));
      assert.ok(!existsSync(exchangeFile));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

Then('the hosted install leaves the lifecycle witness untouched', function () {
  const job = workflow(text(this)).jobs['watch'];
  const cmd = job?.steps.find((step) => step.run?.includes('npm ci'))?.run;
  assert.equal(cmd, './aos -- npm ci --ignore-scripts');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-install-')));
  try {
    const common = runnerEnv(dir);
    const created = spawnSync('/bin/sh', [join(ROOT, 'tools/runtime/provision-hosted.sh')], { env: common });
    assert.equal(created.status, 0, created.stderr.toString());
    const env = {
      ...common,
      PATH: dirname(process.execPath) + ':' + common['PATH'],
      ARCHITECT_OS_RUNTIME_ROOT: join(dir, 'a'),
      npm_config_offline: 'true',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
    };
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'install-witness',
        version: '1.0.0',
        scripts: { postinstall: "node -e \"require('node:fs').writeFileSync('installed','yes')\"" },
      }),
    );
    writeFileSync(
      join(dir, 'package-lock.json'),
      JSON.stringify({
        name: 'install-witness',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: { '': { name: 'install-witness', version: '1.0.0', hasInstallScript: true } },
      }),
    );
    const run = (args: string[]) => spawnSync(join(ROOT, 'aos'), args, { cwd: dir, env, encoding: 'utf8' });
    const install = run(cmd.split(' ').slice(1));
    assert.equal(install.status, 0, install.stderr);
    assert.ok(!existsSync(join(dir, 'installed')));
    const control = run(['--', 'npm', 'ci', '--ignore-scripts=false']);
    assert.equal(control.status, 0, control.stderr);
    assert.equal(readFileSync(join(dir, 'installed'), 'utf8'), 'yes');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The destination the gate judges against (tools/test-gate/src/domain/destination.ts): every job that runs the gate
// points it first at the first parent of the commit it judges, the one reference gate.json names, from env.
const RUNS_GATE = /tools\/test-gate\/src\/(main|hosted)\.ts|npm run gate\b/;
const FETCH = /^git update-ref "\$AOS_GATE_DESTINATION" HEAD\^1$/;

export function assertDestinationPointed(source: string): void {
  const gate = JSON.parse(readFileSync(join(ROOT, 'tools/test-gate/gate.json'), 'utf8')) as {
    destination: string;
  };
  let jobs = 0;
  for (const [id, job] of Object.entries(workflow(source).jobs)) {
    const at = job.steps.findIndex((step) => RUNS_GATE.test(step.run ?? ''));
    if (at === -1) continue;
    jobs += 1;
    const fetch = job.steps.findIndex((step) => FETCH.test(step.run ?? ''));
    assert.ok(fetch !== -1 && fetch < at, id + ': the gate runs without its destination pointed before it');
    const reference = job.steps[fetch]!.env?.['AOS_GATE_DESTINATION'];
    assert.equal(reference, gate.destination, id + ': not the reference of gate.json');
  }
  assert.ok(jobs > 0, 'no job runs the gate');
}

Then('every job that runs the gate points the destination of gate.json before it', function () {
  assertDestinationPointed(text(this));
});

Then('a copy of the workflow {word} is refused', function (fault: string) {
  const doc = parse(text(this)) as {
    jobs: Record<string, { steps?: { name?: string; run?: string; env?: Record<string, string> }[] }>;
  };
  const job = Object.values(doc.jobs).find((candidate) =>
    (candidate.steps ?? []).some((step) => RUNS_GATE.test(step.run ?? '')),
  );
  assert.ok(job?.steps);
  const at = job.steps.findIndex((step) => FETCH.test(step.run ?? ''));
  assert.ok(at !== -1);
  const fetch = job.steps[at]!;
  switch (fault) {
    case 'without-the-fetch':
      job.steps.splice(at, 1);
      break;
    case 'with-the-fetch-after-the-gate':
      job.steps.splice(at, 1);
      job.steps.push(fetch);
      break;
    case 'with-the-branch-written-into-the-command':
      fetch.run = 'git update-ref "${{ env.AOS_GATE_DESTINATION }}" HEAD^1';
      break;
    case 'with-the-live-branch-fetched':
      fetch.run = 'git fetch --quiet --no-tags --depth=2 origin "+refs/heads/main:$AOS_GATE_DESTINATION"';
      break;
    case 'with-another-branch':
      fetch.env = { AOS_GATE_DESTINATION: 'refs/remotes/origin/feat/gate-1a' };
      break;
    default:
      assert.fail(fault);
  }
  assert.throws(() => assertDestinationPointed(stringify(doc)));
});

const hostInstaller =
  '"$GITHUB_WORKSPACE/aos" -- sh "$GITHUB_WORKSPACE/tools/runtime/install-host-packages.sh"';

function assertHostInstall(steps: Workflow['jobs'][string]['steps'], bench: boolean, job: string): void {
  const lines = steps.flatMap((step) =>
    (step.run ?? '').split('\n').map((line) => ({ command: line.trim(), condition: step.if })),
  );
  const invocation = hostInstaller + (bench ? ' bench' : ' gate');
  const installers = lines.filter(({ command }) => command === invocation);
  assert.equal(installers.length, 1, job + ' installer count');
  assert.equal(
    installers[0]!.condition,
    bench ? "runner.os == 'Linux'" : undefined,
    job + ' installer condition',
  );
  const commands = lines.map(({ command }) => command);
  assert.ok(commands.indexOf(invocation) < commands.indexOf('/usr/lib/postgresql/17/bin/postgres --version'));
  assert.ok(commands.every((line) => !/\bapt(?:-get)?\b|apt\.postgresql\.org\.sh/.test(line)));
}

Then('a disabled package installer with trailing whitespace is rejected', function () {
  const steps = [
    { if: 'false', run: hostInstaller + ' gate  ' },
    { run: '/usr/lib/postgresql/17/bin/postgres --version' },
  ];
  assert.throws(() => assertHostInstall(steps, false, 'fixture'), /installer condition/);
});

Then('the Linux package jobs use their shared host installer', function () {
  for (const [file, jobs] of Object.entries({
    'gate-run.yml': ['gate-linux-cucumber'],
    'gate-lane.yml': ['work'],
    'bench-sandbox.yml': ['bench'],
  })) {
    const doc = workflow(readFileSync(join(ROOT, '.github/workflows', file), 'utf8'));
    for (const id of jobs) {
      assertHostInstall(doc.jobs[id]?.steps ?? [], file === 'bench-sandbox.yml', file + '/' + id);
    }
  }
});

Then(
  'the {word} package install with {word} failure uses only its required archives',
  function (mode: string, failure: string) {
    const dir = mkdtempSync(join(tmpdir(), 'apt-scope-'));
    const ubuntu =
      'Types: deb\nURIs: https://example.invalid/ubuntu\nSuites: noble\nComponents: main universe\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg';
    const pgdg =
      'Types: deb\nURIs: https://apt.postgresql.org/pub/repos/apt\nSuites: noble-pgdg\nComponents: main\nSigned-By: /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc\n';
    try {
      writeFileSync(join(dir, 'ubuntu'), ubuntu);
      writeFileSync(
        join(dir, 'cp'),
        [
          '#!/bin/sh',
          'set -eu',
          'test "$#" = 2 && test "$1" = /etc/apt/sources.list.d/ubuntu.sources || exit 2',
          'exec /bin/cp "$FIXTURE/ubuntu" "$2"',
          '',
        ].join('\n'),
        { mode: 0o700 },
      );
      writeFileSync(
        join(dir, 'sudo'),
        [
          '#!/bin/sh',
          'set -eu',
          'test "$1" = apt-get',
          'test "$2" = -o',
          'test "$4" = -o',
          'test "$3" = Dir::Etc::sourcelist=/dev/null',
          'parts=${5#Dir::Etc::sourceparts=}',
          'shift 5',
          'phase=ubuntu',
          'if [ -f "$parts/pgdg.sources" ]; then phase=pgdg; fi',
          'ls -1 "$parts" > "$FIXTURE/$phase-$1.files"',
          'for source in "$parts"/*.sources; do /bin/cp "$source" "$FIXTURE/$phase-$1-${source##*/}"; done',
          'echo "$phase $*" >> "$FIXTURE/commands"',
          'if [ "$FAILURE" = "$phase-$1" ]; then exit 37; fi',
          '',
        ].join('\n'),
        { mode: 0o700 },
      );
      const result = spawnSync('/bin/sh', [join(ROOT, 'tools/runtime/install-host-packages.sh'), mode], {
        env: { PATH: dir + ':/usr/bin:/bin', TMPDIR: dir, FIXTURE: dir, FAILURE: failure },
        encoding: 'utf8',
      });
      const commands = [
        'ubuntu update --error-on=any',
        'ubuntu install -y --no-install-recommends bubblewrap socat ripgrep postgresql-common',
        'pgdg update --error-on=any',
        'pgdg install -y --no-install-recommends postgresql-17' +
          (mode === 'gate' ? ' postgresql-17-pgvector' : ''),
      ];
      const failed = commands.findIndex((cmd) => cmd.split(' ').slice(0, 2).join('-') === failure);
      const expected = failed < 0 ? commands : commands.slice(0, failed + 1);
      assert.equal(result.status, failed < 0 ? 0 : 37, result.stderr);
      assert.deepEqual(readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n'), expected);
      for (const line of expected) {
        const [phase, action] = line.split(' ');
        const saved = join(dir, phase + '-' + action);
        const names = readFileSync(saved + '.files', 'utf8')
          .trim()
          .split('\n');
        assert.deepEqual(names, phase === 'ubuntu' ? ['ubuntu.sources'] : ['pgdg.sources', 'ubuntu.sources']);
        assert.equal(readFileSync(saved + '-ubuntu.sources', 'utf8'), ubuntu);
        if (phase === 'pgdg') assert.equal(readFileSync(saved + '-pgdg.sources', 'utf8'), pgdg);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

Then(
  'a run of the gate holds {int} runners at most, and {int} if the lanes did not wait for the suite',
  (held: number, before: number) => {
    const text = readFileSync(join(ROOT, '.github/workflows/gate-run.yml'), 'utf8');
    const waits = '    needs: [gate-linux-plan, gate-linux-cucumber, gate-linux-first]\n';
    const early = text.replace(waits, '    needs: [gate-linux-plan, gate-linux-first]\n');
    assert.notEqual(early, text);
    const [now, then] = [text, early].map((one) => workflow(one).jobs);
    assert.deepEqual(
      [runnersAtOnce(now!, Object.keys(now!)), runnersAtOnce(then!, Object.keys(then!))],
      [held, before],
    );
  },
);

Then(
  'a run of the gate would hold {int} runners if each lane opened a matrix of {int} jobs',
  (held: number, copies: number) => {
    const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
    const { jobs } = workflow(read('.github/workflows/gate-run.yml'));
    const divided = (path: string) => {
      if (path !== GATE_LANE_CALL) return read(path);
      const lane = read(path);
      const matrix = `  work:\n    strategy: { max-parallel: ${copies}, matrix: { half: [1, 2] } }\n`;
      const edited = lane.replace('\n  work:\n', '\n' + matrix);
      assert.notEqual(edited, lane);
      return edited;
    };
    assert.equal(runnersAtOnce(jobs, Object.keys(jobs), divided), held);
  },
);
