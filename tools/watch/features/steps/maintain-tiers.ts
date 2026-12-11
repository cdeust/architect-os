import assert from 'node:assert/strict';
import { loadTiers, tiersPath } from '../../src/application/maintain.js';
import { FsFiles } from '../../src/infrastructure/fs-files.js';
import { InMemoryFiles } from '../../src/infrastructure/in-memory-files.js';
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

Then('a copy of the Maintain tiers with {} is refused', (fault: string) => {
  const text = committed.read(tiersPath());
  assert.ok(text);
  type Entry = Record<string, unknown> & { intent?: Record<string, unknown> };
  const copy = JSON.parse(text) as { version: number; tiers: Entry[]; detectors: Entry[] };
  const [record, diagnose, queue] = copy.tiers;
  const [watch, advisories] = copy.detectors;
  assert.ok(record && diagnose && queue && watch && advisories?.intent);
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
    case 'an invalid detector ID':
      watch['id'] = '../watch';
      break;
    case 'an invalid workflow name':
      watch['workflow'] = 'foreign/watch.yml';
      break;
    case 'a multiline diagnosis':
      watch['diagnosis'] = 'A clear first line\nA second line';
      break;
    case 'markup in the intent title':
      advisories.intent['title'] = 'Advisory <details>';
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
