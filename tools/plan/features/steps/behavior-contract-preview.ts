import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Then, When } from '@cucumber/cucumber';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import type { AdmissionIssuers } from '../../src/infrastructure/admission.js';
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

async function invokePlan(
  [action, policy, ...extra]: readonly string[],
  issuers?: AdmissionIssuers,
  terminalAnswer?: () => string,
): Promise<Outcome> {
  const result = { code: -1, err: '', out: '' };
  result.code = await runPlan(
    {
      argv: [process.execPath, 'plan', action!, base('define'), base('proposal'), policy!, ...extra],
      stdout: { write: (text) => (result.out += text) },
      stderr: { write: (text) => (result.err += text) },
      ...(terminalAnswer === undefined ? {} : { readLine: terminalAnswer }),
    },
    issuers,
  );
  return result;
}

const plan = (action: string, policy: string, ...extra: string[]) => invokePlan([action, policy, ...extra]);

const prepare = (action: string, ...extra: string[]) => plan(action, base('policy'), ...extra);

function exampleContract(kind: string) {
  const uplift = kind.startsWith('uplift');
  const mode = uplift ? 'uplift' : kind.startsWith('reimagine') ? 'reimagine' : 'transform';
  return {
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
              review:
                kind.startsWith('reimagine') && kind !== 'reimagine-confirmed'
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
}

When('I prepare the pending Plan with behavior contract {string}', async function (kind: string) {
  const root = mkdtempSync(join(tmpdir(), 'plan-behavior-contract-'));
  try {
    const file = join(root, 'contract.json');
    writeFileSync(file, JSON.stringify(exampleContract(kind)));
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

const native = new WeakMap<
  object,
  { candidate: Outcome; ordinary: Outcome; summary: Outcome; approval: Outcome }
>();

When('I put behavior contract {string} in the ordinary Plan policy', async function (kind: string) {
  const root = mkdtempSync(join(tmpdir(), 'plan-native-behavior-contract-'));
  try {
    const policy = join(root, 'policy.json');
    const baseline = JSON.parse(readFileSync(base('policy'), 'utf8'));
    if (kind === 'malformed') baseline.modernization_behavior_contract = { phase: {} };
    else if (kind !== 'none') baseline.modernization_behavior_contract = exampleContract(kind);
    // The opt-out uses the same policy bytes: both its output and approval fingerprint must be unchanged.
    writeFileSync(policy, kind === 'none' ? readFileSync(base('policy')) : JSON.stringify(baseline));
    native.set(this, {
      candidate: await plan('prepare', policy),
      ordinary: await prepare('prepare'),
      summary: await plan('summary', policy),
      approval: await plan('approve', policy),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

Then('the ordinary Plan binds {string} as supplied, unexecuted obligations', function (mode: string) {
  const observed = native.get(this);
  assert.ok(observed);
  const { candidate, ordinary, summary, approval } = observed;
  assert.equal(candidate.code, 0, candidate.err);
  assert.equal(summary.code, 0, summary.err);
  assert.equal(approval.code, 2);
  assert.match(approval.err, /PLAN_APPROVAL_TERMINAL_REQUIRED/);
  assert.equal(approval.out, '');
  const draft = JSON.parse(candidate.out);
  const plain = JSON.parse(ordinary.out);
  assert.equal(draft.modernization.contract.phase.mode, mode);
  assert.equal(draft.modernization.validation_status, 'not_executed');
  assert.equal(draft.modernization.source_status, 'supplied_not_attested');
  assert.equal(draft.modernization.approval_scope, 'plan_inputs_only');
  assert.notEqual(draft.manifest.source_sha256.policy, plain.manifest.source_sha256.policy);
  assert.notEqual(draft.manifest.files_sha256['brief.md'], plain.manifest.files_sha256['brief.md']);
  assert.notEqual(draft.approval_sha256, plain.approval_sha256);
  assert.deepEqual(draft.files['step.json'], plain.files['step.json']);
  assert.match(summary.out, /## Modernization behavior contract/);
  assert.match(summary.out, /Validation is planned, not executed/);
  const basis = draft.modernization.contract.basis;
  assert.ok(
    basis.kind === 'p0_rules' ? basis.rules[0].sources.length : basis.baseline && basis.results.length,
  );
});

Then('the native Plan refuses with {string} before prompting for approval', function (named: string) {
  const observed = native.get(this);
  assert.ok(observed);
  for (const result of [observed.candidate, observed.summary, observed.approval]) {
    assert.equal(result.code, 2);
    assert.equal(result.out, '');
    assert.ok(result.err.includes(named), result.err);
    assert.ok(!result.err.includes('Type approve'), result.err);
  }
});

Then('removing the opt-in leaves the native Plan bytes unchanged', function () {
  const observed = native.get(this);
  assert.ok(observed);
  assert.deepEqual(observed.candidate, observed.ordinary);
  assert.doesNotMatch(observed.summary.out, /## Modernization behavior contract/);
});

function memoryAuthority() {
  const decisions = new Map<string, PlanApprovalDecision>();
  const noReceipt = (): never => assert.fail('the nominal Plan test must not involve Step admission');
  const issuers: AdmissionIssuers = {
    step: noReceipt,
    next: noReceipt,
    specimen: noReceipt,
    proof: noReceipt,
    approve: (decision) => {
      assert.equal(decisions.size, 0);
      decisions.set(decision.approval_sha256, decision);
      return { path: ':memory:' };
    },
    approval: (digest) => {
      const decision = decisions.get(digest);
      assert.ok(decision);
      return decision;
    },
  };
  return { decisions, issuers };
}

const materialized = new WeakMap<
  object,
  {
    prepared: Outcome;
    summary: Outcome;
    approval: Outcome;
    result: Outcome;
    decisions: Map<string, PlanApprovalDecision>;
    brief: Buffer;
  }
>();

When(
  'a Plan terminal fixture approves and materializes a modernization contract using an in-memory authority',
  async function () {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'plan-behavior-decision-'));
    try {
      const policy = join(root, 'policy.json');
      const baseline = JSON.parse(readFileSync(base('policy'), 'utf8'));
      const contract = exampleContract('transform');
      writeFileSync(policy, JSON.stringify({ ...baseline, modernization_behavior_contract: contract }));
      const { decisions, issuers } = memoryAuthority();
      const prepared = await invokePlan(['prepare', policy], issuers);
      const summary = await invokePlan(['summary', policy], issuers);
      const approval = await invokePlan(['approve', policy], issuers, () => 'approve');
      assert.equal(prepared.code, 0, prepared.err);
      assert.equal(approval.code, 0, approval.err);
      const folder = join(root, JSON.parse(prepared.out).manifest.step);
      const result = await invokePlan(['materialize', policy, folder], issuers);
      assert.equal(result.code, 0, result.err);
      materialized.set(this, {
        prepared,
        summary,
        approval,
        result,
        decisions,
        brief: readFileSync(join(folder, 'brief.md')),
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  },
);

Then('the stored Plan decision and materialized brief match the exact modernization preview', function () {
  const observed = materialized.get(this);
  assert.ok(observed);
  const { prepared, summary, approval, result, decisions, brief } = observed;
  const draft = JSON.parse(prepared.out);
  const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(summary.code, 0, summary.err);
  assert.equal(approval.out, summary.out);
  assert.match(approval.out, /Validation is planned, not executed/);
  assert.equal(decisions.size, 1);
  assert.deepEqual(decisions.get(draft.approval_sha256), {
    version: 2,
    decision: 'approve',
    approval_sha256: draft.approval_sha256,
    document_sha256: sha256(summary.out),
  });
  assert.deepEqual(JSON.parse(result.out).manifest, draft.manifest);
  assert.equal(sha256(brief), draft.manifest.files_sha256['brief.md']);
  assert.deepEqual(brief, Buffer.from(draft.files['brief.md']));
});
