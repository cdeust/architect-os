import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonText } from '../../src/infrastructure/json.js';
import {
  discardTimings,
  journalOf,
  openTimingJournal,
  receiptOf,
} from '../../src/infrastructure/timing-journal.js';
import { Workspace } from '../../src/infrastructure/workspace.js';
import { Given, Then, When, type GateWorld } from './repository.js';

// The journal of timings of tools/test-gate/src/infrastructure/timing-journal.ts, counted in the bytes its workspace
// writes, against the receipt rewritten whole at each event that it replaced.

/** A workspace that counts the bytes each write, append and atomic replacement gives it. */
class CountingWorkspace extends Workspace {
  written = 0;
  override write(path: string, text: string): void {
    this.written += Buffer.byteLength(text);
    super.write(path, text);
  }
  override append(path: string, text: string): void {
    this.written += Buffer.byteLength(text);
    super.append(path, text);
  }
  override replace(path: string, text: string): void {
    this.written += Buffer.byteLength(text);
    super.replace(path, text);
  }
}

type Recorded = { bytes: number; rewritten: number; receipt: string; rewrittenReceipt: string };
const HEADER = { producer: 'a'.repeat(64), manifest: 'b'.repeat(64), report: 'c'.repeat(64) };
const RECEIPT = 'reports/replay-shards/1/timings.json';
const recorded = (world: GateWorld) => world.state['timing journal'] as Recorded;

/** The event `index`: a mutant when it is even, a run otherwise, each with a duration of its own. */
function event(index: number): ['mutants' | 'runs', Record<string, unknown>] {
  const id = String(index);
  return index % 2 === 0
    ? ['mutants', { file: 'src/timed.mjs', id, status: 'Killed', elapsedMs: index }]
    : [
        'runs',
        {
          file: 'src/timed.mjs',
          id,
          kind: 'mutant',
          scenarios: 1,
          limitMs: 60_000,
          timedOut: false,
          elapsedMs: index,
        },
      ];
}

When(
  'a replay records {int} events, every other one a mutant and every other one a run',
  function (events: number) {
    const directory = mkdtempSync(join(tmpdir(), 'timing-journal-'));
    try {
      const journal = new CountingWorkspace(directory);
      const timings = openTimingJournal(journal, discardTimings(journal, RECEIPT), HEADER, [
        'mutants',
        'runs',
      ]);
      for (let index = 0; index < events; index++) timings.record(...event(index));
      timings.close();
      // The receipt as it was written before the journal: the whole of it, replaced at the start and at each event.
      const rewriting = new CountingWorkspace(directory);
      const lists: Record<'mutants' | 'runs', unknown[]> = { mutants: [], runs: [] };
      const save = () => rewriting.replace('reports/rewritten.json', jsonText({ ...HEADER, ...lists }));
      save();
      for (let index = 0; index < events; index++) {
        const [list, entry] = event(index);
        lists[list].push(entry);
        save();
      }
      this.state['timing journal'] = {
        bytes: journal.written,
        rewritten: rewriting.written,
        receipt: readFileSync(join(directory, RECEIPT), 'utf8'),
        rewrittenReceipt: readFileSync(join(directory, 'reports/rewritten.json'), 'utf8'),
      } satisfies Recorded;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

Then('the journal and its receipt were written in {int} bytes', function (bytes: number) {
  assert.equal(recorded(this).bytes, bytes);
});

Then('rewriting the whole receipt at each event would have written {int} bytes', function (bytes: number) {
  assert.equal(recorded(this).rewritten, bytes);
});

Then('the receipt is the one the rewriting left', function () {
  assert.equal(recorded(this).receipt, recorded(this).rewrittenReceipt);
});

const HEAD = '{"header":{"report":"r"},"lists":["runs"]}\n';
const RUN = (id: string) => `["runs",{"id":"${id}","elapsedMs":${id.length}}]\n`;
const JOURNALS: Record<string, string> = {
  'third line was cut by a kill': HEAD + RUN('a') + RUN('b') + '["runs",{"id":"c","ela',
  'nothing in it': '',
  'no whole line': '{"header":{"report":"r"},"lists":["ru',
  'a first line that is no header': '{"lists":["runs"]}\n' + RUN('a') + RUN('b'),
  'a line before the last cut': HEAD + '["runs",{"id":"a"\n' + RUN('b'),
  'a line that is no event': HEAD + RUN('a') + '{"runs":{"id":"b"}}\n',
  'an event of a list it did not declare': HEAD + '["mutants",{"id":"a"}]\n' + RUN('b'),
};

Given(/^a journal of two runs (?:whose|with) (.+)$/, function (fault: string) {
  const text = JOURNALS[fault];
  assert.notEqual(text, undefined, 'no journal for ' + fault);
  this.state['journal text'] = text;
});

Then('the receipt read from the journal holds the two runs', function () {
  assert.deepEqual(receiptOf(this.state['journal text'] as string), {
    report: 'r',
    runs: [
      { id: 'a', elapsedMs: 1 },
      { id: 'b', elapsedMs: 1 },
    ],
  });
});

Then('reading the journal is refused, saying {string}', function (refusal: string) {
  assert.throws(() => receiptOf(this.state['journal text'] as string), { message: refusal });
});

Then('the journal of the receipt {string} is {string}', function (receipt: string, journal: string) {
  assert.equal(journalOf(receipt), journal);
});

/** Runs `act` on a workspace of a fresh folder, removed afterwards. */
function inWorkspace(act: (workspace: Workspace) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'timing-journal-'));
  try {
    act(new Workspace(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

Then(
  'closing the journal of {string} after its file was removed is refused, saying {string}',
  function (receipt: string, refusal: string) {
    inWorkspace((workspace) => {
      const timings = openTimingJournal(workspace, discardTimings(workspace, receipt), { report: 'r' }, [
        'runs',
      ]);
      workspace.remove(journalOf(receipt));
      assert.throws(() => timings.close(), { message: refusal });
      assert.equal(workspace.read(receipt), null);
    });
  },
);

Then(
  'discarding the timings of {string} removes it and its journal, and keeps those of lane 2',
  function (receipt: string) {
    inWorkspace((workspace) => {
      const other = 'reports/replay-shards/2/timings.json';
      for (const path of [receipt, journalOf(receipt), other, journalOf(other)])
        workspace.write(path, 'earlier\n');
      discardTimings(workspace, receipt);
      assert.deepEqual(
        [receipt, journalOf(receipt), other, journalOf(other)].map((path) => workspace.read(path)),
        [null, null, 'earlier\n', 'earlier\n'],
      );
    });
  },
);
