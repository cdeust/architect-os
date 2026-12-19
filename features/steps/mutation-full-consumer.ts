import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { Then } from './helpers.js';
import { read } from './mutation-maintain.js';

// The judge of mutation-full.yml and Maintain after it: what the judge exports, and the one draft Maintain holds.

/** A job or a step of the workflow, read as YAML: its shape is what these checks hold. */
type Job = any;

/** The outputs of the judge, each a step outcome or output Maintain reads. */
function assertJudgeOutputs(producer: Job): void {
  assert.deepEqual(producer.outputs, {
    run: '${{ github.run_id }}',
    attempt: '${{ github.run_attempt }}',
    refused: '${{ steps.refused.outcome }}',
    replay: '${{ steps.replay.outcome }}',
    compare: '${{ steps.compare.outcome }}',
    export: '${{ steps.exports.outcome }}',
    upload: '${{ steps.archive.outcome }}',
    observation: '${{ steps.exports.outputs.mutation_observation }}',
    artifact: '${{ steps.archive.outputs.artifact-id }}',
    archive: '${{ steps.archive.outputs.artifact-digest }}',
  });
  assert.equal(producer['continue-on-error'], undefined);
  assert.deepEqual(
    producer.steps.slice(-4).map((s: any) => s.id),
    ['replay', 'compare', 'exports', 'archive'],
  );
}

/** The last steps of the judge: the replay, the comparison, the refusal and the export of the claim. */
function assertJudgeSteps(producer: Job): void {
  const [replay, compare, exp] = producer.steps.slice(-4);
  // The outcome Maintain reads as `replay` is the judge of rule 7 over the receipts of every lane.
  assert.equal(
    replay.run,
    'sh tools/runtime/gate-job.sh -- node --import tsx tools/test-gate/src/hosted.ts collect "$AOS_ANNOUNCED_LANES"',
  );
  assert.equal(
    compare.run,
    'sh tools/runtime/gate-job.sh -- node --import tsx tools/test-gate/src/main.ts debt compare',
  );
  // The registry is compared with an aggregate only the collect step of this job formed, green or red.
  assert.equal(
    compare.if,
    "(success() || failure()) && (steps.replay.outcome == 'success' || steps.replay.outcome == 'failure')",
  );
  assert.equal(compare.env.AOS_FULL_REPLAY, '${{ steps.replay.outcome }}');
  // The claim the judge exports is the comparison's, or the refusal's when its estimate refused the pass.
  assert.equal(
    exp.env.AOS_FULL_COMPARISON,
    '${{ steps.compare.outputs.mutation_observation_sha256 || steps.refused.outputs.mutation_observation_sha256 }}',
  );
  const refused = producer.steps.find((step: any) => step.id === 'refused');
  assert.equal(
    refused.run,
    'sh tools/runtime/gate-job.sh -- node --import tsx tools/test-gate/src/hosted.ts refused',
  );
  assert.equal(refused.if, undefined);
  assert.equal(exp.run, 'sh tools/runtime/gate-job.sh -- node tools/test-gate/report-files.mjs publish');
}

/** The archive of the judge's reports: a retried upload never collides with the first artifact. */
function assertArchive(archive: Job): void {
  assert.equal(archive.with.overwrite, undefined);
  const attempts =
    /^\$\{\{ github\.run_attempt == '1' && '([^']+)' \|\| format\('([^']+)', github\.run_attempt\) \}\}$/.exec(
      archive.with.name,
    );
  assert.ok(attempts, 'a retried upload must not collide with the first artifact');
  const names = [1, 2, 3].map((n) => (n === 1 ? attempts[1] : attempts[2]!.replace('{0}', String(n))));
  assert.deepEqual(names, ['mutation-full-reports', 'mutation-full-reports-2', 'mutation-full-reports-3']);
  assert.equal(archive.with.path, '${{ steps.exports.outputs.reports }}/');
}

/** Maintain runs after a red judge of the scheduled pass of main alone, and reads every output of the judge. */
function assertMaintainReads(producer: Job, hold: Job, consumer: Job): void {
  assert.equal(
    hold.if,
    "${{ !cancelled() && github.event_name == 'schedule' && github.ref == 'refs/heads/main' && github.repository == 'cdeust/architect-os' && needs.mutation-full.result == 'failure' }}",
  );
  assert.deepEqual(hold.needs, ['mutation-full']);
  assert.equal(hold.permissions, undefined);
  assert.equal(hold['continue-on-error'], undefined);
  for (const job of [producer, hold])
    for (const step of job.steps) assert.equal(step['continue-on-error'], undefined);
  assert.ok(consumer.run.includes('node --import tsx tools/watch/src/hosted.ts'));
  assert.equal(consumer.env.AOS_MUTATION_RESULT, '${{ needs.mutation-full.result }}');
  for (const name of Object.keys(producer.outputs))
    assert.equal(
      consumer.env['AOS_MUTATION_' + name.toUpperCase()],
      '${{ needs.mutation-full.outputs.' + name + ' }}',
    );
}

/** The drafts Maintain may leave, with the exit of the hold and what it keeps of them. */
const HOLDS = [
  [[], 0, []],
  [['mutation-full.intent.md'], 0, ['mutation-full.intent.md']],
  [['mutation-full-refused.intent.md'], 0, ['mutation-full-refused.intent.md']],
  [['advisories.intent.md'], 2, []],
  [['mutation-full.intent.md', 'mutation-full-refused.intent.md'], 2, []],
] as const;

/** The hold script run on `drafts`: it exits `status` and keeps `held`, under their own names. */
function assertHold(script: string, hold: (typeof HOLDS)[number]): void {
  const [drafts, status, held] = hold;
  const run = mkdtempSync(join(tmpdir(), 'full-hold-'));
  try {
    mkdirSync(join(run, 'state', 'watch-intents'), { recursive: true });
    mkdirSync(join(run, 'reports'));
    for (const name of drafts) writeFileSync(join(run, 'state', 'watch-intents', name), name);
    writeFileSync(join(run, 'output'), '');
    const proc: SpawnSyncReturns<string> = spawnSync('/bin/bash', ['-e', '-o', 'pipefail', '-c', script], {
      env: { PATH: process.env['PATH'] ?? '', ARCHITECT_OS_RUN_DIR: run, GITHUB_OUTPUT: join(run, 'output') },
      encoding: 'utf8',
    });
    assert.equal(proc.status, status, drafts.join(' ') + proc.stderr);
    assert.deepEqual(readdirSync(join(run, 'reports')), [...held], drafts.join(' '));
    for (const name of held) assert.equal(readFileSync(join(run, 'reports', name), 'utf8'), name);
    assert.equal(
      readFileSync(join(run, 'output'), 'utf8'),
      held.length ? 'held=yes\n' : '',
      drafts.join(' '),
    );
  } finally {
    rmSync(run, { recursive: true, force: true });
  }
}

/** The held draft is verified by the export of the judge, then published under the run that held it. */
function assertPublished(hold: Job, judge: Job): void {
  const [, verify, publish] = hold.steps.slice(-3);
  const [, , exp, archive] = judge.steps.slice(-4);
  assert.equal(verify.if, "${{ success() && steps.hold.outputs.held == 'yes' }}");
  assert.equal(verify.run, exp.run);
  assert.equal(publish.if, "${{ success() && steps.exports.outcome == 'success' }}");
  assert.equal(publish.uses, archive.uses);
  assert.deepEqual(publish.with, {
    name: 'watch-intent-${{ github.run_id }}-${{ github.run_attempt }}',
    path: '${{ steps.exports.outputs.reports }}/*.intent.md',
    'if-no-files-found': 'error',
  });
}

Then('the full mutation consumer depends only on the failed producer and verifies its export', () => {
  const wf = parse(read('.github/workflows/mutation-full.yml'));
  assert.deepEqual(wf.permissions, { contents: 'read' });
  // The plan and the lanes of the campaign (docs/design/journal/268.md), then the judge Maintain reads, then Maintain.
  assert.deepEqual(Object.keys(wf.jobs), [
    'mutation-full-plan',
    'mutation-full-lane',
    'mutation-full',
    'maintain',
  ]);
  const producer = wf.jobs['mutation-full'];
  const hold = wf.jobs.maintain;
  assertJudgeOutputs(producer);
  assertJudgeSteps(producer);
  assertArchive(producer.steps.at(-1));
  const [consumer] = hold.steps.slice(-3);
  assertMaintainReads(producer, hold, consumer);
  // The hold keeps the one draft Maintain wrote, under its own name, and refuses any other or a second one.
  const script: string | undefined = /tools\/watch\/src\/hosted\.ts\n([\s\S]*)\nADMITTED\n?$/.exec(
    consumer.run,
  )?.[1];
  assert.ok(script, consumer.run);
  for (const held of HOLDS) assertHold(script, held);
  assertPublished(hold, producer);
});
