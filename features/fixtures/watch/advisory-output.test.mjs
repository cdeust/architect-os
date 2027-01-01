import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { publishObservation } from '../../../tools/watch/advisory-output.mjs';

const complete = (report, status) =>
  Buffer.concat([Buffer.from(report), Buffer.from('\nARCHITECT_OS_AUDIT_EXIT=' + status + '\n')]);
const report = (level, sample = 'never logged') =>
  JSON.stringify({
    auditReportVersion: 2,
    vulnerabilities: level ? { sample: { severity: level, description: sample } } : {},
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
        moderate: 0,
        high: 0,
        critical: 0,
        ...(level ? { [level]: 1 } : {}),
        total: level ? 1 : 0,
      },
    },
  });
const defaults = {
  workflowRef: 'cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main',
  repository: 'cdeust/architect-os',
  job: 'advisories',
  trigger: 'schedule',
  run: '400',
  attempt: '2',
};
const producer = async (buf, overrides = {}, size = 1) => {
  const values = [],
    logs = [];
  const pieces = (function* () {
    for (let offset = 0; offset < buf.byteLength; offset += size) yield buf.subarray(offset, offset + size);
  })();
  const status = await publishObservation(pieces, {
    ...defaults,
    now: () => new Date('2026-12-10T23:59:59Z'),
    emit: (...v) => values.push(v),
    log: (s) => logs.push(s),
    ...overrides,
  });
  assert.doesNotMatch(JSON.stringify({ values, logs }), /never logged|sample|internal detail/);
  const output = values[0] && JSON.parse(values[0][1]);
  if (output) {
    assert.equal(values.length, 1);
    assert.equal(values[0][0], 'advisory_observation');
    assert.equal(output.workflow, 'watch.yml');
    assert.equal(output.job, 'advisories');
    assert.equal(output.observedUtcDay, '2026-12-10');
    assert.deepEqual(Object.keys(output), ['workflow', 'job', 'observedUtcDay', 'receipt']);
  }
  return { status, output, logs, receipt: output && JSON.parse(output.receipt) };
};
test('instrumentation consumes a single capture preserving its status and only the typed observation', async () => {
  for (const [severity, code, finding] of [
    [null, 0, 'clear'],
    ['low', 0, 'clear'],
    ['moderate', 1, 'confirmed'],
    ['critical', 1, 'confirmed'],
    ['high', 0, 'unavailable'],
    [null, 1, 'unavailable'],
    ['moderate', 3, 'unavailable'],
    ['moderate', 137, 'unavailable'],
  ]) {
    const x = await producer(complete(report(severity), code));
    assert.equal(x.status, code);
    assert.deepEqual(x.receipt, {
      version: 1,
      detector: 'advisories',
      run: '400',
      attempt: '2',
      exitCode: code,
      finding,
    });
    if (finding === 'confirmed') {
      const expected = `moderate=${severity === 'moderate' ? 1 : 0}, high=${severity === 'high' ? 1 : 0}, critical=${severity === 'critical' ? 1 : 0}`;
      assert.equal(
        x.logs[0],
        `advisories: confirmed (${expected}); in an approved checkout at the run commit, run npm audit --audit-level=moderate to identify the packages. Registry data may change.`,
      );
      assert.doesNotMatch(JSON.stringify(x.output), /moderate=|Registry data/);
    } else if (finding === 'unavailable') {
      assert.deepEqual(x.logs, [
        'advisories: unavailable; inspect the original job status and its diagnostics, not the dependency versions',
      ]);
    } else {
      assert.deepEqual(x.logs, ['advisories: clear']);
    }
  }
});
test('invalid or non-UTF8 reports never confirm and retain the actual process exit', async () => {
  const template = report('high');
  for (const bad of [
    '{',
    '{"error":"internal detail"}',
    Buffer.from(template.replace('never logged', '\u00ff'), 'latin1'),
  ]) {
    const x = await producer(complete(bad, 1), {}, 4096);
    assert.equal(x.status, 1);
    assert.equal(x.receipt.finding, 'unavailable');
  }
  for (const bad of [
    Buffer.from(''),
    complete(template, 256),
    Buffer.from('ARCHITECT_OS_AUDIT_EXIT=1\n'),
    Buffer.concat([complete(template, 1), Buffer.from('\n')]),
  ]) {
    const x = await producer(bad);
    assert.equal(x.status, 2);
    assert.equal(x.output, undefined);
  }
});
test('a report of more than 8 MiB is read whole', async () => {
  const x = await producer(complete(report('high', 'never logged'.repeat(750_000)), 1), {}, 65_536);
  assert.equal(x.status, 1);
  assert.equal(x.receipt.finding, 'confirmed');
});
test('scope comes from official host inputs and failure still stays a failure on missing output', async () => {
  for (const bad of [
    { job: 'watch' },
    { repository: 'somewhere/other' },
    { workflowRef: 'cdeust/architect-os/.github/workflows/other.yml@refs/heads/main' },
    { workflowRef: 'cdeust/architect-os/.github/workflows/watch.yml@refs/' },
    { trigger: 'pull_request' },
    { run: '0' },
    { attempt: 'no' },
    {
      emit: () => {
        throw Error('internal detail');
      },
    },
  ]) {
    const x = await producer(complete(report('high'), 1), bad);
    assert.equal(x.status, 1);
    assert.equal(x.output, undefined);
  }
  const unavailableOutput = await producer(complete(report('high'), 1), {
    emit: () => {
      throw Error('internal detail');
    },
  });
  assert.equal(unavailableOutput.status, 1);
  assert.equal(unavailableOutput.output, undefined);
  assert.match(unavailableOutput.logs[0], /confirmed \(moderate=0, high=1, critical=0\)/);
  assert.equal(unavailableOutput.logs[1], 'advisories: observation output channel unavailable');
  const manual = await producer(complete(report(null), 0), { trigger: 'workflow_dispatch' });
  assert.equal(manual.receipt.finding, 'clear');
});
test('existing workflow step shape executes precisely one synthetic advisory process on the host', () => {
  const yaml = readFileSync(new URL('../../../.github/workflows/watch.yml', import.meta.url), 'utf8');
  const step = yaml
    .split('      - name: The advisories on the locked dependencies\n')[1]
    .split('\n\n      - name: ')[0];
  const run = step
    .split('        run: |\n')[1]
    .split('\n')
    .map((l) => l.replace(/^          /, ''))
    .join('\n');
  const tmp = mkdtempSync(join(tmpdir(), 'maintain-advisory-witness-'));
  try {
    const admission = join(tmp, 'aos'),
      audit = join(tmp, 'npm'),
      count = join(tmp, 'count'),
      output = join(tmp, 'out');
    writeFileSync(
      admission,
      '#!/bin/sh\n[ "$*" = \'-- bash -e -o pipefail\' ] || exit 99\nprintf \'admitted\\n\' >> "$FAKE_COUNT"\nshift\nexport ADMITTED_TEST=1\nexec "$@"\n',
    );
    chmodSync(admission, 0o700);
    writeFileSync(
      audit,
      '#!/bin/sh\n[ "$ADMITTED_TEST" = 1 ] && [ "$*" = \'audit --audit-level=moderate --json\' ] || exit 99\nprintf \'audit\\n\' >> "$FAKE_COUNT"\nprintf \'%s\' "$FAKE_REPORT"\nexit "$FAKE_EXIT"\n',
    );
    chmodSync(audit, 0o700);
    const node = join(tmp, 'node');
    writeFileSync(node, '#!/bin/sh\n[ "$ADMITTED_TEST" = 1 ] || exit 99\nexec "$REAL_NODE" "$@"\n');
    chmodSync(node, 0o700);
    const launcher = join(tmp, 'tools', 'watch', 'advisory-output.mjs');
    mkdirSync(join(tmp, 'tools', 'watch'), { recursive: true });
    symlinkSync(
      fileURLToPath(new URL('../../../tools/watch/advisory-output.mjs', import.meta.url)),
      launcher,
    );
    for (const [code, level, find] of [
      [1, 'high', 'confirmed'],
      [0, null, 'clear'],
      [3, null, 'unavailable'],
    ]) {
      writeFileSync(count, '');
      writeFileSync(output, '');
      const env = {
        PATH: [tmp, process.env.PATH].join(delimiter),
        GITHUB_REPOSITORY: defaults.repository,
        GITHUB_WORKFLOW_REF: defaults.workflowRef,
        GITHUB_EVENT_NAME: defaults.trigger,
        GITHUB_JOB: defaults.job,
        GITHUB_RUN_ID: defaults.run,
        GITHUB_RUN_ATTEMPT: defaults.attempt,
        GITHUB_OUTPUT: output,
        FAKE_REPORT: report(level),
        FAKE_EXIT: String(code),
        FAKE_COUNT: count,
        REAL_NODE: process.execPath,
      };
      const p = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', run], {
        cwd: tmp,
        env,
        encoding: 'utf8',
      });
      assert.equal(p.status, code, p.stderr);
      assert.equal(p.stdout, '');
      assert.equal(readFileSync(count, 'utf8'), 'admitted\naudit\n');
      const data = readFileSync(output, 'utf8');
      assert.equal(data.split('\n').length, 2);
      assert.doesNotMatch(data, /sample|never logged/);
      if (find === 'confirmed') assert.match(p.stderr, /confirmed \(moderate=0, high=1, critical=0\)/);
      assert.equal(JSON.parse(JSON.parse(data.slice('advisory_observation='.length)).receipt).finding, find);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
