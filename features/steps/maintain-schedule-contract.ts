import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Then } from '@cucumber/cucumber';
import { type Detector, type Tiers } from '../../tools/watch/src/domain/maintain.js';
import {
  maintainCommand,
  type ObservedSchedule,
  type ScheduledWatchHost,
} from '../../tools/watch/src/infrastructure/maintain-command.js';
import { parseMaintainForm } from '../../tools/watch/src/infrastructure/maintain-form.js';
import { parseTiers } from '../../tools/watch/src/infrastructure/maintain-schema.js';
import {
  applyScheduledWatch,
  type MaintainPorts,
} from '../../tools/watch/src/infrastructure/scheduled-maintain.js';
import {
  scheduledHostFromNeeds,
  type WatchSchedulerPort,
} from '../../tools/watch/src/infrastructure/scheduled-needs.js';

const run = '400';
const attempt = '2';
const context = { run, attempt };
const day = '2024-02-29';
const receipt =
  '{"version":1,"detector":"advisories","run":"400","attempt":"2","exitCode":1,"finding":"confirmed"}';
const source = { workflow: 'watch.yml', job: 'advisories', context, receipt };
const snapshot = {
  workflow: 'watch.yml',
  context,
  observedUtcDay: day,
  jobs: new Map([
    ['watch', 'success'],
    ['advisories', 'failure'],
  ]),
  advisory: source,
};

const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');

export function witness() {
  const parsed = parseTiers(JSON.parse(read('../../tools/watch/maintain.json')));
  assert.ok(parsed.ok);
  const records: string[] = [];
  const refusals: string[] = [];
  const files = new Map<string, string>();
  const ports: MaintainPorts = {
    tiers: parsed.value,
    parseForm: parseMaintainForm,
    repository: {
      exists: () => true,
      read: () => read('../../tools/plan/intent-form.json'),
      write: () => assert.fail('source must remain read-only'),
    },
    queue: {
      exists: (name) => files.has(name),
      read: (name) => files.get(name),
      write: (name, value) => files.set(name, value),
    },
    record: (line) => records.push(line),
  };
  const refuse = (line: string) => {
    refusals.push(line);
    return 2;
  };
  return { ports, records, refusals, files, refuse };
}

async function observe(observed: ObservedSchedule) {
  const result = witness();
  const code = await maintainCommand(
    [run, attempt],
    {
      ports: result.ports,
      snapshot: async (request) => {
        assert.deepEqual(request, context);
        return observed;
      },
    },
    result.ports.record,
    result.refuse,
  );
  return { ...result, code };
}

Then('the Maintain command refuses invalid identifiers before calling the observation port', async () => {
  const { ports, records, refusals, refuse } = witness();
  const host: ScheduledWatchHost = {
    ports,
    snapshot: async () => assert.fail('an invalid command must not request an observation'),
  };
  const bad = ['0', '01', '-1', '+1', '/2', '2 ', '2\n', '١', '1'.repeat(33), Object('2') as string];
  for (const operands of [
    [],
    [run],
    [run, attempt, 'extra'],
    ...bad.flatMap((id) => [
      [id, attempt],
      [run, id],
    ]),
  ]) {
    assert.equal(await maintainCommand(operands, host, ports.record, refuse), 2);
    assert.equal(refusals.pop(), 'usage: watch maintain <run> <attempt>');
  }
  const sparse = new Array<string>(2);
  assert.equal(await maintainCommand(sparse, host, ports.record, refuse), 2);
  assert.equal(refusals.pop(), 'usage: watch maintain <run> <attempt>');
  assert.equal(await maintainCommand([run, attempt], undefined, ports.record, refuse), 2);
  assert.deepEqual(refusals, ['MAINTAIN_HOST_UNAVAILABLE']);
  assert.deepEqual(records, []);

  const largest = '9'.repeat(32);
  let request: unknown;
  assert.equal(
    await maintainCommand(
      [largest, '1'],
      {
        ports,
        snapshot: async (value) => {
          request = value;
          return undefined;
        },
      },
      ports.record,
      refuse,
    ),
    2,
  );
  assert.deepEqual(request, { run: largest, attempt: '1' });
  assert.equal(refusals.at(-1), 'MAINTAIN_SNAPSHOT_UNAVAILABLE');
});

Then('the Maintain command holds findings only on a valid date from the same observation', async () => {
  for (const value of ['1000-01-01', day, '9999-12-31']) {
    const result = await observe({ ...snapshot, observedUtcDay: value });
    assert.equal(result.code, 0, value);
    assert.deepEqual(result.refusals, []);
    assert.match(result.files.get('advisories.intent.md') ?? '', new RegExp(`on ${value}\\.`));
    assert.deepEqual(result.records, [
      `record watch-sources success record ${value} run 400 attempt 2`,
      `record advisories failure queue-eligible ${value} run 400 attempt 2`,
      "queue advisories held for the operator's triage: advisories.intent.md",
    ]);
  }
  const invalid = [
    '0000-01-01',
    '0999-12-31',
    '10000-01-01',
    '+010000-01-01',
    '2026-2-01',
    '2026-02-1',
    '2026-13-01',
    '2026-00-01',
    '2026-04-31',
    '1900-02-29',
    '2026-01-32',
    '2026-01-01\n',
    '2026-01-01T00:00:00.000Z',
    20260228 as unknown as string,
    Object(day) as string,
  ];
  for (const value of invalid) {
    const result = await observe({ ...snapshot, observedUtcDay: value });
    assert.equal(result.code, 2, String(value));
    assert.deepEqual(result.refusals, ['MAINTAIN_DATE_UNAVAILABLE']);
    assert.equal(result.files.size, 0);
    assert.ok(result.records.includes('record watch.yml observation date unavailable; no intent'));
    assert.ok(result.records.includes('record advisories failure record unknown run 400 attempt 2'));
  }
});

Then(
  'the Maintain command checks the advisory source and distinguishes writer failures from refusals',
  async () => {
    const foreign = await observe({ ...snapshot, advisory: { ...source, workflow: 'other.yml' } });
    assert.equal(foreign.code, 0);
    assert.equal(foreign.files.size, 0);
    assert.ok(foreign.records.includes('record advisories provenance unavailable; no intent'));
    assert.deepEqual(foreign.refusals, []);

    const result = witness();
    const unexpected = Error('queue access failed');
    const full = {
      ...result.ports,
      queue: {
        ...result.ports.queue,
        write: () => {
          throw unexpected;
        },
      },
    };
    await assert.rejects(
      maintainCommand(
        [run, attempt],
        { ports: full, snapshot: async () => snapshot },
        full.record,
        result.refuse,
      ),
      (error) => error === unexpected,
    );
    assert.deepEqual(result.refusals, []);
    assert.ok(
      result.records.includes('record advisories failure queue-eligible 2024-02-29 run 400 attempt 2'),
    );
    assert.ok(result.records.every((line) => !line.startsWith('queue ')));

    const noForm = {
      ...result.ports,
      repository: { ...result.ports.repository, read: () => undefined },
    };
    assert.equal(
      await maintainCommand(
        [run, attempt],
        { ports: noForm, snapshot: async () => snapshot },
        noForm.record,
        result.refuse,
      ),
      2,
    );
    assert.deepEqual(result.refusals, ['MAINTAIN_FORM_MISSING']);
    assert.equal(result.files.size, 0);
  },
);

Then(
  'the scheduler binding retains authenticated results and accepts only the bounded claims of their attempt',
  async () => {
    const { ports } = witness();
    const claims = { workflow: 'watch.yml', job: 'advisories', observedUtcDay: day, receipt };
    const wire = JSON.stringify(claims);
    const frame = {
      workflow: 'watch.yml',
      context,
      watch: { workflow: 'watch.yml', job: 'watch', context, result: 'success' },
      advisories: {
        workflow: 'watch.yml',
        job: 'advisories',
        context,
        result: 'failure',
        advisoryObservation: wire,
      },
    };
    async function bind(value: Awaited<ReturnType<WatchSchedulerPort['readDirectDependencies']>>) {
      const requests: unknown[] = [];
      const output = await scheduledHostFromNeeds(
        {
          readDirectDependencies: async (request) => {
            requests.push(request);
            return value;
          },
        },
        ports,
      ).snapshot(context);
      assert.deepEqual(requests, [context]);
      return output;
    }
    assert.deepEqual(await bind(frame), snapshot);
    assert.equal(await bind(undefined), undefined);
    assert.equal(await bind({ ...frame, workflow: 'other.yml' }), undefined);
    assert.equal(await bind({ ...frame, context: { ...context, attempt: '3' } }), undefined);

    const validMaximum = {
      ...frame,
      advisories: { ...frame.advisories, advisoryObservation: wire.padEnd(1024) },
    };
    assert.deepEqual(await bind(validMaximum), snapshot);

    const utf8Oversized = JSON.stringify({ ...claims, observedUtcDay: 'é'.repeat(500) });
    assert.ok(utf8Oversized.length < 1024);
    assert.ok(Buffer.byteLength(utf8Oversized) > 1024);
    const invalidWires = [
      null as unknown as string,
      '{',
      '[]',
      '1',
      wire.padEnd(1025),
      utf8Oversized,
      JSON.stringify({ ...claims, observedUtcDay: 20240229 }),
      JSON.stringify({ ...claims, receipt: null }),
      JSON.stringify({ ...claims, receipt: receipt.replace('"attempt":"2"', '"attempt":"3"') }),
      wire.replace(/^\{/, '{"__proto__":{},'),
    ];
    for (const advisoryObservation of invalidWires) {
      assert.deepEqual(await bind({ ...frame, advisories: { ...frame.advisories, advisoryObservation } }), {
        ...snapshot,
        observedUtcDay: '',
        advisory: undefined,
      });
    }

    for (const advisories of [
      undefined,
      { ...frame.advisories, workflow: 'other.yml' },
      { ...frame.advisories, job: 'watch' },
      { ...frame.advisories, context: { ...context, run: '401' } },
    ]) {
      assert.deepEqual(await bind({ ...frame, advisories }), {
        ...snapshot,
        jobs: new Map([['watch', 'success']]),
        observedUtcDay: '',
        advisory: undefined,
      });
    }
  },
);

Then('scheduling records known results and reads findings only for the configured advisory queue', () => {
  const result = witness();
  const detector = result.ports.tiers.detectors.find((row) => row.failure === 'queue');
  assert.ok(detector);
  const recordOnly: Detector = { ...detector, failure: 'record' };
  const otherQueue: Detector = { ...detector, id: 'alternate', job: 'alternate' };
  for (const [tiers, jobs, advisoryReceipt, expected] of [
    [
      { detectors: [recordOnly] },
      new Map([['advisories', 'failure']]),
      receipt,
      ['record advisories failure record 2024-02-29 run 400 attempt 2'],
    ],
    [
      { detectors: [otherQueue] },
      new Map([['alternate', 'failure']]),
      receipt,
      [
        'record alternate failure record 2024-02-29 run 400 attempt 2',
        'finding alternate not confirmed; no intent',
      ],
    ],
    [
      { detectors: [detector] },
      new Map([['advisories', 'skipped']]),
      receipt.replace('"finding":"confirmed"', '"finding":"unavailable"'),
      [
        'finding advisories unavailable; no intent',
        'record advisories skipped record 2024-02-29 run 400 attempt 2',
      ],
    ],
  ] satisfies [Tiers, ReadonlyMap<string, unknown>, string, string[]][]) {
    result.records.length = 0;
    applyScheduledWatch({ context, jobs, advisoryReceipt }, day, { ...result.ports, tiers });
    assert.deepEqual(result.records, expected);
    assert.equal(result.files.size, 0);
  }

  result.records.length = 0;
  const jobs = new Map([['advisories', { toString: () => 'failure' }]]);
  assert.throws(
    () =>
      applyScheduledWatch({ context, jobs, advisoryReceipt: receipt }, day, {
        ...result.ports,
        tiers: { detectors: [detector] },
      }),
    /^Error: MAINTAIN_DETECTOR_MISSING: advisories$/,
  );
  assert.deepEqual(result.records, ['record advisories not-reported record 2024-02-29 run 400 attempt 2']);
  assert.equal(result.files.size, 0);
});

Then('only the full mutation queue receives the full finding and its evidence', () => {
  const { ports, files, records } = witness();
  const full = ports.tiers.detectors.find((d) => d.job === 'mutation-full');
  const advisory = ports.tiers.detectors.find((d) => d.job === 'advisories');
  assert.ok(full?.failure === 'queue' && advisory?.failure === 'queue');
  const mutation = {
    kind: 'new-replayed-survivors' as const,
    commit: 'a'.repeat(40),
    artifact: '115',
    archive: 'b'.repeat(64),
    report: 'c'.repeat(64),
    registry: 'd'.repeat(64),
    replay: 'e'.repeat(64),
    added: 1,
    fingerprint: 'f'.repeat(64),
  };
  // Exercise the scheduler port separately from the committed tiers reader. A caller with
  // two observations must not cross-attribute one detector's evidence to the other.
  const apply = (detector: Detector, withMutation: boolean) => {
    records.length = 0;
    files.clear();
    const jobs = new Map([[detector.job, 'failure']]);
    const snapshot = { context, workflow: detector.workflow, jobs, advisoryReceipt: receipt };
    const scoped = { ...ports, tiers: { detectors: [detector] } };
    applyScheduledWatch({ ...snapshot, mutation: withMutation ? mutation : undefined }, day, scoped);
  };
  apply(advisory, true);
  assert.equal(files.size, 1);
  assert.doesNotMatch(files.get('advisories.intent.md')!, /Commit:|SHA-256|New survivors:/);
  apply({ ...full, failure: 'record' }, true);
  assert.deepEqual(records, ['record mutation-full failure record 2024-02-29 run 400 attempt 2']);
  for (const [job, withMutation] of [
    ['other', true],
    ['advisories', false],
  ] as const) {
    apply({ ...full, job }, withMutation);
    assert.deepEqual(records, [
      'record mutation-full failure record 2024-02-29 run 400 attempt 2',
      'finding mutation-full not confirmed; no intent',
    ]);
    assert.equal(files.size, 0);
  }
});
