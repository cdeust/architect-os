import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Then } from '@cucumber/cucumber';
import { readSpecImpactContext } from '../../src/spec-impact-preview.js';

// A Spec impact projection beside a Plan (docs/design/journal/294.md). The fixtures were written by Spec's own
// projection code at the pinned producer; each is read whole from its file.

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'spec-impact');
/** The run and the Step of the first Plan (docs/examples/first-plan), which the fixtures name. */
const MANIFEST = { run_id: 'run_first_plan', step: 'update-docs' };

function fixture(name: string, document: 'expected' | 'projection'): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}-${document}.json`), 'utf8'));
}

/** `document` with the value at the JSON pointer `pointer` replaced by `value`; the empty pointer is the document. */
function replaced(document: unknown, pointer: string, value: unknown): unknown {
  if (pointer === '') return value;
  const keys = pointer.slice(1).split('/');
  const last = keys.pop()!;
  let parent = document as Record<string, unknown>;
  for (const key of keys) parent = parent[key] as Record<string, unknown>;
  parent[last] = value;
  return document;
}

Then(
  'the {string} Spec impact projection is returned for the run and Step of the first Plan',
  function (name: string) {
    const projection = fixture(name, 'projection') as { impact: Record<string, unknown> };
    const read = readSpecImpactContext(fixture(name, 'expected'), projection, MANIFEST);
    assert.deepEqual(read, { status: 'ok', impact: projection.impact });
  },
);

Then(
  'a Spec impact projection of {int} paths and {int} facts is returned whole',
  function (paths: number, facts: number) {
    const long = (length: number, part: string) =>
      Array.from({ length }, (_, index) => `src/${part.repeat(400)}${index}.js`);
    const expected = fixture('simple', 'expected') as Record<string, unknown>;
    const projection = fixture('simple', 'projection') as { impact: Record<string, object> };
    const snapshot = { ...projection.impact['snapshot'], paths: long(paths, 'p') };
    const { coverage, producer, version, provenance, approval_binding } = projection.impact;
    const observed = {
      coverage,
      facts: long(facts, 'f').map((caller) => ({ caller, target: caller })),
      producer,
      snapshot,
      version,
    };
    const evidence_sha256 = createHash('sha256').update(JSON.stringify(observed)).digest('hex');
    const impact = { ...observed, evidence_sha256, provenance, approval_binding };
    assert.deepEqual(
      readSpecImpactContext({ ...expected, snapshot, evidence_sha256 }, { ...projection, impact }, MANIFEST),
      { status: 'ok', impact },
    );
  },
);

Then(
  'the {string} Spec impact documents with the {word} at {string} set to {} are refused with {string}',
  function (name: string, document: string, pointer: string, value: string, code: string) {
    const changed = JSON.parse(value) as unknown;
    const expected = fixture(name, 'expected');
    const projection = fixture(name, 'projection');
    const read =
      document === 'expected'
        ? readSpecImpactContext(replaced(expected, pointer, changed), projection, MANIFEST)
        : readSpecImpactContext(expected, replaced(projection, pointer, changed), MANIFEST);
    assert.deepEqual(read, { status: 'refused', code });
  },
);
