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
    tiers.detectors.map((detector) => {
      const { id, workflow, job, failure } = detector;
      return 'finding' in detector
        ? { id, workflow, job, failure, finding: detector.finding }
        : { id, workflow, job, failure };
    }),
    [
      { id: 'watch-sources', workflow: 'watch.yml', job: 'watch', failure: 'diagnose' },
      { id: 'advisories', workflow: 'watch.yml', job: 'advisories', failure: 'queue' },
      {
        id: 'mutation-full',
        workflow: 'mutation-full.yml',
        job: 'mutation-full',
        failure: 'queue',
        finding: 'new-replayed-survivors',
      },
      {
        id: 'mutation-full-refused',
        workflow: 'mutation-full.yml',
        job: 'mutation-full',
        failure: 'queue',
        finding: 'refused-by-estimate',
      },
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
  full: Entry;
  refused: Entry;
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
  'an alias of the full detector': (p) => {
    p.full['id'] = 'other';
  },
  'another full job': (p) => {
    p.full['job'] = 'other';
  },
  'record-only full mutation': (p) => {
    p.copy.detectors[2] = {
      id: 'mutation-full',
      workflow: 'mutation-full.yml',
      job: 'mutation-full',
      failure: 'record',
    };
  },
  'a finding on a Watch detector that does not queue': (p) => {
    p.watch['finding'] = 'refused-by-estimate';
  },
  // Omit the full detectors: uniqueness must not be the reason for the refusal.
  'a reserved ID on Watch': (p) => {
    p.copy.detectors.splice(2);
    p.advisories['id'] = 'mutation-full';
  },
  // Omit the full detectors: uniqueness must not be the reason for the refusal.
  'a reserved job on Watch': (p) => {
    p.copy.detectors.splice(2);
    p.advisories['job'] = 'mutation-full';
  },
  'the reserved ID of a refusal on Watch': (p) => {
    p.copy.detectors.splice(2);
    p.advisories['id'] = 'mutation-full-refused';
  },
  'an alias of the full detector without a finding': (p) => {
    p.full['id'] = 'other';
    delete p.full['finding'];
  },
  'a full detector without its finding': (p) => {
    delete p.full['finding'];
  },
  'the findings of the full detectors swapped': (p) => {
    p.full['finding'] = p.refused['finding'];
    p.refused['finding'] = 'new-replayed-survivors';
  },
  'two full detectors of one finding': (p) => {
    p.refused['id'] = 'mutation-full-other';
    p.refused['finding'] = p.full['finding'];
  },
  'an unknown finding': (p) => {
    p.refused['finding'] = 'refused';
  },
  'a finding on Watch': (p) => {
    p.advisories['finding'] = 'refused-by-estimate';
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
  'an oversized intent title': (p) => {
    p.advisories.intent['title'] = 'A'.repeat(81);
  },
  'embedded Markdown structure': (p) => {
    p.advisories.intent['title'] = 'Advisory # heading';
  },
  'an evidence value of the wrong type': (p) => {
    p.advisories.intent['evidence'] = null;
  },
};

Then('a copy of the Maintain tiers with {} is refused', (fault: string) => {
  const text = committed.read(tiersPath());
  assert.ok(text);
  const copy = JSON.parse(text) as Copy;
  const [record, diagnose, queue] = copy.tiers;
  const [watch, advisories, full, refused] = copy.detectors;
  assert.ok(record && diagnose && queue && watch && advisories?.intent && full && refused);
  const edit = FAULTS[fault] ?? (() => assert.fail(fault));
  edit({
    copy,
    record,
    diagnose,
    queue,
    watch,
    advisories: advisories as Parts['advisories'],
    full,
    refused,
  });
  const repository = new InMemoryFiles();
  repository.write(tiersPath(), JSON.stringify(copy));
  assert.deepEqual(parseTiers(copy), { ok: false });
  assert.throws(() => loadTiers(repository, parseTiers, noCredential), /MAINTAIN_FILE_REFUSED/);
});
