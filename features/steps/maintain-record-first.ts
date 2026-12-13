import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Then } from '@cucumber/cucumber';
import { parseIntentForm } from '@architect-os/contracts/forms';
import { maintain } from '../../tools/watch/src/application/maintain.js';
import { advisoryFinding } from '../../tools/watch/src/domain/advisory-finding.js';
import { tierOf, type Finding, type Result } from '../../tools/watch/src/domain/maintain.js';
import { parseTiers } from '../../tools/watch/src/infrastructure/maintain-schema.js';
import { parseMaintainForm } from '../../tools/watch/src/infrastructure/maintain-form.js';
import { parseIntent, canonicalIntent } from '@architect-os/contracts';

const json = (url: string): unknown => JSON.parse(readFileSync(new URL(url, import.meta.url), 'utf8'));
const committed = () => {
  const tiers = parseTiers(json('../../tools/watch/maintain.json'));
  assert.ok(tiers.ok);
  const detector = tiers.value.detectors.find((d) => d.failure === 'queue');
  assert.ok(detector?.failure === 'queue');
  return { tiers: tiers.value, detector, form: json('../../tools/plan/intent-form.json') };
};
Then(
  'a synthetic npm v2 report with severity {string}, counted under {string}, and exit {int} gives {string}',
  (item: string, count: string, status: number, finding: string) => {
    const severityCounts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, [count]: 1, total: 1 };
    assert.equal(
      advisoryFinding(status, {
        auditReportVersion: 2,
        vulnerabilities: { sample: { severity: item } },
        metadata: { vulnerabilities: severityCounts },
      }),
      finding,
    );
  },
);
Then(
  'an advisory job {string} with finding {string} has tier {string}',
  (job: Result, finding: Finding, tier: string) => {
    assert.equal(tierOf(committed().detector, job, finding), tier);
  },
);

Then('the npm audit observation {string} gives {string}', (input: string, finding: Finding) => {
  const counts = { info: 0, low: 1, moderate: 1, high: 0, critical: 0, total: 2 };
  const entries = { small: { severity: 'low' }, material: { severity: 'moderate' } };
  const report = { auditReportVersion: 2, vulnerabilities: entries, metadata: { vulnerabilities: counts } };
  const cases: Record<string, { status: number | null; report: unknown }> = {
    'empty audit': {
      status: 0,
      report: {
        ...report,
        vulnerabilities: {},
        metadata: { vulnerabilities: { ...counts, low: 0, moderate: 0, total: 0 } },
      },
    },
    'multiple entries': { status: 1, report },
    'no process status': { status: null, report },
    'null report': { status: 1, report: null },
    'different version': { status: 1, report: { ...report, auditReportVersion: 1 } },
    'npm error': { status: 1, report: { ...report, error: {} } },
    'no metadata': { status: 1, report: { ...report, metadata: null } },
    'malformed counts': { status: 1, report: { ...report, metadata: { vulnerabilities: [] } } },
    'entries as a list': { status: 1, report: { ...report, vulnerabilities: Object.values(entries) } },
    'entries as text': {
      status: 0,
      report: {
        ...report,
        vulnerabilities: '',
        metadata: { vulnerabilities: { ...counts, low: 0, moderate: 0, total: 0 } },
      },
    },
    'missing severity': { status: 1, report: { ...report, vulnerabilities: { ...entries, small: {} } } },
    'severity as a list': {
      status: 1,
      report: { ...report, vulnerabilities: { ...entries, material: { severity: ['moderate'] } } },
    },
    'invalid entry': { status: 1, report: { ...report, vulnerabilities: { ...entries, small: null } } },
    'missing count': {
      status: 1,
      report: { ...report, metadata: { vulnerabilities: { ...counts, high: undefined } } },
    },
    'count as a string': {
      status: 1,
      report: { ...report, metadata: { vulnerabilities: { ...counts, moderate: '1' } } },
    },
    'incorrect total': {
      status: 1,
      report: { ...report, metadata: { vulnerabilities: { ...counts, total: 1 } } },
    },
  };
  const observation = cases[input];
  assert.ok(observation, input);
  let observed: Finding | undefined;
  assert.doesNotThrow(() => {
    observed = advisoryFinding(observation.status, observation.report);
  });
  assert.equal(observed, finding);
});
function replay(fixture: 'normal' | 'unknown' | 'refuse-second') {
  const { tiers, detector, form } = committed();
  const records: string[] = [],
    written: [string, string][] = [];
  const detectors = tiers.detectors.filter((d) => d.workflow === 'watch.yml');
  if (fixture === 'refuse-second') detectors.push({ ...detector, id: 'second' });
  const results = new Map<string, Result>(detectors.map((d) => [d.id, 'failure']));
  const findings = new Map<string, Finding>(
    detectors.filter((d) => d.failure === 'queue').map((d) => [d.id, 'confirmed']),
  );
  if (fixture === 'unknown') findings.set('unconfigured', 'confirmed');
  const apply = () =>
    maintain({
      tiers: { detectors },
      results,
      findings,
      facts: { day: '2026-12-10', run: '2' },
      record: (l) => records.push(l),
      repository: {
        exists: () => true,
        read: () => JSON.stringify(form),
        write: () => assert.fail('never write to the source'),
      },
      queue: {
        exists: () => false,
        read: () => undefined,
        write: (p, t) => {
          if (p === 'second.intent.md') throw Error('sink refused');
          written.push([p, t]);
        },
      },
      parseForm: parseMaintainForm,
    });
  return { apply, records, written, form, detectors };
}
Then('an unknown observation refuses after the ordinary detector records and before any draft', () => {
  const x = replay('unknown');
  assert.throws(x.apply, /MAINTAIN_FINDING_UNKNOWN/);
  assert.equal(x.written.length, 0);
  assert.deepEqual(
    x.records.filter((l) => l.startsWith('record ')).map((l) => l.split(' ')[1]),
    x.detectors.map((d) => d.id),
  );
});
Then('two eligible draft writes with the second refused retain the first receipt and all records', () => {
  const x = replay('refuse-second');
  assert.throws(x.apply, /sink refused/);
  assert.deepEqual(
    x.records.filter((l) => l.startsWith('record ')).map((l) => l.split(' ')[1]),
    x.detectors.map((d) => d.id),
  );
  assert.deepEqual(
    x.written.map(([p]) => p),
    ['advisories.intent.md'],
  );
  assert.deepEqual(
    x.records.filter((l) => l.startsWith('queue ')),
    ["queue advisories held for the operator's triage: advisories.intent.md"],
  );
});
Then(
  'a confirmed synthetic finding yields a held draft read by the canonical Plan reader only after an operator edit',
  () => {
    const x = replay('normal');
    x.apply();
    assert.equal(x.written.length, 1);
    const text = x.written[0]![1],
      form = parseIntentForm(x.form);
    assert.throws(() => parseIntent(form, text), /INTENT_FIELD_VALUE_NOT_ACCEPTED: Status/);
    const reviewed = text.replace(/^Status: draft$/m, 'Status: ready'),
      intent = parseIntent(form, reviewed);
    assert.deepEqual(
      intent.sections.map((s) => s.title),
      form.sections
        .filter((s) => s.required || Object.hasOwn(committed().detector.intent.sections, s.title))
        .map((s) => s.title),
    );
    assert.match(text, /Detected by watch\.yml, job advisories, run 2, on 2026-12-10\./);
    assert.equal(canonicalIntent(form, intent) + '\n', reviewed);
  },
);

import {
  collectAdvisoryReceipt,
  parseAdvisoryReceipt,
  readAdvisoryReceipt,
} from '../../tools/watch/src/application/advisory-observation.js';

Then('the advisory receipt {string} parses as {string}', (shape: string, expected: string) => {
  const context = { run: '200', attempt: '2' };
  const wire = (exitCode: unknown, finding: Finding = 'unavailable', source = context) =>
    JSON.stringify({
      version: 1,
      detector: 'advisories',
      ...source,
      exitCode,
      finding,
    });
  const oversized = { ...context, run: '1'.repeat(1024) };
  const limit = { ...context, run: '1'.repeat(1024 - Buffer.byteLength(wire(null)) + context.run.length) };
  const badRun = (run: string) => {
    const source = { ...context, run };
    return { input: wire(null, 'unavailable', source), source };
  };
  const cases: Record<string, { input?: string; source?: typeof context }> = {
    confirmed: { input: wire(1, 'confirmed') },
    clear: { input: wire(0, 'clear') },
    'unavailable with exit': { input: wire(255) },
    'unavailable without it': { input: wire(null) },
    'no receipt': {},
    'other run': { input: wire(null, 'unavailable', { ...context, run: '201' }) },
    'other attempt': { input: wire(null, 'unavailable', { ...context, attempt: '1' }) },
    'other detector': { input: wire(null).replace('"advisories"', '"tests"') },
    'enclosing whitespace': { input: wire(null) + ' ' },
    'malformed JSON': { input: '{' },
    'null JSON': { input: 'null' },
    'missing exit': { input: wire(undefined) },
    'negative exit': { input: wire(-1) },
    'fractional exit': { input: wire(0.5) },
    'out-of-range exit': { input: wire(256) },
    'exit as text': { input: wire('1') },
    'too many bytes': { input: wire(null, 'unavailable', oversized), source: oversized },
    'exactly at the limit': { input: wire(null, 'unavailable', limit), source: limit },
    'invalid run': badRun('0'),
    'run suffix': badRun('1a'),
    'run prefix': badRun('a1'),
    'numeric run': badRun(200 as unknown as string),
    'invalid attempt': {
      input: wire(null, 'unavailable', { ...context, attempt: '0' }),
      source: { ...context, attempt: '0' },
    },
  };
  const test = cases[shape];
  assert.ok(test, shape);
  let observed: Finding | undefined;
  assert.doesNotThrow(() => {
    observed = parseAdvisoryReceipt(test.input, test.source ?? context);
  });
  assert.equal(observed, expected === 'ignored' ? undefined : expected);
});

Then(
  /^an audit capture of "([^"]+)" reports an unavailable finding with exit (null|[0-9]+)$/,
  async (input: string, exit: string) => {
    const context = { run: '200', attempt: '2' };
    const statuses: Record<string, number> = {
      'too high': 256,
      negative: -1,
      fractional: 0.5,
      'last exit code': 255,
    };
    const source = {
      observeOnce: async () => {
        if (input === 'threw') throw new Error('npm audit failed before exit');
        if (input === 'unavailable') return { kind: 'unavailable' as const };
        if (input === 'incidental output') return { kind: 'unavailable' as const, status: 255, report: null };
        const status = statuses[input];
        assert.ok(status !== undefined, input);
        return { kind: 'exited' as const, status, report: null };
      },
    };
    let receipt: string | undefined;
    await assert.doesNotReject(async () => {
      receipt = await collectAdvisoryReceipt(source, context);
    });
    assert.ok(receipt);
    assert.deepEqual(JSON.parse(receipt), {
      version: 1,
      detector: 'advisories',
      ...context,
      exitCode: JSON.parse(exit),
      finding: 'unavailable',
    });
  },
);

Then('a single synthetic invocation hands only its scoped status and finding to Maintain', async () => {
  const context = { run: '200', attempt: '2' };
  let calls = 0;
  const source = {
    observeOnce: async () => {
      calls++;
      return {
        kind: 'exited' as const,
        status: 1,
        report: {
          auditReportVersion: 2,
          vulnerabilities: { sample: { severity: 'high', description: 'private sample' } },
          metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 } },
        },
      };
    },
  };
  const wire = await collectAdvisoryReceipt(source, context);
  assert.equal(calls, 1);
  assert.deepEqual(JSON.parse(wire), {
    version: 1,
    detector: 'advisories',
    run: '200',
    attempt: '2',
    exitCode: 1,
    finding: 'confirmed',
  });
  assert.equal(readAdvisoryReceipt(wire, context), 'confirmed');
  for (const [input, ctx] of [
    [wire, { ...context, attempt: '1' }],
    [wire, { ...context, run: '201' }],
    [wire.replace('"exitCode":1', '"exitCode":0'), context],
    [undefined, context],
  ] as const)
    assert.equal(readAdvisoryReceipt(input, ctx), 'unavailable');
  const unavailable = await collectAdvisoryReceipt(
    {
      observeOnce: async () => {
        throw Error('private evaluator error');
      },
    },
    context,
  );
  assert.deepEqual(JSON.parse(unavailable), {
    version: 1,
    detector: 'advisories',
    run: '200',
    attempt: '2',
    exitCode: null,
    finding: 'unavailable',
  });
  const invalid = { run: '0', attempt: '2' };
  await assert.rejects(collectAdvisoryReceipt(source, invalid), /CONTEXT_REFUSED/);
  assert.equal(calls, 1);
});

Then('a deferred audit stays on its original run and attempt and cannot queue a foreign draft', async () => {
  const context = { run: '200', attempt: '7' };
  const clean = {
    auditReportVersion: 2,
    vulnerabilities: {},
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
  };
  const positive = {
    ...clean,
    vulnerabilities: { test: { severity: 'high' } },
    metadata: { vulnerabilities: { ...clean.metadata.vulnerabilities, high: 1, total: 1 } },
  };
  let release!: (v: { kind: 'exited'; status: number; report: unknown }) => void;
  const deferred = new Promise<{ kind: 'exited'; status: number; report: unknown }>((resolve) => {
    release = resolve;
  });
  const pending = collectAdvisoryReceipt({ observeOnce: () => deferred }, context);
  context.run = '201';
  context.attempt = '8';
  release({ kind: 'exited', status: 1, report: positive });
  const wire = await pending,
    original = { run: '200', attempt: '7' };
  assert.equal(readAdvisoryReceipt(wire, original), 'confirmed');
  for (const foreign of [context, { ...original, attempt: '8' }, { ...original, run: '201' }]) {
    const finding = readAdvisoryReceipt(wire, foreign);
    assert.equal(finding, 'unavailable');
    const { tiers } = committed(),
      log: string[] = [];
    maintain({
      tiers,
      results: new Map(tiers.detectors.map((d) => [d.id, 'failure' as const])),
      findings: new Map([['advisories', finding]]),
      facts: { day: '2026-12-10', run: foreign.run },
      record: (line) => log.push(line),
      parseForm: parseMaintainForm,
      repository: {
        exists: () => false,
        read: () => assert.fail('never read a form'),
        write: () => assert.fail('never write to source'),
      },
      queue: {
        exists: () => false,
        read: () => undefined,
        write: () => assert.fail('must not hold a draft for a foreign receipt'),
      },
    });
    assert.ok(log.some((line) => line.startsWith('record advisories failure record ')));
  }
  const cleanWire = await collectAdvisoryReceipt(
    { observeOnce: async () => ({ kind: 'exited', status: 0, report: clean }) },
    original,
  );
  assert.equal(readAdvisoryReceipt(cleanWire, original), 'clear');
  const malformedWire = wire.replace('"run":"200"', '"run":"0"');
  assert.equal(readAdvisoryReceipt(malformedWire, { ...original, run: '0' }), 'unavailable');
  assert.equal(
    advisoryFinding(1, {
      ...positive,
      metadata: { vulnerabilities: { ...positive.metadata.vulnerabilities, total: 2 } },
    }),
    'unavailable',
  );
});
