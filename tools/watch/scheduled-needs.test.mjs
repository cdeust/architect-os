import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { parseIntent } from '../plan/src/application/intent.ts';
import { runWatch, watchDependencies } from './src/main.ts';
import { scheduledHostFromNeeds } from './src/infrastructure/scheduled-needs.ts';
import { parseMaintainForm } from './src/infrastructure/maintain-form.ts';
import { parseTiers } from './src/infrastructure/maintain-schema.ts';
import { publishObservation } from './advisory-output.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const form = read('../plan/intent-form.json');
const parsed = parseTiers(JSON.parse(read('./maintain.json')));
assert.ok(parsed.ok);
const expected = { run: '400', attempt: '2' };
const emitter = async (context, status, reportFound = status !== 0) => {
  let output;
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
  const statement = Buffer.from(JSON.stringify(report) + '\nARCHITECT_OS_AUDIT_EXIT=' + status + '\n');
  await publishObservation([statement], {
    ...context,
    workflowRef: 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main',
    repository: 'cdeust/architect-os',
    job: 'advisories',
    trigger: 'schedule',
    now: () => new Date('2026-12-10T12:00:00Z'),
    emit: (_, s) => (output = s),
    log: () => {},
  });
  return output;
};
const observed = (context, field, receipts) => ({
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
const execute = async (frame) => {
  const frames = [],
    log = [],
    err = [],
    draft = [];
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
      repository: { exists: () => true, read: () => form, write: () => assert.fail('never write to source') },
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
test('real producer emission crosses direct typed dependency, CLI and existing Plan reader only as draft', async () => {
  const ready = await execute(observed(expected, 'failure', await emitter(expected, 1)));
  assert.equal(ready.code, 0);
  assert.equal(ready.draft.length, 1);
  assert.equal(ready.draft[0].name, 'advisories.intent.md');
  assert.match(ready.draft[0].text, /run 400, attempt 2, on 2026-12-10/);
  const schema = parseIntentForm(JSON.parse(form));
  assert.throws(() => parseIntent(schema, ready.draft[0].text), /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/);
  assert.ok(parseIntent(schema, ready.draft[0].text.replace(/^Status: draft$/m, 'Status: ready')));
  const clear = await execute(observed(expected, 'success', await emitter(expected, 0)));
  assert.equal(clear.code, 0);
  assert.equal(clear.draft.length, 0);
});
test('job context determines eligibility, not receipt self-assertions or a generic failure', async () => {
  const packed = await emitter(expected, 1),
    canonical = observed(expected, 'failure', packed);
  const modified = [
    [undefined, 2, /record watch.yml provenance unavailable/],
    [{ ...canonical, context: { ...expected, attempt: '3' } }, 2, /record watch.yml provenance unavailable/],
    [{ ...canonical, workflow: 'foreign.yml' }, 2, /record watch.yml provenance unavailable/],
    [
      observed(expected, 'failure', undefined),
      2,
      /record advisories failure record unknown run 400 attempt 2/,
    ],
    [
      observed(expected, 'failure', 'x'.repeat(1025)),
      2,
      /record advisories failure record unknown run 400 attempt 2/,
    ],
    [
      observed(expected, 'failure', packed.replace('"workflow":"watch.yml"', '"workflow":"other.yml"')),
      2,
      /record advisories failure record unknown run 400 attempt 2/,
    ],
    [
      observed(
        expected,
        'failure',
        packed.replace('"observedUtcDay":"2026-12-10"', '"observedUtcDay":"2026-02-29"'),
      ),
      2,
      /record advisories failure record unknown run 400 attempt 2/,
    ],
    [
      observed(expected, 'failure', await emitter({ ...expected, attempt: '3' }, 1)),
      2,
      /record advisories failure record unknown run 400 attempt 2/,
    ],
    [observed(expected, 'cancelled', packed), 0, /record advisories cancelled record/],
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
  for (const [snapshot, status, line] of modified) {
    const x = await execute(snapshot);
    assert.equal(x.code, status);
    assert.equal(x.draft.length, 0);
    assert.match(x.log.join(''), line);
    assert.ok(x.log.every((l) => !l.startsWith('queue ')));
  }
});

test('a same-attempt unavailable product is not an unknown observation date', async () => {
  for (const [result, status] of [
    ['failure', 3],
    ['success', 0],
  ]) {
    const x = await execute(observed(expected, result, await emitter(expected, status, true)));
    assert.equal(x.code, 0);
    assert.deepEqual(x.err, []);
    assert.deepEqual(x.draft, []);
    const log = x.log.join('');
    assert.match(log, new RegExp(`record advisories ${result} record 2026-12-10 run 400 attempt 2`));
    assert.match(log, /advisories.*(unavailable|not confirmed)/);
    assert.doesNotMatch(log, /observation date unavailable/);
  }
});
