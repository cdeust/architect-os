import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { When, Then } from '@cucumber/cucumber';
import { runPlan } from '../../src/main.js';

// `plan prepare-impact` (docs/design/journal/294.md). The expected snapshot and the projection are the documents
// Spec's own projection code wrote at the pinned producer for the first Plan's run and Step, with its digest.

type Outcome = { code: number; err: string; out: string };
const saved = new WeakMap<object, { ordinary: Outcome; preview: Outcome }>();

const DIGEST = '37c160944ad14eb5efe77c17775d073435d1ba06b74911f111e9cdb409ecf6bc';
const SNAPSHOT = { commit: 'a'.repeat(40), paths: ['src.js'], symbol: 'src.js::net', tree: 'b'.repeat(40) };
const FACT = { caller: 'src.js::bill', target: 'src.js::net' };

function expectedDocument(kind: string) {
  return {
    run_id: 'run_first_plan',
    step: 'update-docs',
    snapshot: kind === 'different' ? { ...SNAPSHOT, commit: 'd'.repeat(40), tree: 'e'.repeat(40) } : SNAPSHOT,
    evidence_sha256: kind === 'different-digest' ? 'd'.repeat(64) : DIGEST,
  };
}

function projectionDocument(kind: string) {
  return {
    run_id: kind === 'different-run' ? 'another-run' : 'run_first_plan',
    step: kind === 'different-step' ? 'another-step' : 'update-docs',
    impact: {
      coverage: {
        checked_files: 1,
        epistemic: 'lower-bound',
        freshness: 'fresh',
        incomplete: 0,
        truncated: false,
      },
      facts: [kind === 'different-fact' ? { ...FACT, caller: 'src.js::other' } : FACT],
      producer: { binary_sha256: 'c'.repeat(64), version: '0.15.0' },
      snapshot: SNAPSHOT,
      version: 'impact_evidence_v1',
      evidence_sha256: DIGEST,
      provenance: 'supplied_not_attested',
      approval_binding: 'none',
    },
  };
}

/** The two files of `kind` in `dir`: the documents as Spec wrote them, or one replaced by what the case names. */
function writeDocuments(dir: string, kind: string): [string, string] {
  const expected = join(dir, 'expected.json');
  const projection = join(dir, 'projection.json');
  const text = JSON.stringify(expectedDocument(kind));
  if (kind === 'linked-expected') {
    writeFileSync(join(dir, 'target.json'), text);
    symlinkSync(join(dir, 'target.json'), expected);
  } else if (kind === 'ill-formed-utf8-expected') {
    const [before, after] = text.split('run_first_plan') as [string, string];
    writeFileSync(expected, Buffer.concat([Buffer.from(before), Buffer.from([0xff]), Buffer.from(after)]));
  } else if (kind === 'outside-schema-expected') {
    writeFileSync(expected, JSON.stringify({ ...expectedDocument(kind), extra: true }));
  } else if (kind !== 'missing-expected') writeFileSync(expected, text);
  const shown = JSON.stringify(projectionDocument(kind));
  // As long as a projection of a thousand facts: its JSON has no bound.
  if (kind === 'long-projection') writeFileSync(projection, shown + ' '.repeat(1024 * 1024));
  else if (kind === 'folder-projection') mkdirSync(projection);
  else if (kind === 'malformed-projection') writeFileSync(projection, shown.slice(0, -1));
  else writeFileSync(projection, shown);
  return [expected, projection];
}

async function prepare(action: string, ...extra: string[]): Promise<Outcome> {
  const result = { code: -1, err: '', out: '' };
  const base = (name: string) => `docs/examples/first-plan/${name}.json`;
  result.code = await runPlan({
    argv: [process.execPath, 'plan', action, base('define'), base('proposal'), base('policy'), ...extra],
    stdout: { write: (text) => (result.out += text) },
    stderr: { write: (text) => (result.err += text) },
  });
  return result;
}

When('I prepare the bundled Plan with Spec impact for {string}', async function (kind: string) {
  const dir = mkdtempSync(join(tmpdir(), 'plan-impact-'));
  try {
    const [expected, projection] = writeDocuments(dir, kind);
    saved.set(this, {
      ordinary: await prepare('prepare'),
      preview: await prepare('prepare-impact', expected, projection),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Then('the impact preview retains one advisory fact beside the unchanged Plan', function () {
  const item = saved.get(this);
  assert.ok(item);
  assert.equal(item.ordinary.code, 0);
  assert.equal(item.preview.code, 0);
  assert.equal(item.preview.err, '');
  const output = JSON.parse(item.preview.out);
  const ordinary = JSON.parse(item.ordinary.out);
  assert.ok(!Object.hasOwn(ordinary, 'impact'));
  assert.deepEqual(output, { plan: ordinary, impact: projectionDocument('matching').impact });
});

Then('the impact preview refuses without output with {string}', function (refusal: string) {
  const item = saved.get(this);
  assert.ok(item);
  assert.equal(item.preview.code, 2);
  assert.equal(item.preview.out, '');
  assert.equal(item.preview.err, `architect-os plan: ${refusal}\n`);
});
