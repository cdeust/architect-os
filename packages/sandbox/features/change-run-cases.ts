import assert from 'node:assert/strict';
import type { interpretBatch } from '../src/change-check.js';

type Batch = typeof interpretBatch;
type Read = Parameters<Batch>[2];
type Ending = Parameters<Batch>[3];
const facts = [
  { path: 'a.feature', line: 2 },
  { path: 'a.feature', line: 6 },
  { path: 'a.feature', line: 10 },
  { path: 'b.feature', line: 2 },
];
const key = ({ path, line }: (typeof facts)[number]) => JSON.stringify([path, line]);
const failed = { status: 'failed', why: 'the observed answer was wrong' } as const;
const pass = { status: 'passed', why: '' } as const;
const stop = 'the remaining time expired';
const endings: Record<string, Ending> = {
  success: { code: 0, signal: null, stopped: false, ending: 'exit 0', said: '' },
  failure: { code: 1, signal: null, stopped: false, ending: 'exit 1', said: 'runner diagnostic' },
  'exit-3': { code: 3, signal: null, stopped: false, ending: 'exit 3', said: 'runner diagnostic' },
  abort: {
    code: null,
    signal: 'SIGABRT',
    stopped: false,
    ending: 'signal SIGABRT',
    said: 'memory exhausted',
  },
  terminated: { code: null, signal: 'SIGTERM', stopped: false, ending: 'signal SIGTERM', said: '' },
  deadline: { code: null, signal: 'SIGTERM', stopped: true, ending: stop, said: '' },
};
const hooksFailed = ['cleanup failed', 'another cleanup observation'];

/** Play the same ordinary observations using the production calculation, not an imagined runner. */
export function assertBatch(
  interpret: Batch,
  seen: string,
  active: string,
  terminal: string,
  process: string,
  duration: number,
  hooks: string,
  expected: string,
  reached: number,
): void {
  const observed = new Map<string, typeof pass | typeof failed>();
  for (const [index, letter] of [...seen].entries()) {
    if (letter !== '-') observed.set(key(facts[index]!), letter === 'P' ? pass : failed);
  }
  const ending = endings[process]!;
  const current =
    active === 'none' ? undefined : active === 'second' ? facts[1]! : { path: 'a.feature', line: 14 };
  const read: Read = {
    results: observed,
    unloaded: [],
    current: current ? { ...current, key: key(current), startedAt: 110, result: pass } : undefined,
    success: terminal === 'missing' ? undefined : terminal === 'pass',
    hookFailures: hooks === 'none' ? [] : hooksFailed,
  };
  const batch = interpret(facts, ['a.feature', 'b.feature'], read, ending, 100, duration);
  assert.equal(batch.reached, reached);
  assert.equal(batch.results.size, reached === 1 ? 3 : 4);
  const statuses = facts.map((fact) => {
    const result = batch.results.get(key(fact));
    return result ? result.status + (result.uncertain ? '?' : '') : '-';
  });
  assert.equal(statuses.join(' '), expected);
  for (const [id, result] of batch.results) {
    const original = observed.get(id);
    if (original?.status === 'failed') {
      assert.ok(result.why.includes(original.why), 'a failure keeps its own cause');
    }
    if (read.hookFailures.length > 0) {
      const lines = result.why.split('\n');
      assert.deepEqual(
        lines.slice(-read.hookFailures.length),
        read.hookFailures,
        'distinct cleanup observations remain on distinct lines of the diagnostic',
      );
      const heading = lines.at(-read.hookFailures.length - 1);
      assert.match(heading!, /^A test-run hook failed(?: after this scenario passed)?:$/);
      assert.equal(
        result.why.includes('after this scenario passed'),
        original?.status === 'passed',
        'the reason distinguishes cleanup after a green case from a setup failure',
      );
    } else if (['unfinished', 'killed', 'unreached'].includes(result.status) || result.uncertain) {
      assert.ok(result.why.includes(ending.ending), 'the runner termination is the missing evidence');
    }
    if (result.status === 'hung') assert.match(result.why, /still running when the time ended/);
    if (result.status === 'late') assert.equal(result.why, '', 'no failure reason was observed');
    if (result.status === 'failed' && !original) {
      assert.ok(result.why.includes(ending.said), 'the process output belongs to the failed active case');
    }
  }
}

/** An ordinary change in a profile's naming of a file must not leave the scheduler in a zero-progress loop. */
export function assertUnlistedFile(interpret: Batch): void {
  const current = { path: 'another.feature', line: 2 };
  const read: Read = {
    current: { ...current, key: key(current), startedAt: 110, result: pass },
    results: new Map(),
    unloaded: [],
    success: undefined,
    hookFailures: [],
  };
  assert.throws(
    () => interpret(facts, ['a.feature', 'b.feature'], read, endings['exit-3']!, 100, 20),
    /no file of the selection matches the last case/,
  );
}
