import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseIntent } from '@architect-os/contracts';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { runScheduledWatch } from '../../tools/watch/src/main.js';
import { ROOT, Then } from './helpers.js';

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const workflow = () => parse(read('.github/workflows/watch.yml'));
const trigger =
  "${{ !cancelled() && github.event_name == 'schedule' && github.ref == 'refs/heads/main' && github.repository == 'cdeust/architect-os' && (needs.watch.result == 'failure' || needs.advisories.result == 'failure') }}";
const identity = { run: '${{ github.run_id }}', attempt: '${{ github.run_attempt }}' };
const expected = {
  AOS_WATCH_RUN: '${{ needs.watch.outputs.run }}',
  AOS_WATCH_ATTEMPT: '${{ needs.watch.outputs.attempt }}',
  AOS_ADVISORIES_RUN: '${{ needs.advisories.outputs.run }}',
  AOS_ADVISORIES_ATTEMPT: '${{ needs.advisories.outputs.attempt }}',
  AOS_WATCH_RESULT: '${{ needs.watch.result }}',
  AOS_ADVISORIES_RESULT: '${{ needs.advisories.result }}',
  AOS_ADVISORY_OBSERVATION: '${{ needs.advisories.outputs.advisory_observation }}',
};
const script = `./aos -- bash -e -o pipefail <<'ADMITTED'
node --import tsx tools/watch/src/hosted.ts
shopt -s nullglob
drafts=("$ARCHITECT_OS_RUN_DIR"/state/watch-intents/*.intent.md)
case "\${#drafts[@]}" in
  0) ;;
  1) printf 'draft=%s\\n' "\${drafts[0]}" >> "$GITHUB_OUTPUT" ;;
  *) exit 2 ;;
esac
ADMITTED`;
Then('the Watch handoff is a read-only dependency of the two detector jobs', () => {
  const { jobs, permissions } = workflow();
  assert.deepEqual(permissions, { contents: 'read' });
  assert.deepEqual(jobs.watch.outputs, identity);
  assert.deepEqual(jobs.advisories.outputs, {
    ...identity,
    advisory_observation: '${{ steps.advisory.outputs.advisory_observation }}',
  });
  const job = jobs.maintain;
  assert.ok(job, 'missing hosted Watch handoff');
  assert.deepEqual(job.needs, ['watch', 'advisories']);
  assert.equal(job.if, trigger);
  assert.equal(job.permissions, undefined);
  assert.equal(job['continue-on-error'], undefined);
  assert.deepEqual(job.steps.slice(0, 4), jobs.watch.steps.slice(0, 4));
  assert.equal(job.steps.length, 7);
  const [, , , , build, hold, publish] = job.steps;
  assert.equal(build.run, './aos -- npm exec --no -- tsc -b tools/watch');
  assert.deepEqual(hold.env, expected);
  assert.equal(hold.id, 'hold');
  assert.equal(hold.run.trimEnd(), script);
  assert.equal(publish.if, "${{ success() && steps.hold.outputs.draft != '' }}");
  assert.match(publish.uses, /^actions\/upload-artifact@[0-9a-f]{40}$/);
  assert.deepEqual(publish.with, {
    name: 'watch-intent-${{ github.run_id }}-${{ github.run_attempt }}',
    path: '${{ steps.hold.outputs.draft }}',
    'if-no-files-found': 'error',
  });
});

const observation = (finding = 'confirmed', attempt = '2') =>
  JSON.stringify({
    workflow: 'watch.yml',
    job: 'advisories',
    observedUtcDay: '2026-12-10',
    receipt: JSON.stringify({
      version: 1,
      detector: 'advisories',
      run: '400',
      attempt,
      exitCode: finding === 'clear' ? 0 : 1,
      finding,
    }),
  });
const scope = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'cdeust/architect-os',
  GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main',
  GITHUB_EVENT_NAME: 'schedule',
  GITHUB_JOB: 'maintain',
  GITHUB_RUN_ID: '400',
  GITHUB_RUN_ATTEMPT: '2',
  AOS_WATCH_RUN: '400',
  AOS_WATCH_ATTEMPT: '2',
  AOS_ADVISORIES_RUN: '400',
  AOS_ADVISORIES_ATTEMPT: '2',
  AOS_WATCH_RESULT: 'success',
  AOS_ADVISORIES_RESULT: 'failure',
  AOS_ADVISORY_OBSERVATION: observation(),
};
function draft(text: string) {
  const form = parseIntentForm(JSON.parse(read('tools/plan/intent-form.json')));
  assert.match(text, /^Status: draft$/m);
  assert.match(text, /Detected by watch\.yml, job advisories, run 400, attempt 2, on 2026-12-10\./);
  assert.throws(() => parseIntent(form, text), /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/);
  assert.ok(parseIntent(form, text.replace(/^Status: draft$/m, 'Status: ready')));
}
Then('the hosted Watch step delivers the recorded draft but the ordinary Watch CLI cannot', function () {
  const dir = mkdtempSync(join(tmpdir(), 'watch-output-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'out');
  const held = workflow().jobs.maintain?.steps[5].run.trimEnd();
  assert.equal(held, script);
  const env = { ...process.env, ...scope, GITHUB_OUTPUT: output };
  const ordinary = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'tools/watch/src/cli.ts', 'maintain', '400', '2'],
    { cwd: ROOT, env, encoding: 'utf8' },
  );
  assert.equal(ordinary.status, 2, ordinary.stderr);
  assert.match(ordinary.stderr, /MAINTAIN_HOST_UNAVAILABLE/);
  assert.ok(!existsSync(output));
  const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', held], {
    cwd: ROOT,
    env,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const file = readFileSync(output, 'utf8');
  assert.match(file, /^draft=[^\n]+\/state\/watch-intents\/advisories\.intent\.md\n$/);
  draft(readFileSync(file.slice(6, -1), 'utf8'));
});

// Exercise the same composition in-process so each decision is judged in both mutation and replay.
async function handoff(root: string, changes: NodeJS.ProcessEnv = {}, args: string[] = []) {
  const out: string[] = [],
    err: string[] = [];
  const code = await runScheduledWatch({
    env: { ...scope, ARCHITECT_OS_RUN_DIR: root, ...changes },
    argv: ['node', 'hosted.ts', ...args],
    cwd: () => ROOT,
    stdout: { write: (text: string) => out.push(text) },
    stderr: { write: (text: string) => err.push(text) },
  });
  return { code, out: out.join(''), err: err.join('') };
}
Then('a hosted draft remains held, belongs to one attempt and cannot be overwritten', async function () {
  const root = mkdtempSync(join(tmpdir(), 'watch-handoff-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'state'));
  const r = await handoff(root);
  assert.equal(r.code, 0);
  assert.equal(r.err, '');
  assert.match(r.out, /record watch-sources success record 2026-12-10 run 400 attempt 2/);
  assert.match(r.out, /queue advisories held for the operator's triage: advisories.intent.md/);
  const dir = join(root, 'state', 'watch-intents');
  assert.deepEqual(readdirSync(dir), ['advisories.intent.md']);
  const path = join(dir, 'advisories.intent.md');
  const held = readFileSync(path, 'utf8');
  draft(held);
  assert.deepEqual(await handoff(root), {
    code: 3,
    err: 'architect-os watch: MAINTAIN_HOST_ERROR\n',
    out: '',
  });
  assert.equal(readFileSync(path, 'utf8'), held);
});
Then(
  'a wrong job or stale or unconfirmed observation cannot reach the hosted draft queue',
  async function () {
    const root = mkdtempSync(join(tmpdir(), 'watch-handoff-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const unscoped: [NodeJS.ProcessEnv, string[]][] = [
      [{ GITHUB_ACTIONS: 'false' }, []],
      [{ GITHUB_REPOSITORY: 'example/other' }, []],
      [{ GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/topic' }, []],
      [{ GITHUB_JOB: 'watch' }, []],
      [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, []],
      [{}, ['maintain', '400', '2']],
    ];
    for (const [changes, args] of unscoped) {
      const r = await handoff(root, changes, args);
      assert.deepEqual(r, { code: 2, out: '', err: 'architect-os watch: MAINTAIN_HOST_UNAVAILABLE\n' });
    }
    assert.deepEqual(readdirSync(root), []);
    const cases: [NodeJS.ProcessEnv, number, RegExp][] = [
      [{ AOS_ADVISORIES_RESULT: 'success' }, 0, /advisories success record/],
      [{ AOS_ADVISORIES_RESULT: 'cancelled' }, 0, /advisories cancelled record/],
      [{ AOS_ADVISORIES_RESULT: 'skipped' }, 0, /advisories skipped record/],
      [{ AOS_ADVISORY_OBSERVATION: observation('confirmed', '3') }, 2, /MAINTAIN_DATE_UNAVAILABLE/],
      [
        { GITHUB_RUN_ID: '401', AOS_WATCH_RUN: '401', AOS_ADVISORIES_RUN: '401' },
        2,
        /MAINTAIN_DATE_UNAVAILABLE/,
      ],
      [
        { GITHUB_RUN_ATTEMPT: '3', AOS_WATCH_ATTEMPT: '3', AOS_ADVISORIES_ATTEMPT: '3' },
        2,
        /MAINTAIN_DATE_UNAVAILABLE/,
      ],
      [{ AOS_ADVISORY_OBSERVATION: '' }, 2, /MAINTAIN_DATE_UNAVAILABLE/],
      [{ AOS_WATCH_RUN: '399' }, 2, /MAINTAIN_DETECTOR_MISSING: watch-sources/],
      [{ AOS_WATCH_ATTEMPT: undefined }, 2, /MAINTAIN_DETECTOR_MISSING: watch-sources/],
      [{ AOS_ADVISORIES_RUN: '399' }, 2, /MAINTAIN_DETECTOR_MISSING: advisories/],
      [{ AOS_ADVISORIES_ATTEMPT: '1' }, 2, /MAINTAIN_DETECTOR_MISSING: advisories/],
      [{ AOS_WATCH_RESULT: undefined }, 2, /MAINTAIN_DETECTOR_MISSING: watch-sources/],
      [{ AOS_ADVISORY_OBSERVATION: observation('unavailable') }, 0, /finding advisories unavailable/],
      [
        { AOS_WATCH_RESULT: 'failure', AOS_ADVISORY_OBSERVATION: observation('clear') },
        0,
        /diagnose watch-sources owed/,
      ],
    ];
    for (const [changes, expectedCode, message] of cases) {
      const run = mkdtempSync(join(root, 'attempt-'));
      mkdirSync(join(run, 'state'));
      const r = await handoff(run, changes);
      assert.equal(r.code, expectedCode);
      assert.match(r.out + r.err, message);
      assert.doesNotMatch(r.out, /queue advisories held/);
      assert.deepEqual(readdirSync(join(run, 'state', 'watch-intents')), []);
    }
  },
);

Then('an earlier Watch result is not credited to the attempt that reran only advisories', async function () {
  const root = mkdtempSync(join(tmpdir(), 'watch-retry-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const run = async (changed: NodeJS.ProcessEnv) => {
    const dir = mkdtempSync(join(root, 'attempt-'));
    mkdirSync(join(dir, 'state'));
    const outcome = await handoff(dir, changed);
    return { ...outcome, files: readdirSync(join(dir, 'state', 'watch-intents')) };
  };
  const originalWatch = { AOS_WATCH_RUN: '400', AOS_WATCH_ATTEMPT: '1', AOS_WATCH_RESULT: 'success' };
  const first = await run({
    ...originalWatch,
    GITHUB_RUN_ATTEMPT: '1',
    AOS_ADVISORIES_ATTEMPT: '1',
    AOS_ADVISORY_OBSERVATION: observation('confirmed', '1'),
  });
  assert.equal(first.code, 0);
  assert.match(first.out, /record watch-sources success record 2026-12-10 run 400 attempt 1/);
  assert.deepEqual(first.files, ['advisories.intent.md']);
  const partial = await run(originalWatch);
  assert.equal(partial.code, 2);
  assert.match(partial.err, /MAINTAIN_DETECTOR_MISSING: watch-sources/);
  assert.match(partial.out, /record watch-sources not-reported record 2026-12-10 run 400 attempt 2/);
  assert.doesNotMatch(partial.out, /watch-sources success|queue advisories held/);
  assert.deepEqual(partial.files, []);
});
