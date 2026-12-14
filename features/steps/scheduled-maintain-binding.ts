import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Then } from '@cucumber/cucumber';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { parseIntent } from '@architect-os/contracts';
import { parseMaintainForm } from '../../tools/watch/src/infrastructure/maintain-form.js';
import { parseTiers } from '../../tools/watch/src/infrastructure/maintain-schema.js';
import { collectAdvisoryReceipt } from '../../tools/watch/src/application/advisory-observation.js';
const read = (p: string): unknown => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const committed = () => {
  const t = parseTiers(read('../../tools/watch/maintain.json'));
  assert.ok(t.ok);
  const detector = t.value.detectors.find((d) => d.failure === 'queue');
  assert.ok(detector?.failure === 'queue');
  return { tiers: t.value, detector, form: read('../../tools/plan/intent-form.json') };
};
import { applyScheduledWatch } from '../../tools/watch/src/infrastructure/scheduled-maintain.js';
Then('only the configured watch job and matching receipt can reach the existing draft writer', async () => {
  const original = committed();
  const context = { run: '400', attempt: '2' };
  const report = {
    auditReportVersion: 2,
    vulnerabilities: { sample: { severity: 'high' } },
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 } },
  };
  const wire = await collectAdvisoryReceipt(
    { observeOnce: async () => ({ kind: 'exited', status: 1, report }) },
    context,
  );
  const unavail = await collectAdvisoryReceipt(
    { observeOnce: async () => ({ kind: 'unavailable' }) },
    context,
  );
  const empty = await collectAdvisoryReceipt(
    {
      observeOnce: async () => ({
        kind: 'exited',
        status: 0,
        report: {
          auditReportVersion: 2,
          vulnerabilities: {},
          metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
        },
      }),
    },
    context,
  );
  const rows = [
    { job: 'failure', wire, context, files: 1 },
    { job: 'success', wire: empty, context, files: 0 },
    { job: 'failure', wire: unavail, context, files: 0 },
    { job: 'failure', wire: undefined, context, files: 0 },
    { job: 'failure', wire, context: { ...context, attempt: '3' }, files: 0 },
    { job: 'success', wire, context, files: 0 },
    { job: 'cancelled', wire, context, files: 0 },
    { job: 'bad', wire, context, files: 0, refusal: true },
  ];
  for (const r of rows) {
    const records: string[] = [],
      files: string[] = [];
    const apply = () =>
      applyScheduledWatch(
        {
          context: r.context,
          jobs: new Map([
            ['watch', 'success'],
            ['advisories', r.job],
          ]),
          advisoryReceipt: r.wire,
        },
        '2026-12-10',
        {
          tiers: original.tiers,
          record: (l) => records.push(l),
          parseForm: parseMaintainForm,
          repository: {
            exists: () => true,
            read: () => JSON.stringify(original.form),
            write: () => assert.fail('never write to source'),
          },
          queue: {
            exists: () => false,
            read: () => undefined,
            write: (p, t) => {
              assert.equal(p, 'advisories.intent.md');
              files.push(t);
            },
          },
        },
      );
    if (r.refusal) assert.throws(apply, /MAINTAIN_DETECTOR_MISSING/);
    else apply();
    assert.equal(files.length, r.files);
    assert.equal(records.filter((l) => l.startsWith('queue ')).length, r.files);
    assert.deepEqual(
      records.filter((l) => l.startsWith('record ')).map((l) => l.split(' ')[1]),
      original.tiers.detectors.filter((d) => d.workflow === 'watch.yml').map((d) => d.id),
    );
    if (files.length)
      assert.throws(
        () => parseIntent(parseIntentForm(original.form), files[0]!),
        /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/,
      );
  }
  const entries: string[] = [];
  assert.throws(
    () =>
      applyScheduledWatch(
        {
          context,
          jobs: new Map([
            ['watch', 'success'],
            ['advisories', 'failure'],
          ]),
          advisoryReceipt: wire,
        },
        '2026-12-10',
        {
          tiers: { detectors: [{ ...original.detector, workflow: 'different.yml' }] },
          parseForm: parseMaintainForm,
          record: (l) => entries.push(l),
          repository: {
            exists: () => false,
            read: () => assert.fail('must not render'),
            write: () => assert.fail('must not write'),
          },
          queue: {
            exists: () => false,
            read: () => undefined,
            write: () => assert.fail('same job name in another workflow cannot create a draft'),
          },
        },
      ),
    /MAINTAIN_DETECTOR_MISSING/,
  );
  assert.equal(entries.filter((l) => l.startsWith('queue ')).length, 0);
});
