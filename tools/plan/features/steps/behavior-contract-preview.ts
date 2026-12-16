import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Then, When } from '@cucumber/cucumber';
import { runPlan } from '../../src/main.js';

type Outcome = { code: number; err: string; out: string };
const saved = new WeakMap<object, { ordinary: Outcome; preview: Outcome; ordinaryAfter: Outcome }>();
const suppliedNote = ' Confirmer l’arrondi : « 2,5 »  avant migration. ';
function noteFor(kind: string): { review_note: string } | undefined {
  if (kind === 'reimagine') return { review_note: suppliedNote };
  if (kind === 'reimagine-lf') return { review_note: suppliedNote + '\nConserver le montant négatif.' };
  if (kind === 'reimagine-crlf') return { review_note: suppliedNote + '\r\nConserver le montant négatif.' };
}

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

When('I prepare the pending Plan with behavior contract {string}', async function (kind: string) {
  const root = mkdtempSync(join(tmpdir(), 'plan-behavior-contract-'));
  try {
    const file = join(root, 'contract.json');
    const uplift = kind.startsWith('uplift');
    const mode = uplift ? 'uplift' : kind.startsWith('reimagine') ? 'reimagine' : 'transform';
    const packet = {
      version: 'modernization_behavior_contract_v1',
      source_commit: 'a'.repeat(40),
      phase: {
        id: 'phase-1',
        mode,
        modules: ['billing'],
        entry_conditions: ['Record source behavior'],
        exit_conditions: ['Independently compare the expected results'],
      },
      basis: uplift
        ? {
            kind: 'uplift_baseline',
            ...(kind === 'uplift' && { baseline: { path: 'BASELINE.md', sha256: 'b'.repeat(64) } }),
            results: [{ path: 'results.json', sha256: 'c'.repeat(64) }],
            inputs: ['Three cents'],
            expected_outputs: ['Four cents'],
          }
        : {
            kind: 'p0_rules',
            rules: [
              {
                id: 'P0-ROUND',
                rule: 'Round half up',
                inputs: ['Two cents'],
                expected_outputs: ['Three cents'],
                sources: [{ path: 'src/billing.mjs', sha256: 'b'.repeat(64) }],
                confidence: kind === 'low-confidence' ? 'low' : 'high',
                review: kind.startsWith('reimagine')
                  ? 'discuss'
                  : kind === 'low-confidence'
                    ? 'unreviewed'
                    : 'confirmed',
                ...noteFor(kind),
              },
            ],
          },
      validation: [
        {
          method: 'dual_execution',
          independent: true,
          expected_evidence: 'Observed source and target results',
        },
      ],
      unresolved_questions: [],
    };
    writeFileSync(file, JSON.stringify(packet));
    saved.set(this, {
      ordinary: await prepare('prepare'),
      preview: await prepare('prepare-behavior-contract', file),
      ordinaryAfter: await prepare('prepare'),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

Then(
  'the behavior contract preview is {string} at exit {int} with blocker {string}',
  function (status: string, code: number, blocker: string) {
    const item = saved.get(this);
    assert.ok(item);
    assert.equal(item.preview.code, code);
    const contract = JSON.parse(item.preview.out).behavior_contract;
    assert.equal(contract.status, status);
    assert.equal(contract.validation_status, 'not_executed');
    assert.equal(contract.approval_binding, 'none');
    assert.equal(contract.plan_association, 'not_checked');
    assert.deepEqual(
      contract.blockers.map((row: { code: string }) => row.code),
      blocker === 'none' ? [] : [blocker],
    );
    const behavior = contract.basis.kind === 'p0_rules' ? contract.basis.rules[0] : contract.basis;
    assert.equal(behavior.inputs.length, 1);
    assert.equal(behavior.expected_outputs.length, 1);
  },
);

Then('the P0 review question for {string} preserves only the supplied note', function (kind: string) {
  const item = saved.get(this);
  assert.ok(item);
  const contract = JSON.parse(item.preview.out).behavior_contract;
  const question = contract.blockers.find((entry: { code: string }) => entry.code === 'P0_REVIEW_UNRESOLVED');
  if (kind.startsWith('reimagine')) {
    assert.deepEqual(question, {
      code: 'P0_REVIEW_UNRESOLVED',
      rule_id: 'P0-ROUND',
      ...noteFor(kind),
    });
  } else {
    assert.equal(question, undefined);
  }
});

Then('the ordinary Plan has not changed', function () {
  const item = saved.get(this);
  assert.ok(item);
  assert.equal(item.ordinary.code, 0);
  assert.deepEqual(item.ordinaryAfter, item.ordinary);
  assert.deepEqual(JSON.parse(item.preview.out).plan, JSON.parse(item.ordinary.out));
});
