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

Then('a copy of the Maintain tiers with {} is refused', (fault: string) => {
  const text = committed.read(tiersPath());
  assert.ok(text);
  type Entry = Record<string, unknown> & { intent?: Record<string, unknown> };
  const copy = JSON.parse(text) as { version: number; tiers: Entry[]; detectors: Entry[] };
  const [record, diagnose, queue] = copy.tiers;
  const [watch, advisories, full, refused] = copy.detectors;
  assert.ok(record && diagnose && queue && watch && advisories?.intent && full && refused);
  switch (fault) {
    case 'another version':
      copy.version += 1;
      break;
    case 'a missing tier':
      copy.tiers.pop();
      break;
    case 'automatic diagnosis':
      diagnose['session'] = 'automatic';
      break;
    case 'a queue that opens a PR':
      queue['writes'] = 'pull-request';
      break;
    case 'a field outside the schema':
      record['unexpected'] = 'value';
      break;
    case 'no detectors':
      copy.detectors.length = 0;
      break;
    case 'a duplicate detector ID':
      advisories['id'] = watch['id'];
      break;
    case 'a duplicate producer job':
      advisories['job'] = watch['job'];
      break;
    case 'an alias of the full detector':
      full['id'] = 'other';
      break;
    case 'another full job':
      full['job'] = 'other';
      break;
    case 'record-only full mutation':
      copy.detectors[2] = {
        id: 'mutation-full',
        workflow: 'mutation-full.yml',
        job: 'mutation-full',
        failure: 'record',
        finding: 'new-replayed-survivors',
      };
      break;
    case 'a finding on a Watch detector that does not queue':
      watch['finding'] = 'refused-by-estimate';
      break;
    case 'a reserved ID on Watch':
    case 'a reserved job on Watch':
      // Omit the full detectors: uniqueness must not be the reason for the refusal.
      copy.detectors.splice(2);
      advisories[fault === 'a reserved ID on Watch' ? 'id' : 'job'] = 'mutation-full';
      break;
    case 'the reserved ID of a refusal on Watch':
      copy.detectors.splice(2);
      advisories['id'] = 'mutation-full-refused';
      break;
    case 'an alias of the full detector without a finding':
      full['id'] = 'other';
      delete full['finding'];
      break;
    case 'a full detector without its finding':
      delete full['finding'];
      break;
    case 'the findings of the full detectors swapped':
      full['finding'] = refused['finding'];
      refused['finding'] = 'new-replayed-survivors';
      break;
    case 'two full detectors of one finding':
      refused['id'] = 'mutation-full-other';
      refused['finding'] = full['finding'];
      break;
    case 'an unknown finding':
      refused['finding'] = 'refused';
      break;
    case 'a finding on Watch':
      advisories['finding'] = 'refused-by-estimate';
      break;
    case 'an invalid detector ID':
      watch['id'] = '../watch';
      break;
    case 'a detector ID with an invalid prefix':
      watch['id'] = '0watch';
      break;
    case 'a detector ID with an invalid suffix':
      watch['id'] = 'watch0';
      break;
    case 'an invalid workflow name':
      watch['workflow'] = 'foreign/watch.yml';
      break;
    case 'a missing workflow stem':
      watch['workflow'] = '.yml';
      break;
    case 'a workflow without the exact extension':
      watch['workflow'] = 'watchxyml';
      break;
    case 'a workflow with a suffix':
      watch['workflow'] = 'watch.yml.disabled';
      break;
    case 'an invalid job name':
      watch['job'] = '0watch';
      break;
    case 'a multiline diagnosis':
      watch['diagnosis'] = 'A clear first line\nA second line';
      break;
    case 'markup in the intent title':
      advisories.intent['title'] = 'Advisory <details>';
      break;
    case 'an intent title without an initial letter':
      advisories.intent['title'] = '0 Advisory';
      break;
    case 'an oversized intent title':
      advisories.intent['title'] = 'A'.repeat(81);
      break;
    case 'embedded Markdown structure':
      advisories.intent['title'] = 'Advisory # heading';
      break;
    case 'an evidence value of the wrong type':
      advisories.intent['evidence'] = null;
      break;
    default:
      assert.fail(fault);
  }
  const repository = new InMemoryFiles();
  repository.write(tiersPath(), JSON.stringify(copy));
  assert.deepEqual(parseTiers(copy), { ok: false });
  assert.throws(() => loadTiers(repository, parseTiers, noCredential), /MAINTAIN_FILE_REFUSED/);
});
