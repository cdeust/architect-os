import assert from 'node:assert/strict';
import { intentFormPath, loadTiers, tiersPath } from '../../src/application/maintain.js';
import { FsFiles } from '../../src/infrastructure/fs-files.js';
import { InMemoryFiles } from '../../src/infrastructure/in-memory-files.js';
import { parseMaintainForm } from '../../src/infrastructure/maintain-form.js';
import { parseTiers } from '../../src/infrastructure/maintain-schema.js';
import { REPOSITORY, Then } from './support.js';

const committed = new FsFiles(REPOSITORY);
const noCredential = () => undefined;

Then('the committed Maintain tiers load with operator triage as their ceiling', () => {
  const tiers = loadTiers(committed, parseTiers, noCredential);
  assert.deepEqual(
    tiers.detectors.map(({ id, workflow, job, failure }) => ({ id, workflow, job, failure })),
    [
      { id: 'watch-sources', workflow: 'watch.yml', job: 'watch', failure: 'diagnose' },
      { id: 'advisories', workflow: 'watch.yml', job: 'advisories', failure: 'queue' },
    ],
  );
});

Then('the committed Intent form is preserved by the Maintain loader', () => {
  const form = JSON.parse(committed.read(intentFormPath())!);
  assert.deepEqual(parseMaintainForm(form), { ok: true, value: form });
});

Then('Maintain refuses a form whose required sections are missing', () => {
  const form = JSON.parse(committed.read(intentFormPath())!);
  assert.deepEqual(parseMaintainForm({ ...form, sections: [] }), { ok: false });
});

Then('an unexpected form parser failure reaches the host', () => {
  const unexpected = new Error('inaccessible form data');
  const raw = new Proxy(
    {},
    {
      get: () => {
        throw unexpected;
      },
    },
  );
  assert.throws(
    () => parseMaintainForm(raw),
    (error) => error === unexpected,
  );
});

Then('a detector configured to record has no diagnosis or intent', () => {
  const config = JSON.parse(committed.read(tiersPath())!);
  const detector = { id: 'report', workflow: 'watch.yml', job: 'report', failure: 'record' };
  assert.deepEqual(parseTiers({ ...config, detectors: [detector] }), {
    ok: true,
    value: { detectors: [detector] },
  });
});

type Entry = Record<string, unknown> & { intent?: Record<string, unknown> };
type Copy = { version: number; tiers: Entry[]; detectors: Entry[] };
/** A copy of the committed tiers, with its tiers and detectors by name. */
type Parts = {
  copy: Copy;
  record: Entry;
  diagnose: Entry;
  queue: Entry;
  watch: Entry;
  advisories: Entry & { intent: Record<string, unknown> };
};

/** Each fault of a copy of the Maintain tiers, by the name the scenario gives it, and the edit that makes it. */
const FAULTS: Record<string, (p: Parts) => void> = {
  'another version': (p) => {
    p.copy.version += 1;
  },
  'a missing tier': (p) => {
    p.copy.tiers.pop();
  },
  'automatic diagnosis': (p) => {
    p.diagnose['session'] = 'automatic';
  },
  'a queue that opens a PR': (p) => {
    p.queue['writes'] = 'pull-request';
  },
  'a field outside the schema': (p) => {
    p.record['unexpected'] = 'value';
  },
  'no detectors': (p) => {
    p.copy.detectors.length = 0;
  },
  'a duplicate detector ID': (p) => {
    p.advisories['id'] = p.watch['id'];
  },
  'a duplicate producer job': (p) => {
    p.advisories['job'] = p.watch['job'];
  },
  // The name of another workflow of the repository, well formed: Maintain reads the jobs of Watch alone.
  'a detector of another workflow': (p) => {
    p.watch['workflow'] = 'gate.yml';
  },
  'a detector field outside the schema': (p) => {
    p.advisories['unexpected'] = 'value';
  },
  'an invalid detector ID': (p) => {
    p.watch['id'] = '../watch';
  },
  'a detector ID with an invalid prefix': (p) => {
    p.watch['id'] = '0watch';
  },
  'a detector ID with an invalid suffix': (p) => {
    p.watch['id'] = 'watch0';
  },
  'an invalid workflow name': (p) => {
    p.watch['workflow'] = 'foreign/watch.yml';
  },
  'a missing workflow stem': (p) => {
    p.watch['workflow'] = '.yml';
  },
  'a workflow without the exact extension': (p) => {
    p.watch['workflow'] = 'watchxyml';
  },
  'a workflow with a suffix': (p) => {
    p.watch['workflow'] = 'watch.yml.disabled';
  },
  'an invalid job name': (p) => {
    p.watch['job'] = '0watch';
  },
  'a multiline diagnosis': (p) => {
    p.watch['diagnosis'] = 'A clear first line\nA second line';
  },
  'markup in the intent title': (p) => {
    p.advisories.intent['title'] = 'Advisory <details>';
  },
  'an intent title without an initial letter': (p) => {
    p.advisories.intent['title'] = '0 Advisory';
  },
  'embedded Markdown structure': (p) => {
    p.advisories.intent['title'] = 'Advisory # heading';
  },
  'an evidence value of the wrong type': (p) => {
    p.advisories.intent['evidence'] = null;
  },
};

Then('a copy of the Maintain tiers with texts of {int} characters loads as it is', (length: number) => {
  const copy = JSON.parse(committed.read(tiersPath())!) as Copy;
  const [watch, advisories] = copy.detectors;
  const long = 'A'.repeat(length);
  const texts = (named: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(named).map((name) => [name, long]));
  watch!['diagnosis'] = long;
  const intent = advisories!.intent!;
  Object.assign(intent, {
    title: long,
    fields: texts(intent['fields'] as Record<string, unknown>),
    sections: texts(intent['sections'] as Record<string, unknown>),
  });
  assert.deepEqual(parseTiers(copy), { ok: true, value: { detectors: copy.detectors } });
});

Then('a copy of the Maintain tiers with {} is refused', (fault: string) => {
  const text = committed.read(tiersPath());
  assert.ok(text);
  const copy = JSON.parse(text) as Copy;
  const [record, diagnose, queue] = copy.tiers;
  const [watch, advisories] = copy.detectors;
  assert.ok(record && diagnose && queue && watch && advisories?.intent);
  const edit = FAULTS[fault] ?? (() => assert.fail(fault));
  edit({
    copy,
    record,
    diagnose,
    queue,
    watch,
    advisories: advisories as Parts['advisories'],
  });
  const repository = new InMemoryFiles();
  repository.write(tiersPath(), JSON.stringify(copy));
  assert.deepEqual(parseTiers(copy), { ok: false });
  assert.throws(() => loadTiers(repository, parseTiers, noCredential), /MAINTAIN_FILE_REFUSED/);
});
