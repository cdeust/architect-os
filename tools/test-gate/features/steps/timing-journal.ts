import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { jsonText } from '../../src/infrastructure/json.js';
import { journalOf, openTimingJournal, receiptOf } from '../../src/infrastructure/timing-journal.js';
import { Workspace } from '../../src/infrastructure/workspace.js';
import { Given, Then, When, repository, type GateWorld } from './repository.js';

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
const HEADER = { plan: 'a'.repeat(64), evidence: 'b'.repeat(64), units: 'c'.repeat(64) };
const RECEIPT = 'reports/units/1/timings.json';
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
  'a job records {int} events, every other one a mutant and every other one a run',
  function (events: number) {
    const directory = mkdtempSync(join(tmpdir(), 'timing-journal-'));
    try {
      const journal = new CountingWorkspace(directory);
      const timings = openTimingJournal(journal, RECEIPT, HEADER, ['mutants', 'runs']);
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
      const timings = openTimingJournal(workspace, receipt, { report: 'r' }, ['runs']);
      workspace.remove(journalOf(receipt));
      assert.throws(() => timings.close(), { message: refusal });
      assert.equal(workspace.read(receipt), null);
    });
  },
);

function temporaryFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return temporaryFiles(path);
    return entry.name.endsWith('.tmp') ? [path] : [];
  });
}

Then('the workspace replaces a receipt, leaving no temporary file and no open descriptor', function () {
  const repo = repository(this);
  const workspace = repo.workspace();
  // The descriptors of this process (/dev/fd on macOS and Linux): `replace` opens one per call and must close it.
  const descriptors = readdirSync('/dev/fd').length;
  workspace.replace('reports/receipt/receipt.json', 'first\n');
  assert.equal(repo.read('reports/receipt/receipt.json'), 'first\n');
  workspace.replace('reports/receipt/receipt.json', 'second\n');
  assert.equal(repo.read('reports/receipt/receipt.json'), 'second\n');
  assert.deepEqual(temporaryFiles(repo.path('reports/receipt')), []);
  assert.equal(readdirSync('/dev/fd').length, descriptors);
});

Then(
  'the workspace fails to replace a receipt when {string} with {string}, leaving the old receipt whole, what it found untouched and no temporary file of its own',
  function (obstacle: string, code: string) {
    const repo = repository(this);
    const workspace = repo.workspace();
    const path = 'reports/receipt/receipt.json';
    const file = workspace.path(path);
    const directory = dirname(file);
    const temporary = `${file}.${process.pid}.tmp`;
    const outside = repo.path('outside.txt');
    workspace.replace(path, 'old\n');
    // What the call finds at the temporary name before it runs: it did not create it, so it neither writes through it
    // nor removes it.
    let planted: 'directory' | 'link' | 'dangling' | null = null;
    if (obstacle === 'the directory refuses a new file') {
      chmodSync(directory, 0o500);
    } else if (obstacle === 'a directory holds the name of the temporary file') {
      mkdirSync(temporary);
      writeFileSync(join(temporary, 'inside'), 'x');
      planted = 'directory';
    } else if (obstacle === 'a link holds the name of the temporary file') {
      writeFileSync(outside, 'outside\n');
      symlinkSync(outside, temporary);
      planted = 'link';
    } else if (obstacle === 'a dangling link holds the name of the temporary file') {
      symlinkSync(outside, temporary);
      planted = 'dangling';
    } else {
      assert.equal(obstacle, 'a directory holds the name of the receipt');
      rmSync(file);
      mkdirSync(file);
    }
    try {
      assert.throws(() => workspace.replace(path, 'new\n'), { code });
    } finally {
      chmodSync(directory, 0o700);
    }
    if (obstacle === 'a directory holds the name of the receipt') assert.ok(statSync(file).isDirectory());
    else {
      assert.ok(lstatSync(file).isFile());
      assert.equal(repo.read(path), 'old\n');
    }
    if (planted === 'directory') {
      assert.ok(lstatSync(temporary).isDirectory());
      assert.equal(readFileSync(join(temporary, 'inside'), 'utf8'), 'x');
    }
    if (planted === 'link') {
      assert.ok(lstatSync(temporary).isSymbolicLink());
      assert.equal(readlinkSync(temporary), outside);
      assert.equal(readFileSync(outside, 'utf8'), 'outside\n');
    }
    if (planted === 'dangling') {
      assert.ok(lstatSync(temporary).isSymbolicLink());
      assert.equal(readlinkSync(temporary), outside);
      assert.equal(existsSync(outside), false);
    }
    const left = readdirSync(directory).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(left, planted === null ? [] : [basename(temporary)]);
  },
);
