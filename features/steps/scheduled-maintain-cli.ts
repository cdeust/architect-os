import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Then } from '@cucumber/cucumber';
import { runWatch, watchDependencies } from '../../tools/watch/src/main.js';
import { parseTiers } from '../../tools/watch/src/infrastructure/maintain-schema.js';
import { parseMaintainForm } from '../../tools/watch/src/infrastructure/maintain-form.js';
import type { ObservedSchedule } from '../../tools/watch/src/infrastructure/maintain-command.js';
import { collectAdvisoryReceipt } from '../../tools/watch/src/application/advisory-observation.js';

const read = (p: string): unknown => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const context = { run: '400', attempt: '2' };
const fixed = ['maintain', context.run, context.attempt];
const rows: readonly {
  label: string;
  args?: readonly string[];
  host?: false;
  observed?: 'none' | 'throw';
  workflow?: string;
  snapshotRun?: string;
  sourceRun?: string;
  sourceJob?: string;
  sourceAttempt?: string;
  watch?: string;
  audit?: string;
  noReceipt?: boolean;
  expected: number;
  writes: number;
  provenance?: string;
}[] = [
  { label: 'match', expected: 0, writes: 1 },
  { label: 'ordinary successful audit', audit: 'success', noReceipt: true, expected: 0, writes: 0 },
  { label: 'failed evaluator no receipt', noReceipt: true, expected: 0, writes: 0, provenance: 'advisories' },
  {
    label: 'advisory from different job',
    sourceJob: 'watch',
    expected: 0,
    writes: 0,
    provenance: 'advisories',
  },
  {
    label: 'advisory from different run',
    sourceRun: '401',
    expected: 0,
    writes: 0,
    provenance: 'advisories',
  },
  {
    label: 'advisory from different attempt',
    sourceAttempt: '3',
    expected: 0,
    writes: 0,
    provenance: 'advisories',
  },
  { label: 'workflow unknown', workflow: 'other.yml', expected: 2, writes: 0, provenance: 'watch.yml' },
  { label: 'snapshot run unknown', snapshotRun: '401', expected: 2, writes: 0, provenance: 'watch.yml' },
  { label: 'unavailable snapshot', observed: 'none', expected: 2, writes: 0, provenance: 'watch.yml' },
  { label: 'host source error', observed: 'throw', expected: 3, writes: 0 },
  { label: 'no host', host: false, expected: 2, writes: 0 },
  { label: 'too short', args: ['maintain', '400'], expected: 2, writes: 0 },
  { label: 'third operand', args: [...fixed, 'extra'], expected: 2, writes: 0 },
  { label: 'zero', args: ['maintain', '0', '2'], expected: 2, writes: 0 },
  { label: 'leading zero', args: ['maintain', '400', '02'], expected: 2, writes: 0 },
  { label: 'attempt too long', args: ['maintain', '400', '1'.repeat(33)], expected: 2, writes: 0 },
  { label: 'attempt not numeric', args: ['maintain', '400', 'next'], expected: 2, writes: 0 },
  { label: 'unknown job result inside valid snapshot', watch: 'unknown', expected: 2, writes: 0 },
];

Then(
  'the real watch composition accepts only the supported producer and records unknown provenance without a draft',
  async () => {
    const doc = read('../../tools/watch/maintain.json');
    const tiers = parseTiers(doc);
    assert.ok(tiers.ok);
    const form = JSON.stringify(read('../../tools/plan/intent-form.json'));
    let auditCount = 0;
    const receipt = await collectAdvisoryReceipt(
      {
        observeOnce: async () => {
          auditCount++;
          return {
            kind: 'exited',
            status: 1,
            report: {
              auditReportVersion: 2,
              vulnerabilities: { sample: { severity: 'high' } },
              metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 } },
            },
          };
        },
      },
      context,
    );
    assert.equal(auditCount, 1);
    for (const r of rows) {
      const files: Map<string, string> = new Map(),
        out: string[] = [],
        err: string[] = [];
      const deps = watchDependencies({
        argv: ['node', 'watch', ...(r.args ?? fixed)],
        cwd: () => '/virtual',
        stdout: { write: (l) => out.push(l) },
        stderr: { write: (l) => err.push(l) },
      });
      const snapshot: ObservedSchedule = {
        workflow: r.workflow ?? 'watch.yml',
        context: { ...context, run: r.snapshotRun ?? context.run },
        observedUtcDay: '2026-12-10',
        jobs: new Map([
          ['watch', r.watch ?? 'success'],
          ['advisories', r.audit ?? 'failure'],
        ]),
        advisory: r.noReceipt
          ? undefined
          : {
              workflow: 'watch.yml',
              job: r.sourceJob ?? 'advisories',
              context: { run: r.sourceRun ?? context.run, attempt: r.sourceAttempt ?? context.attempt },
              receipt,
            },
      };
      let observed = 0;
      const host = {
        snapshot: async (request: typeof context) => {
          observed++;
          assert.deepEqual(request, context);
          if (r.observed === 'throw') throw Error('opaque nominal source error');
          return r.observed === 'none' ? undefined : snapshot;
        },
        ports: {
          tiers: tiers.value,
          parseForm: parseMaintainForm,
          repository: {
            exists: () => true,
            read: () => form,
            write: () => assert.fail('never write to source'),
          },
          queue: {
            exists: () => false,
            read: () => undefined,
            write: (p: string, t: string) => {
              assert.equal(p, 'advisories.intent.md');
              assert.ok(!files.has(p));
              files.set(p, t);
            },
          },
        },
      };
      const code = await runWatch({
        ...deps,
        fetch: () => assert.fail('must never access the network'),
        clock: () => new Date('2026-12-10T12:00:00Z'),
        maintainHost: r.host === false ? undefined : host,
      });
      assert.equal(code, r.expected, r.label);
      assert.equal(files.size, r.writes, r.label);
      assert.equal(observed, r.args || r.host === false ? 0 : 1, r.label);
      assert.equal(out.filter((l) => l.startsWith('queue ')).length, r.writes, r.label);
      if (r.provenance)
        assert.ok(
          out.some((l) => l === `record ${r.provenance} provenance unavailable; no intent\n`),
          r.label,
        );
      if (r.provenance === 'watch.yml')
        assert.deepEqual(err, ['architect-os watch: MAINTAIN_SNAPSHOT_UNAVAILABLE\n'], r.label);
      if (r.provenance === 'advisories')
        assert.ok(
          out.some((l) => l.startsWith('record watch-sources success record ')),
          r.label,
        );
      if (r.writes) assert.match(files.values().next().value!, /^Status: draft$/m);
      assert.doesNotMatch([...out, ...err].join(''), /opaque nominal source error/);
    }
    assert.equal(auditCount, 1);
  },
);

Then(
  'replaying the same observation across UTC midnight preserves its bytes and identifies its attempt',
  async () => {
    const form = JSON.stringify(read('../../tools/plan/intent-form.json'));
    const parsed = parseTiers(read('../../tools/watch/maintain.json'));
    assert.ok(parsed.ok);
    const observe = async (day: string, attempt: string): Promise<ObservedSchedule> => {
      const context = { run: '400', attempt };
      const receipt = await collectAdvisoryReceipt(
        {
          observeOnce: async () => ({
            kind: 'exited',
            status: 1,
            report: {
              auditReportVersion: 2,
              vulnerabilities: { sample: { severity: 'high' } },
              metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 } },
            },
          }),
        },
        context,
      );
      return {
        workflow: 'watch.yml',
        context,
        observedUtcDay: day,
        jobs: new Map([
          ['watch', 'success'],
          ['advisories', 'failure'],
        ]),
        advisory: { workflow: 'watch.yml', job: 'advisories', context, receipt },
      };
    };
    const replay = async (observed: ObservedSchedule, now: string) => {
      const files: Map<string, string> = new Map(),
        stdout: string[] = [],
        stderr: string[] = [];
      const d = watchDependencies({
        argv: ['node', 'watch', 'maintain', observed.context.run, observed.context.attempt],
        cwd: () => '/virtual',
        stdout: { write: (l) => stdout.push(l) },
        stderr: { write: (l) => stderr.push(l) },
      });
      const code = await runWatch({
        ...d,
        clock: () => new Date(now),
        fetch: () => assert.fail('never network'),
        maintainHost: {
          snapshot: async () => observed,
          ports: {
            tiers: parsed.value,
            parseForm: parseMaintainForm,
            repository: { exists: () => true, read: () => form, write: () => assert.fail('read only') },
            queue: { exists: () => false, read: () => undefined, write: (p, t) => files.set(p, t) },
          },
        },
      });
      return { code, files, stdout, stderr };
    };
    const first = await observe('2026-12-10', '6');
    const before = await replay(first, '2026-12-10T23:59:59Z'),
      after = await replay(first, '2026-12-11T00:00:01Z');
    assert.deepEqual(before, after);
    const contents = after.files.get('advisories.intent.md');
    assert.equal(after.code, 0);
    assert.match(contents!, /run 400, attempt 6, on 2026-12-10/);
    assert.match(after.stdout.join(''), /2026-12-10 run 400 attempt 6/);
    const next = await replay(await observe('2026-12-10', '7'), '2026-12-11T00:00:01Z');
    assert.notDeepEqual(next.files, after.files);
    assert.match(next.files.get('advisories.intent.md')!, /run 400, attempt 7, on 2026-12-10/);
    const onNextDay = await replay(await observe('2026-12-11', '7'), '2026-12-10T10:00:00Z');
    assert.match(onNextDay.files.get('advisories.intent.md')!, /run 400, attempt 7, on 2026-12-11/);
    for (const observedUtcDay of ['', '2026-2-01', '2026-02-29', '2026-12-10\n', '2026-12-10T00:00:00Z']) {
      const result = await replay({ ...first, observedUtcDay }, '2026-12-10T10:00:00Z');
      assert.equal(result.code, 2);
      assert.equal(result.files.size, 0);
      assert.ok(result.stdout.includes('record watch.yml observation date unavailable; no intent\n'));
      assert.match(result.stdout.join(''), /record advisories failure record unknown run 400 attempt 6/);
      assert.match(result.stdout.join(''), /record watch-sources success record unknown run 400 attempt 6/);
      assert.deepEqual(result.stderr, ['architect-os watch: MAINTAIN_DATE_UNAVAILABLE\n']);
    }
  },
);
