import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { When, Then } from '@cucumber/cucumber';
import { runPlan } from '../../src/main.js';

type Outcome = { code: number; err: string; out: string };
const saved = new WeakMap<object, { ordinary: Outcome; preview: Outcome }>();

function base(name: string): string {
  return `docs/examples/first-plan/${name}.json`;
}

async function prepare(action: string, ...extra: string[]): Promise<Outcome> {
  const result = { code: -1, err: '', out: '' };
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
    const snapshot = {
      commit: 'a'.repeat(40),
      paths: ['src.js'],
      symbol: 'src.js::net',
      tree: 'b'.repeat(40),
    };
    const reported = {
      coverage: {
        checked_files: 1,
        epistemic: 'lower-bound',
        freshness: 'fresh',
        incomplete: 0,
        truncated: false,
      },
      facts: [{ caller: 'src.js::bill', target: snapshot.symbol }],
      producer: { binary_sha256: 'c'.repeat(64), version: '0.15.0' },
      snapshot,
      version: 'impact_evidence_v1',
    };
    const identity = { run_id: 'run_first_plan', step: 'update-docs' };
    const evidence_sha256 = createHash('sha256').update(JSON.stringify(reported)).digest('hex');
    const expected = join(dir, 'expected.json');
    const projection = join(dir, 'projection.json');
    const selected =
      kind === 'different' ? { ...snapshot, commit: 'd'.repeat(40), tree: 'e'.repeat(40) } : snapshot;
    writeFileSync(
      expected,
      JSON.stringify({
        ...identity,
        snapshot: selected,
        evidence_sha256: kind === 'different-digest' ? 'd'.repeat(64) : evidence_sha256,
      }),
    );
    writeFileSync(
      projection,
      JSON.stringify({
        run_id: kind === 'different-run' ? 'another-run' : identity.run_id,
        step: kind === 'different-step' ? 'another-step' : identity.step,
        impact: {
          ...reported,
          facts:
            kind === 'different-fact'
              ? [{ caller: 'src.js::other', target: snapshot.symbol }]
              : reported.facts,
          evidence_sha256,
          provenance: 'supplied_not_attested',
          approval_binding: 'none',
        },
      }),
    );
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
  const output = JSON.parse(item.preview.out);
  const ordinary = JSON.parse(item.ordinary.out);
  assert.ok(!Object.hasOwn(ordinary, 'impact'));
  assert.deepEqual(output.plan, ordinary);
  assert.equal(output.impact.approval_binding, 'none');
  assert.equal(output.impact.coverage.epistemic, 'lower-bound');
  assert.deepEqual(output.impact.facts, [{ caller: 'src.js::bill', target: 'src.js::net' }]);
});

Then('the impact preview refuses the snapshot without output', function () {
  const item = saved.get(this);
  assert.ok(item);
  assert.equal(item.preview.code, 2);
  assert.equal(item.preview.out, '');
  assert.equal(item.preview.err, 'architect-os plan: PLAN_IMPACT_CONTEXT_MISMATCH\n');
});
