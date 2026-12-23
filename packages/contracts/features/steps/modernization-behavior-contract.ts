import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { readModernizationBehaviorContract as inspect } from '../../src/modernization-behavior-contract.js';

const source = { path: 'src/ledger.js', sha256: 'b'.repeat(64) };
const examples = { inputs: ['1.5'], expected_outputs: ['2'] };
const rule = {
  id: 'ROUND_1',
  rule: 'Round halves up',
  ...examples,
  confidence: 'high',
  review: 'confirmed',
  sources: [source],
};
const phase = {
  id: 'ledger',
  mode: 'transform',
  modules: ['fee'],
  entry_conditions: ['ready'],
  exit_conditions: ['exact'],
};
const check = { method: 'contract', independent: true, expected_evidence: 'Equal invoices' };
const packet = {
  version: 'modernization_behavior_contract_v1',
  source_commit: 'a'.repeat(64),
  phase,
  basis: { kind: 'p0_rules', rules: [rule] },
  validation: [check],
  unresolved_questions: [],
};
const withRule = (change: object) => ({
  ...packet,
  basis: { ...packet.basis, rules: [{ ...rule, ...change }] },
});

Then('a modernization contract refuses {string} with JSON value {}', function (field: string, value: string) {
  const input = JSON.parse(value);
  const variants: Record<string, unknown> = {
    digest: withRule({ sources: [{ ...source, sha256: input }] }),
    path: withRule({ sources: [{ ...source, path: input }] }),
    id: withRule({ id: input }),
    rule: withRule({ rule: input }),
    note: withRule({ review_note: input }),
    commit: { ...packet, source_commit: input },
  };
  assert.ok(Object.hasOwn(variants, field));
  assert.throws(() => inspect(variants[field]), { name: 'ZodError' });
});

Then('duplicating a P0 rule identifier is refused even when the rules differ', function () {
  const other = { ...rule, rule: 'Round halves down' };
  const two = (id: string) => ({ ...packet, basis: { ...packet.basis, rules: [rule, { ...other, id }] } });
  assert.throws(() => inspect(two(rule.id)), { name: 'ZodError' });
  assert.deepEqual(inspect(two('OTHER')).blockers, []);
});

Then(
  'a modernization contract keeps the supplied {string} validation instructions',
  function (method: string) {
    const input = { ...packet, validation: [{ ...check, method }] };
    assert.deepEqual(inspect(input), {
      ...input,
      blockers: [],
      status: 'contract_inputs_present',
      provenance: 'supplied_not_attested',
      validation_status: 'not_executed',
      approval_binding: 'none',
      plan_association: 'not_checked',
    });
  },
);

Then(
  'a modernization contract with {string} reports exactly {string}',
  function (missing: string, code: string) {
    const uplift = {
      ...packet,
      phase: { ...phase, mode: 'uplift' },
      basis: { kind: 'uplift_baseline', baseline: source, results: [source], ...examples },
    };
    const without = (field: string) => ({ ...uplift, basis: { ...uplift.basis, [field]: [] } });
    const variants: Record<string, unknown> = {
      modules: { ...packet, phase: { ...phase, modules: [] } },
      'entry conditions': { ...packet, phase: { ...phase, entry_conditions: [] } },
      'exit conditions': { ...packet, phase: { ...phase, exit_conditions: [] } },
      'dependent validation': { ...packet, validation: [{ ...check, independent: false }] },
      'no validation': { ...packet, validation: [] },
      question: { ...packet, unresolved_questions: ['Which currency?'] },
      'baseline for P0': { ...uplift, phase },
      'rules for uplift': { ...packet, phase: uplift.phase },
      baseline: { ...uplift, basis: { ...uplift.basis, baseline: undefined } },
      results: without('results'),
      'baseline inputs': without('inputs'),
      'baseline outputs': without('expected_outputs'),
      'no rules': { ...packet, basis: { ...packet.basis, rules: [] } },
      evidence: withRule({ sources: [] }),
      'rule inputs': withRule({ inputs: [] }),
      'rule outputs': withRule({ expected_outputs: [] }),
    };
    const read = inspect(variants[missing]);
    assert.equal(read.status, 'incomplete');
    assert.deepEqual(read.blockers, [
      ['evidence', 'rule inputs', 'rule outputs'].includes(missing) ? { code, rule_id: rule.id } : { code },
    ]);
  },
);

Then(
  'a {string} confidence P0 marked {string} has the outcome {string}',
  function (confidence: string, review: string, result: string) {
    const review_note = 'Do we round per item?\r\nCheck the invoice.\nKeep this note.';
    const read = inspect(withRule({ confidence, review, review_note }));
    const clear = result === 'contract_inputs_present';
    assert.equal(read.status, clear ? result : 'incomplete');
    assert.deepEqual(
      read.blockers,
      clear
        ? []
        : [{ code: result, rule_id: rule.id, ...(result === 'P0_REVIEW_UNRESOLVED' && { review_note }) }],
    );
  },
);

Then('the P0 blocker for a disputed rule with no note has only its code and rule id', function () {
  const read = inspect(withRule({ review: 'discuss' }));
  assert.deepEqual(read.blockers, [{ code: 'P0_REVIEW_UNRESOLVED', rule_id: rule.id }]);
});

Then('a reviewer note with isolated surrogates across a newline is refused', function () {
  assert.throws(() => inspect(withRule({ review_note: '\ud834\n\udd1e' })), { name: 'ZodError' });
});

Then(
  'a modernization contract of {int} rules, sources, names, results and validations is read whole',
  function (count: number) {
    const names = Array.from({ length: count }, (_, rank) => `${rank} ${'n'.repeat(count)}`);
    const sources = names.map((_, rank) => ({ ...source, path: `src/${rank}.js` }));
    const phases = { ...phase, modules: names, entry_conditions: names, exit_conditions: names };
    const validation = names.map(() => check);
    const lists = { inputs: names, expected_outputs: names };
    const ruled = {
      ...packet,
      phase: phases,
      validation,
      basis: {
        kind: 'p0_rules',
        rules: [
          { ...rule, ...lists, review_note: 'n'.repeat(count), sources },
          ...names.map((_, rank) => ({ ...rule, id: `RULE_${rank}` })),
        ],
      },
    };
    const uplift = {
      ...packet,
      phase: { ...phases, mode: 'uplift' },
      validation,
      basis: { kind: 'uplift_baseline', baseline: source, results: sources, ...lists },
    };
    for (const input of [ruled, uplift]) {
      const read = inspect(input);
      assert.deepEqual(read.blockers, []);
      assert.deepEqual(
        [read.phase, read.basis, read.validation],
        [input.phase, input.basis, input.validation],
      );
    }
  },
);
