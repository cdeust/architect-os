import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { parseIntent } from '../../tools/plan/src/application/intent.js';
import {
  collectAdvisoryReceipt,
  type AuditRun,
} from '../../tools/watch/src/application/advisory-observation.js';
import { parseMaintainForm } from '../../tools/watch/src/infrastructure/maintain-form.js';
import { parseTiers } from '../../tools/watch/src/infrastructure/maintain-schema.js';
import {
  scheduledHostFromNeeds,
  type WatchSchedulerPort,
} from '../../tools/watch/src/infrastructure/scheduled-needs.js';
import { runWatch, watchDependencies } from '../../tools/watch/src/main.js';
import { Then } from './helpers.js';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const intentForm = () => read('../../tools/plan/intent-form.json');
const expected = { run: '400', attempt: '2' };
const observation = async (context: AuditRun, status: number, reportFound = status !== 0) => {
  const report = {
    auditReportVersion: 2,
    vulnerabilities: reportFound ? { sample: { severity: 'high' } } : {},
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
        moderate: 0,
        high: reportFound ? 1 : 0,
        critical: 0,
        total: reportFound ? 1 : 0,
      },
    },
  };
  const receipt = await collectAdvisoryReceipt(
    { observeOnce: async () => ({ kind: 'exited', status, report }) },
    context,
  );
  return JSON.stringify({
    workflow: 'watch.yml',
    job: 'advisories',
    observedUtcDay: '2026-12-10',
    receipt,
  });
};
const observed = (context: AuditRun, field: string, receipts: string | undefined) => ({
  workflow: 'watch.yml',
  context,
  watch: { workflow: 'watch.yml', job: 'watch', context, result: 'success' },
  advisories: {
    workflow: 'watch.yml',
    job: 'advisories',
    context,
    result: field,
    advisoryObservation: receipts,
  },
});
type Frame = Awaited<ReturnType<WatchSchedulerPort['readDirectDependencies']>>;
const execute = async (frame: Frame) => {
  const parsed = parseTiers(JSON.parse(read('../../tools/watch/maintain.json')));
  assert.ok(parsed.ok);
  const frames: AuditRun[] = [];
  const log: string[] = [];
  const err: string[] = [];
  const draft: { name: string; text: string }[] = [];
  const h = scheduledHostFromNeeds(
    {
      readDirectDependencies: async (input) => {
        frames.push(input);
        return frame;
      },
    },
    {
      tiers: parsed.value,
      parseForm: parseMaintainForm,
      repository: {
        exists: () => true,
        read: intentForm,
        write: () => assert.fail('never write to source'),
      },
      queue: {
        exists: () => false,
        read: () => undefined,
        write: (name, text) => draft.push({ name, text }),
      },
    },
  );
  const deps = watchDependencies({
    argv: ['node', 'watch', 'maintain', expected.run, expected.attempt],
    cwd: () => '/virtual',
    stdout: { write: (l) => log.push(l) },
    stderr: { write: (l) => err.push(l) },
  });
  const code = await runWatch({
    ...deps,
    maintainHost: h,
    fetch: () => assert.fail('never network'),
    clock: () => new Date('2026-12-14T00:00:00Z'),
  });
  assert.deepEqual(frames, [expected]);
  return { code, log, err, draft };
};
Then('a typed advisory observation reaches the existing Plan reader only as a draft', async () => {
  const packed = await observation(expected, 1);
  const ready = await execute(observed(expected, 'failure', packed.padEnd(1024)));
  assert.equal(ready.code, 0);
  assert.equal(ready.draft.length, 1);
  const [draft] = ready.draft;
  assert.ok(draft);
  assert.equal(draft.name, 'advisories.intent.md');
  assert.match(draft.text, /run 400, attempt 2, on 2026-12-10/);
  const schema = parseIntentForm(JSON.parse(intentForm()));
  assert.throws(() => parseIntent(schema, draft.text), /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/);
  assert.ok(parseIntent(schema, draft.text.replace(/^Status: draft$/m, 'Status: ready')));
  const clear = await execute(observed(expected, 'success', await observation(expected, 0)));
  assert.equal(clear.code, 0);
  assert.equal(clear.draft.length, 0);
});
Then('a foreign or malformed scheduled observation never supplies a draft', async () => {
  const packed = await observation(expected, 1),
    canonical = observed(expected, 'failure', packed);
  const missingDate = /record advisories failure record unknown run 400 attempt 2/;
  const watchNotReported = /record watch-sources not-reported record 2026-12-10/;
  const modified: [Frame, number, RegExp][] = [
    [undefined, 2, /record watch.yml provenance unavailable/],
    [{ ...canonical, context: { ...expected, run: '401' } }, 2, /record watch.yml provenance unavailable/],
    [{ ...canonical, context: { ...expected, attempt: '3' } }, 2, /record watch.yml provenance unavailable/],
    [{ ...canonical, workflow: 'foreign.yml' }, 2, /record watch.yml provenance unavailable/],
    [observed(expected, 'failure', undefined), 2, missingDate],
    [observed(expected, 'failure', await observation({ ...expected, attempt: '3' }, 1)), 2, missingDate],
    [observed(expected, 'cancelled', packed), 0, /record advisories cancelled record/],
    [{ ...canonical, watch: undefined }, 2, watchNotReported],
    [{ ...canonical, watch: { ...canonical.watch, workflow: 'other.yml' } }, 2, watchNotReported],
    [
      { ...canonical, advisories: { ...canonical.advisories, context: { ...expected, attempt: '3' } } },
      2,
      /record advisories not-reported record unknown/,
    ],
    [
      { ...canonical, advisories: { ...canonical.advisories, job: 'watch' } },
      2,
      /record advisories not-reported record unknown/,
    ],
  ];
  const claims = JSON.parse(packed);
  for (const bad of [
    '{',
    'null',
    '[]',
    '1',
    packed.padEnd(1025),
    JSON.stringify({ ...claims, extra: true }),
    JSON.stringify({ ...claims, workflow: 'other.yml' }),
    JSON.stringify({ ...claims, job: 'watch' }),
    JSON.stringify({ ...claims, observedUtcDay: 20261210 }),
    JSON.stringify({ ...claims, observedUtcDay: '2026-02-29' }),
    JSON.stringify({ ...claims, receipt: 1 }),
  ]) {
    modified.push([observed(expected, 'failure', bad), 2, missingDate]);
  }
  for (const [snapshot, status, line] of modified) {
    const x = await execute(snapshot);
    assert.equal(x.code, status);
    assert.equal(x.draft.length, 0);
    assert.match(x.log.join(''), line);
    assert.ok(x.log.every((l) => !l.startsWith('queue ')));
  }
});

Then('an unavailable advisory observation retains the date of its own attempt', async () => {
  for (const [result, status] of [
    ['failure', 3],
    ['success', 0],
  ] as const) {
    const x = await execute(observed(expected, result, await observation(expected, status, true)));
    assert.equal(x.code, 0);
    assert.deepEqual(x.err, []);
    assert.deepEqual(x.draft, []);
    const log = x.log.join('');
    assert.match(log, new RegExp(`record advisories ${result} record 2026-12-10 run 400 attempt 2`));
    assert.match(log, /advisories.*(unavailable|not confirmed)/);
    assert.doesNotMatch(log, /observation date unavailable/);
  }
});
