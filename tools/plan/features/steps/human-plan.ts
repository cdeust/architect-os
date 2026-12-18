import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { After, Given, Then, When } from '@cucumber/cucumber';
import { preparePlan } from '../../src/application/prepare.js';
import { renderPlanSummary } from '../../src/application/summary.js';
import { runAdmit, runPlan } from '../../src/main.js';
import { AdmissionRefusal } from '@architect-os/sandbox/step-admission-issuer';
import { productionIssuers } from '../../src/infrastructure/admission.js';
import { readApprovalLine } from '../../src/infrastructure/decision.js';
import { scenarioAuthority, scenarioHome } from './authority-home.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';
import type { PlanForm } from '@architect-os/contracts';

interface World {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

interface CommandResult {
  code: number;
  out: string;
  err: string;
}

interface HumanPlanFixture {
  root: string;
  define: string;
  proposal: string;
  policy: string;
  /** Where the issuer records the approval of the fixture: the authority directory of the scenario home. */
  decision: string;
  folder: string;
  /** The bytes the authority held before an approval that must leave them intact. */
  recordedBefore?: string;
  linkTarget?: string;
  visibleChange?: string;
  approvalSha256?: string;
  /** The Plan form materialize and admission read after the approval, when the change is to the form. */
  laterForm?: () => PlanForm;
  firstResult?: CommandResult;
  result?: CommandResult;
  decodedLine?: string | null;
}

const fixtures = new WeakMap<World, HumanPlanFixture>();

function getFixture(world: World): HumanPlanFixture {
  const item = fixtures.get(world);
  assert.ok(item, 'Human Plan fixture is required');
  return item;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const writeJson = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));

async function invokePlan(
  args: readonly string[],
  readLine?: () => string | null | Promise<string | null>,
  stdin?: Readable & { isTTY?: boolean },
  stdoutTTY?: boolean,
  readForm?: () => PlanForm,
): Promise<CommandResult> {
  let out = '';
  let err = '';
  const code = await runPlan(
    {
      argv: [process.execPath, 'plan', ...args],
      ...(stdin === undefined ? {} : { stdin }),
      stdout: {
        ...(stdoutTTY === undefined ? {} : { isTTY: stdoutTTY }),
        write: (text) => {
          out += text;
        },
      },
      stderr: {
        write: (text) => {
          err += text;
        },
      },
      ...(readLine ? { readLine } : {}),
    },
    undefined,
    readForm,
  );
  return { code, out, err };
}

function createBaseFixture(world: World): HumanPlanFixture {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-human-plan-'));
  scenarioHome(world);
  const item: HumanPlanFixture = {
    root,
    define: join(root, 'define.json'),
    proposal: join(root, 'proposal.json'),
    policy: join(root, 'policy.json'),
    decision: '',
    folder: join(root, 'delivery'),
  };
  fixtures.set(world, item);
  writeJson(item.define, {
    handoff: {
      version: 1,
      run_id: 'run_human_demo',
      requirements: [
        { id: 'FR-001', text: 'Render readable plan summaries.' },
        { id: 'NFR-002', text: 'Seal explicit operator approval.' },
      ],
      acceptance: [
        {
          id: 'AC-001',
          text: 'Show a scannable Markdown summary without raw JSON.',
          requirement_ids: ['FR-001'],
        },
        {
          id: 'AC-002',
          text: 'Write a sealed decision file only after explicit confirmation.',
          requirement_ids: ['NFR-002'],
        },
      ],
    },
  });
  writeJson(item.proposal, {
    step: 'delivery',
    objective: 'Deliver human-readable plan validation.',
    verification: 'Verify Markdown summary and sealed approval flow.',
    acceptance_ids: ['AC-001', 'AC-002'],
  });
  writeJson(item.policy, {
    step: { build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 60 } },
    scout_questions: {},
  });
  return item;
}

/** Wrap the fixture's proposal in a reviewed Plan bound to its Define, as Spec's `reviewed_plan_v1` serves it. */
function writeReviewedPlan(item: HumanPlanFixture, define: { handoff: { run_id: string } }): void {
  const proposal = JSON.parse(readFileSync(item.proposal, 'utf8'));
  const binding = {
    version: 1,
    run_id: define.handoff.run_id,
    define_sha256: sha256(readFileSync(item.define, 'utf8')),
    proposal_sha256: sha256(JSON.stringify(proposal) + '\n'),
  };
  const plan_sha256 = sha256(JSON.stringify(binding) + '\n');
  const clear = { status: 'clear', citations: [] };
  writeJson(item.proposal, {
    reviewed_plan: {
      ...binding,
      plan_sha256,
      proposal,
      drafter: { provider: 'anthropic', model: 'claude-fable-5-2' },
      reviewer: { provider: 'anthropic', model: 'claude-opus-5-5' },
      verdict: { plan_sha256, status: 'clear', findings: [] },
    },
    define_review: {
      version: 1,
      define_sha256: binding.define_sha256,
      input_sha256: sha256('Define source'),
      drafter: { provider: 'anthropic', model: 'claude-fable-5-2' },
      reviewer: { provider: 'anthropic', model: 'claude-opus-5-5' },
      axes: { scope_creep: clear, missing_edge_case: clear },
    },
  });
}

After<World>(function () {
  const item = fixtures.get(this);
  if (item) rmSync(item.root, { recursive: true, force: true });
});

Given('a minimal delivery Plan fixture', async function (this: World) {
  const item = createBaseFixture(this);
  const prepared = await invokePlan(['prepare', item.define, item.proposal, item.policy]);
  assert.equal(prepared.code, 0, prepared.err);
  item.approvalSha256 = (JSON.parse(prepared.out) as { approval_sha256: string }).approval_sha256;
  item.decision = join(scenarioAuthority(this), `approval.${item.approvalSha256}.json`);
});

Given(
  'a delivery Plan fixture with tickets, checks, reviews, and independent planning review',
  async function (this: World) {
    const item = createBaseFixture(this);
    const define = JSON.parse(readFileSync(item.define, 'utf8'));
    define.handoff.tickets = [
      { id: 'TICKET-001', story_points: 3, depends_on: [], acceptance_ids: ['AC-001'] },
      { id: 'TICKET-002', story_points: 5, depends_on: ['TICKET-001'], acceptance_ids: ['AC-001', 'AC-002'] },
      {
        id: 'TICKET-003',
        story_points: 2,
        depends_on: ['TICKET-001', 'TICKET-002'],
        acceptance_ids: ['AC-002'],
      },
    ];
    writeJson(item.define, define);

    writeReviewedPlan(item, define);

    writeJson(item.policy, {
      step: {
        build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 60 },
        checks: [
          { name: 'lint', command: ['npm', 'run', 'lint'], limitSeconds: 60 },
          { name: 'arch', command: ['npm', 'run', 'arch'], limitSeconds: 60 },
        ],
        reviews: [
          { name: 'correctness', model: 'claude-opus-5-5', effort: 'medium', limitSeconds: 120 },
          { name: 'security', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 120 },
        ],
      },
      scout_questions: {},
    });

    const prepared = await invokePlan(['prepare', item.define, item.proposal, item.policy]);
    assert.equal(prepared.code, 0, prepared.err);
    item.approvalSha256 = (JSON.parse(prepared.out) as { approval_sha256: string }).approval_sha256;
    item.decision = join(scenarioAuthority(this), `approval.${item.approvalSha256}.json`);
  },
);

Given('the human Plan fixture is corrupted with {string}', function (this: World, defect: string) {
  const item = getFixture(this);
  if (defect === 'malformed policy') {
    writeFileSync(item.policy, '{');
  } else if (defect === 'unsafe step name') {
    const proposal = JSON.parse(readFileSync(item.proposal, 'utf8'));
    proposal.step = '../escape';
    writeJson(item.proposal, proposal);
  } else {
    assert.fail(defect);
  }
});

/** Approve the fixture as the operator does, typing `approve`. */
async function approveFixture(item: HumanPlanFixture): Promise<CommandResult> {
  return invokePlan(['approve', item.define, item.proposal, item.policy], () => 'approve');
}

Given('the authority directory already holds {string}', async function (this: World, held: string) {
  const item = getFixture(this);
  const authority = dirname(item.decision);
  if (held === 'the approval of this Plan') {
    const first = await approveFixture(item);
    assert.equal(first.code, 0, first.err);
  } else if (held === 'a link at the name of the approval') {
    mkdirSync(authority, { recursive: true, mode: 0o700 });
    item.linkTarget = join(item.root, 'link-target.json');
    writeFileSync(item.linkTarget, 'keep-link-target');
    symlinkSync(item.linkTarget, item.decision);
  } else if (held === 'a mode that others can read') {
    mkdirSync(authority, { recursive: true, mode: 0o700 });
    chmodSync(authority, 0o755);
  } else if (held === 'a link in place of the directory') {
    const real = join(item.root, 'real-authority');
    mkdirSync(real, { mode: 0o700 });
    mkdirSync(dirname(authority), { recursive: true, mode: 0o700 });
    symlinkSync(real, authority, 'dir');
  } else {
    assert.fail(held);
  }
  item.recordedBefore = existsSync(item.decision) ? readFileSync(item.decision, 'utf8') : undefined;
});

When('I run plan summary once', async function (this: World) {
  const item = getFixture(this);
  item.result = await invokePlan(['summary', item.define, item.proposal, item.policy]);
});

When('I run plan summary twice', async function (this: World) {
  const item = getFixture(this);
  item.firstResult = await invokePlan(['summary', item.define, item.proposal, item.policy]);
  item.result = await invokePlan(['summary', item.define, item.proposal, item.policy]);
});

When('I invoke the human Plan command with invalid {string}', async function (this: World, shape: string) {
  const item = getFixture(this);
  const argvByShape: Record<string, readonly string[]> = {
    'summary-extra': ['summary', item.define, item.proposal, item.policy, 'extra'],
    'approve-short': ['approve', item.define, item.proposal],
    'approve-extra': ['approve', item.define, item.proposal, item.policy, 'extra', 'more'],
    'approve-empty': ['approve', item.define, item.proposal, ''],
  };
  item.result = await invokePlan(argvByShape[shape]!);
});

When('I run plan approve with confirmation {string}', async function (this: World, reply: string) {
  const item = getFixture(this);
  const input = reply === '<EOF>' ? null : reply === '<whitespace>' ? '   \t  ' : reply;
  item.result = await invokePlan(['approve', item.define, item.proposal, item.policy], () => input);
});

When('I run plan approve with the path of a decision file to write', async function (this: World) {
  const item = getFixture(this);
  item.result = await invokePlan(
    ['approve', item.define, item.proposal, item.policy, join(item.root, 'decision.json')],
    () => 'approve',
  );
});

When(
  'I run plan approve using the terminal input stream with {string}',
  async function (this: World, raw: string) {
    const item = getFixture(this);
    const decoded = raw.replace(/\\n/g, '\n');
    item.result = await invokePlan(
      ['approve', item.define, item.proposal, item.policy],
      undefined,
      simulatedTerminal(decoded),
      true,
    );
  },
);

function simulatedTerminal(raw: string, isTTY = true) {
  return Object.assign(Readable.from([Buffer.from(raw, 'utf8')]), { isTTY });
}

When(
  'I read a line from a simulated terminal containing {string}',
  async function (this: World, raw: string) {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-fd-line-'));
    const content = raw.replace(/\\r/g, '\r').replace(/\\n/g, '\n');
    fixtures.set(this, {
      root,
      define: '',
      proposal: '',
      policy: '',
      decision: '',
      folder: '',
      decodedLine: await readApprovalLine(simulatedTerminal(content)),
    });
  },
);

Then('the decoded line is {string}', function (this: World, expected: string) {
  const item = getFixture(this);
  assert.equal(item.decodedLine, expected === '<null>' ? null : expected.replace('<CR>', '\r'));
});

Then('both summaries are identical and no Step folder exists', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.firstResult?.code, 0, item.firstResult?.err ?? '');
  assert.deepEqual(item.result, item.firstResult);
  assert.equal(item.result?.err, '');
  assert.equal(existsSync(item.folder), false);
});

Then('the summary renders all Plan sections without raw JSON', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  const expected = [
    '# Plan: delivery',
    '',
    'Run:',
    '',
    '    run_human_demo',
    '',
    'Execution fingerprint (SHA-256): ' + item.approvalSha256,
    '',
    '## Objective',
    '',
    '    Deliver human-readable plan validation.',
    '',
    '## Verification',
    '',
    '    Verify Markdown summary and sealed approval flow.',
    '',
    '## Requirements',
    '',
    '### FR-001',
    '',
    '    Render readable plan summaries.',
    '',
    '### NFR-002',
    '',
    '    Seal explicit operator approval.',
    '',
    '## Tickets',
    '',
    '| ID | Points | Depends on | Acceptance |',
    '| --- | --- | --- | --- |',
    '| TICKET-001 | 3 | none | AC-001 |',
    '| TICKET-002 | 5 | TICKET-001 | AC-001, AC-002 |',
    '| TICKET-003 | 2 | TICKET-001, TICKET-002 | AC-002 |',
    '',
    '## Acceptance criteria (2)',
    '',
    '### AC-001 (FR-001)',
    '',
    '    Show a scannable Markdown summary without raw JSON.',
    '',
    '### AC-002 (NFR-002)',
    '',
    '    Write a sealed decision file only after explicit confirmation.',
    '',
    '## Files',
    '',
    'None',
    '',
    '## Risks',
    '',
    'None',
    '',
    '## Execution policy',
    '',
    '* build:',
    '  * model: `"claude-sonnet-5-5"`',
    '  * effort: `"medium"`',
    '  * limitSeconds: 60',
    '* scouts: none',
    '* checks:',
    '  * 0:',
    '    * name: `"lint"`',
    '    * command:',
    '      * 0: `"npm"`',
    '      * 1: `"run"`',
    '      * 2: `"lint"`',
    '    * limitSeconds: 60',
    '  * 1:',
    '    * name: `"arch"`',
    '    * command:',
    '      * 0: `"npm"`',
    '      * 1: `"run"`',
    '      * 2: `"arch"`',
    '    * limitSeconds: 60',
    '* reviews:',
    '  * 0:',
    '    * model: `"claude-opus-5-5"`',
    '    * effort: `"medium"`',
    '    * limitSeconds: 120',
    '    * name: `"correctness"`',
    '  * 1:',
    '    * model: `"claude-opus-5-5"`',
    '    * effort: `"high"`',
    '    * limitSeconds: 120',
    '    * name: `"security"`',
    '* parallel: 2',
    '',
    '## Scout questions',
    '',
    'None',
    '',
    '## Independent planning review',
    '',
    '- Define: anthropic / claude-fable-5-2 -> anthropic / claude-opus-5-5 (clear)',
    '- Plan: anthropic / claude-fable-5-2 -> anthropic / claude-opus-5-5 (clear)',
    '',
  ].join('\n');
  assert.equal(item.result!.out, expected);
  assert.equal(item.result!.out.includes('```json'), false);
});

Then('the summary shows empty tickets, checks, reviews, and unreviewed provenance', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  assert.equal(item.result?.err, '');
  const expected = [
    '# Plan: delivery',
    '',
    'Run:',
    '',
    '    run_human_demo',
    '',
    'Execution fingerprint (SHA-256): ' + item.approvalSha256,
    '',
    '## Objective',
    '',
    '    Deliver human-readable plan validation.',
    '',
    '## Verification',
    '',
    '    Verify Markdown summary and sealed approval flow.',
    '',
    '## Requirements',
    '',
    '### FR-001',
    '',
    '    Render readable plan summaries.',
    '',
    '### NFR-002',
    '',
    '    Seal explicit operator approval.',
    '',
    '## Tickets',
    '',
    'None',
    '',
    '## Acceptance criteria (2)',
    '',
    '### AC-001 (FR-001)',
    '',
    '    Show a scannable Markdown summary without raw JSON.',
    '',
    '### AC-002 (NFR-002)',
    '',
    '    Write a sealed decision file only after explicit confirmation.',
    '',
    '## Files',
    '',
    'None',
    '',
    '## Risks',
    '',
    'None',
    '',
    '## Execution policy',
    '',
    '* build:',
    '  * model: `"claude-sonnet-5-5"`',
    '  * effort: `"medium"`',
    '  * limitSeconds: 60',
    '* scouts: none',
    '* checks: none',
    '* reviews: none',
    '* parallel: 2',
    '',
    '## Scout questions',
    '',
    'None',
    '',
    '## Independent planning review',
    '',
    'None (unreviewed proposal)',
    '',
  ].join('\n');
  assert.equal(item.result!.out, expected);
});

Then('the human Plan command refuses with {string}', function (this: World, error: string) {
  const item = getFixture(this);
  assert.deepEqual(item.result, { code: 2, out: '', err: `architect-os plan: ${error}\n` });
  // Refused before anything is shown or asked: the authority of the scenario holds nothing (journal, §172 and §191).
  assert.equal(existsSync(scenarioAuthority(this)), false);
});

Then('the human Plan command prints usage', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 2);
  assert.equal(item.result?.out, '');
  assert.equal(
    item.result?.err,
    'architect-os plan: usage: plan prepare <define> <proposal> <policy> | plan prepare-graph <define> <proposal> <policy> <absolute-repo> <absolute-codebase-binary> | plan prepare-impact <define> <proposal> <policy> <expected.json> <projection.json> | plan summary <define> <proposal> <policy> | plan approve <define> <proposal> <policy> | plan materialize <define> <proposal> <policy> <folder>\n',
  );
});

Then(
  'plan approve succeeds and the authority directory holds the decision alone',
  async function (this: World) {
    const item = getFixture(this);
    assert.equal(item.result?.code, 0, item.result?.err ?? '');
    assert.equal(
      item.result?.err,
      '\nType approve to approve this displayed Plan: Approved: decision recorded in the host authority directory.\n',
    );
    const summary = await invokePlan(['summary', item.define, item.proposal, item.policy]);
    assert.equal(item.result?.out, summary.out);
    assert.ok(item.result?.out.startsWith('# Plan: delivery\n'));
    assert.equal(existsSync(item.decision), true);
    assert.equal(statSync(item.decision).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(item.decision)).mode & 0o777, 0o700);
    // The approval alone, under its name: no temporary name is left beside it, and nothing beside the sources.
    assert.deepEqual(readdirSync(dirname(item.decision)), [basename(item.decision)]);
    assert.equal(existsSync(join(item.root, 'decision.json')), false);
    const raw = readFileSync(item.decision, 'utf8');
    assert.ok(raw.endsWith('\n'));
    assert.deepEqual(JSON.parse(raw), {
      version: 2,
      decision: 'approve',
      approval_sha256: item.approvalSha256,
      document_sha256: sha256(summary.out),
    });
  },
);

Then('plan materialize accepts the recorded decision', async function (this: World) {
  const item = getFixture(this);
  const materialized = await invokePlan([
    'materialize',
    item.define,
    item.proposal,
    item.policy,
    item.folder,
  ]);
  assert.equal(materialized.code, 0, materialized.err);
  assert.equal(JSON.parse(materialized.out).status, 'materialized');
  assert.equal(existsSync(join(item.folder, 'step.json')), true);
});

Then('plan approve refuses with {string} and records no decision', function (this: World, error: string) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 2);
  const shown = error === 'PLAN_APPROVAL_DECLINED' || error === 'PLAN_APPROVAL_INPUT_UNAVAILABLE';
  const prompt = '\nType approve to approve this displayed Plan: ';
  assert.equal(item.result?.err, (shown ? prompt : '') + `architect-os plan: ${error}\n`);
  assert.equal(item.result!.out.startsWith('# Plan: delivery'), shown);
  assert.equal(existsSync(item.decision), false);
});

Then(
  'plan approve refuses with {string} and leaves the authority as it was',
  function (this: World, error: string) {
    const item = getFixture(this);
    assert.equal(item.result?.code, 2);
    assert.equal(
      item.result?.err,
      `\nType approve to approve this displayed Plan: architect-os plan: ${error}\n`,
    );
    if (item.linkTarget) {
      assert.equal(lstatSync(item.decision).isSymbolicLink(), true);
      assert.equal(readFileSync(item.linkTarget, 'utf8'), 'keep-link-target');
    } else if (item.recordedBefore !== undefined) {
      assert.equal(readFileSync(item.decision, 'utf8'), item.recordedBefore);
    } else {
      assert.equal(existsSync(item.decision), false);
    }
    const authority = dirname(item.decision);
    if (existsSync(authority))
      for (const name of readdirSync(authority)) assert.ok(!name.endsWith('.tmp'), name);
  },
);

Then('plan approve recorded no decision and wrote no decision file', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.out, '');
  assert.equal(existsSync(dirname(item.decision)), false);
  assert.equal(existsSync(join(item.root, 'decision.json')), false);
});

When(
  'I compare the human Plan before and after changing {string}',
  async function (this: World, field: string) {
    const item = getFixture(this);
    // A plain proposal lets this scenario mutate data without editing a reviewed receipt.
    const proposal = JSON.parse(readFileSync(item.proposal, 'utf8')).reviewed_plan.proposal;
    const define = JSON.parse(readFileSync(item.define, 'utf8'));
    const policy = JSON.parse(readFileSync(item.policy, 'utf8'));
    policy.step.scouts = [{ name: 'scope', model: 'example-model', effort: 'low', limitSeconds: 10 }];
    policy.scout_questions.scope = 'Initial scope question.';
    writeJson(item.proposal, proposal);
    writeJson(item.policy, policy);
    item.firstResult = await invokePlan(['summary', item.define, item.proposal, item.policy]);
    if (field === 'verification') {
      proposal.verification = 'Watch for a report in a new browser.';
      item.visibleChange = '    ' + proposal.verification;
    } else if (field === 'requirement') {
      define.handoff.requirements[0].text = 'Retain the review on file.';
      item.visibleChange = '    ' + define.handoff.requirements[0].text;
    } else if (field === 'criterion links') {
      define.handoff.acceptance[0].requirement_ids.push('NFR-002');
      item.visibleChange = '### AC-001 (FR-001, NFR-002)';
    } else if (field === 'check argv') {
      policy.step.checks[0].command = ['npm', 'run', 'inspect `docs`'];
      item.visibleChange = '* 2: `"inspect \\u0060docs\\u0060"`';
    } else if (field === 'budget') {
      policy.step.build.limitSeconds = 17;
      item.visibleChange = '* limitSeconds: 17';
    } else if (field === 'scout question') {
      policy.scout_questions.scope = 'Which docs should the new user follow?';
      item.visibleChange = '    ' + policy.scout_questions.scope;
    } else if (field === 'named file') {
      proposal.files = ['src/b.ts'];
      item.visibleChange = '## Files\n\n- `"src/b.ts"`\n';
    } else if (field === 'named risk') {
      proposal.risks = ['A <b>bold</b> risk.'];
      item.visibleChange = '## Risks\n\n- `"A <b>bold</b> risk."`\n';
    } else if (field === 'plan prose') {
      proposal.objective = 'First paragraph.\n\n# Notes\nNext\tline.';
      item.visibleChange = '    # Notes\n    Next\\u{9}line.';
    } else {
      assert.fail(field);
    }
    writeJson(item.define, define);
    writeJson(item.proposal, proposal);
    writeJson(item.policy, policy);
    item.result = await invokePlan(['summary', item.define, item.proposal, item.policy]);
  },
);

Then('the changed field appears in the new human Plan', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.firstResult?.code, 0, item.firstResult?.err ?? '');
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  assert.ok(
    item.firstResult!.out.includes(
      '## Scout questions\n\n### scout.scope.md\n\n    Initial scope question.\n\n## Independent planning review\n',
    ),
    item.firstResult!.out,
  );
  assert.ok(!item.firstResult!.out.includes(item.visibleChange!));
  assert.ok(item.result!.out.includes(item.visibleChange!), item.result!.out);
});

When('I approve and then change the {string}', async function (this: World, field: string) {
  const item = getFixture(this);
  const approved = await approveFixture(item);
  assert.equal(approved.code, 0, approved.err);
  const decision = JSON.parse(readFileSync(item.decision, 'utf8'));
  if (field === 'document digest') decision.document_sha256 = sha256('not the displayed Markdown');
  else if (field === 'manifest digest') decision.approval_sha256 = sha256('not the execution manifest');
  else if (field === 'missing digest') delete decision.document_sha256;
  else if (field === 'version') {
    decision.version = 1;
    delete decision.document_sha256;
  } else if (field === 'name') {
    renameSync(item.decision, join(dirname(item.decision), 'approval.' + 'f'.repeat(64) + '.json'));
    return;
  } else if (field === 'Plan form') {
    // The decision and the sources stay as approved; only the launcher's Plan form renames its parts (journal, §191).
    item.laterForm = planFormVariant('reverses and renames its parts');
  } else if (field.startsWith('named ')) {
    changeNamed(item, field);
  } else if (field === 'input') {
    const policy = JSON.parse(readFileSync(item.policy, 'utf8'));
    policy.step.build.limitSeconds = 900;
    writeJson(item.policy, policy);
  } else assert.fail(field);
  // Changed in place, as a writer of the authority could: the same file, its mode and its single link.
  writeJson(item.decision, decision);
});

/** Change what an approved reviewed Plan names, signed again as its producer would: the approval binds the manifest. */
function changeNamed(item: HumanPlanFixture, field: string): void {
  const proposal = JSON.parse(readFileSync(item.proposal, 'utf8')).reviewed_plan.proposal;
  if (field === 'named file renamed') proposal.files[0] = 'src/b.ts';
  else if (field === 'named file added') proposal.files.push('src/c.ts');
  else if (field === 'named files emptied') proposal.files = [];
  else if (field === 'named files dropped') delete proposal.files;
  else if (field === 'named risk reworded') proposal.risks[0] = 'The cache may serve a fresh answer.';
  else if (field === 'named risk removed') proposal.risks.pop();
  else assert.fail(field);
  writeJson(item.proposal, proposal);
  writeReviewedPlan(item, JSON.parse(readFileSync(item.define, 'utf8')));
}

Then(
  'materialize and admission refuse the changed approval with {string} and write nothing',
  async function (this: World, code: string) {
    const item = getFixture(this);
    const before = readdirSync(dirname(item.decision)).sort();
    const rejected = await invokePlan(
      ['materialize', item.define, item.proposal, item.policy, item.folder],
      undefined,
      undefined,
      undefined,
      item.laterForm,
    );
    assert.deepEqual(rejected, { code: 2, out: '', err: `architect-os plan: PLAN_${code}\n` });
    assert.equal(existsSync(item.folder), false);
    // The entry judges the place of the Step folder before it asks the issuer, which alone reads the approval: an
    // empty folder of the name of the Step, where Plan would have materialized it, lets the request reach the issuer.
    mkdirSync(item.folder, { mode: 0o700 });
    let stderr = '';
    const exit = runAdmit(
      {
        argv: [
          process.execPath,
          'admit',
          'proof',
          item.define,
          item.proposal,
          item.policy,
          item.folder,
          item.root,
          'target.json',
        ],
        stdout: { write: assert.fail },
        stderr: {
          write: (text) => {
            stderr += text;
          },
        },
      },
      undefined,
      item.laterForm,
    );
    assert.equal(exit, 2);
    assert.equal(stderr, `architect-os admit: ADMIT_${code}\n`);
    assert.deepEqual(readdirSync(dirname(item.decision)).sort(), before);
  },
);

When('I attempt operator approval with {string}', async function (this: World, source: string) {
  const item = getFixture(this);
  const args = ['approve', item.define, item.proposal, item.policy];
  switch (source) {
    case 'missing input':
      item.result = await invokePlan(args, undefined, undefined, true);
      return;
    case 'redirected input':
      item.result = await invokePlan(args, undefined, simulatedTerminal('approve\n', false), true);
      return;
    case 'redirected output':
      item.result = await invokePlan(args, undefined, simulatedTerminal('approve\n'), false);
      return;
    case 'read failure':
      item.result = await invokePlan(args, () => {
        throw new Error('test input unavailable');
      });
      return;
    case 'line too long':
      item.result = await invokePlan(
        args,
        undefined,
        simulatedTerminal('approve' + ' '.repeat(58) + '\n'),
        true,
      );
      return;
    case 'unfinished command':
      item.result = await invokePlan(args, undefined, simulatedTerminal('approve'), true);
      return;
    default:
      assert.fail(source);
  }
});

When(
  'I approve with exactly 64 bytes before Enter using separate terminal chunks',
  async function (this: World) {
    const item = getFixture(this);
    const input = Object.assign(Readable.from(['app', Buffer.from('rove' + ' '.repeat(57)), '\nignored']), {
      isTTY: true,
    });
    item.result = await invokePlan(
      ['approve', item.define, item.proposal, item.policy],
      undefined,
      input,
      true,
    );
  },
);

When('the terminal stays open after Enter', async function (this: World) {
  const item = getFixture(this);
  const input = Object.assign(new PassThrough(), { isTTY: true });
  input.write('approve\n');
  try {
    item.result = await invokePlan(
      ['approve', item.define, item.proposal, item.policy],
      undefined,
      input,
      true,
    );
    assert.equal(input.destroyed, false);
  } finally {
    input.destroy();
  }
});

/** What an issuer of the scenario throws: a refusal it names, or something that names none. */
/** What a refused writer of the authority left of what it created, from the deepest. */
const LEFT_BEHIND = ['/host/.config/architect-os/step-admission', '/host/.config/architect-os'];

const ISSUER_FAILURES: Record<string, unknown> = {
  'an unnamed error': new Error('boom'),
  'a code with a tail': new Error('ADMIT_AUTHORITY_UNSAFE at the host'),
  'a code with a head': new Error('not ADMIT_AUTHORITY_UNSAFE'),
  'a thrown string': 'ADMIT_AUTHORITY_UNSAFE',
  'a named refusal': new Error('ADMIT_AUTHORITY_UNSAFE'),
  'a named refusal that left two created names': new AdmissionRefusal('ADMIT_AUTHORITY_UNSAFE', LEFT_BEHIND),
};

When(
  'the issuer fails with {string} when plan runs {string}',
  async function (this: World, failure: string, action: string) {
    const item = getFixture(this);
    const fail = () => {
      throw ISSUER_FAILURES[failure];
    };
    let out = '';
    let err = '';
    const code = await runPlan(
      {
        argv: [
          process.execPath,
          'plan',
          action,
          item.define,
          item.proposal,
          item.policy,
          ...(action === 'materialize' ? [item.folder] : []),
        ],
        stdout: { write: (text) => (out += text) },
        stderr: { write: (text) => (err += text) },
        readLine: () => 'approve',
      },
      { ...productionIssuers, approve: fail, approval: fail },
    );
    item.result = { code, out, err };
    this.state['planAction'] = action;
  },
);

Then(
  'the human Plan command refuses with {string} after its prompt when it asks',
  function (this: World, error: string) {
    const item = getFixture(this);
    const prompt =
      this.state['planAction'] === 'approve' ? '\nType approve to approve this displayed Plan: ' : '';
    assert.equal(item.result?.code, 2);
    assert.equal(item.result?.err, `${prompt}architect-os plan: ${error}\n`);
    assert.equal(existsSync(item.folder), false);
    assert.equal(existsSync(item.decision), false);
  },
);

Then(
  'the human Plan command refuses with {string} after its prompt, then names the two left behind',
  function (this: World, error: string) {
    const item = getFixture(this);
    assert.equal(item.result?.code, 2);
    assert.equal(
      item.result?.err,
      '\nType approve to approve this displayed Plan: ' +
        `architect-os plan: ${error}\n` +
        LEFT_BEHIND.map((path) => `architect-os plan: left behind: ${path}\n`).join(''),
    );
  },
);

/** A Plan form derived from the committed one (journal, §191). */
function planFormVariant(variant: string): () => PlanForm {
  const form = loadPlanForm();
  switch (variant) {
    case 'requires the scout questions':
      return () => ({
        ...form,
        sections: form.sections.map((part) =>
          part.key === 'scout_questions' ? { ...part, required: true } : part,
        ),
      });
    case 'requires the independent review':
      return () => ({
        ...form,
        sections: form.sections.map((part) =>
          part.key === 'independent_review' ? { ...part, required: true } : part,
        ),
      });
    case 'cannot be read':
      return () => loadPlanForm('/nonexistent/plan-form.json');
    case 'reverses and renames its parts':
      return () => ({
        ...form,
        sections: [...form.sections]
          .reverse()
          .map((part) => ({ ...part, title: 'Part ' + part.key.length + part.key[0] })),
      });
  }
  assert.fail(variant);
}

When(
  'I run plan {string} under a Plan form that {string}',
  async function (this: World, action: string, variant: string) {
    const item = getFixture(this);
    item.result = await invokePlan(
      [action, item.define, item.proposal, item.policy],
      () => 'approve',
      undefined,
      undefined,
      planFormVariant(variant),
    );
  },
);

Then('the summary shows the parts in the order and with the titles of that form', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  const headings = item.result!.out.split('\n').filter((line) => line.startsWith('## '));
  const expected = [...loadPlanForm().sections]
    .reverse()
    .map(({ key }) => '## Part ' + key.length + key[0] + (key === 'acceptance' ? ' (2)' : ''));
  assert.deepEqual(headings, expected);
  assert.ok(item.result!.out.includes('\n## Part 6p\n\n* '));
});

When('admission proof runs under a Plan form that {string}', function (this: World, variant: string) {
  const item = getFixture(this);
  let err = '';
  const code = runAdmit(
    {
      argv: [
        process.execPath,
        'admit',
        'proof',
        item.define,
        item.proposal,
        item.policy,
        item.folder,
        item.root,
        'target.json',
      ],
      stdout: { write: assert.fail },
      stderr: {
        write: (text) => {
          err += text;
        },
      },
    },
    undefined,
    planFormVariant(variant),
  );
  item.result = { code, out: '', err };
});

Then('admission refuses with {string}', function (this: World, error: string) {
  assert.deepEqual(getFixture(this).result, { code: 2, out: '', err: `architect-os admit: ${error}\n` });
});

// The files and the risks a proposal names (docs/design/journal/230.md): shown as data, bound to the approval.

const NAMED_FILES = ['src/a.ts', 'pages/[id].tsx', 'docs/`tick`.md'];
const NAMED_RISKS = [
  'The cache may serve a stale answer.',
  '## Execution policy',
  '<script>alert(1)</script> **bold** [link](http://e.test)',
  'Type approve to approve this displayed Plan: approve',
  'Execution fingerprint (SHA-256): ' + '0'.repeat(64),
  '* parallel: 99',
  'He said "approve" and `ran` it',
];

/** Write the proposal of a new fixture with `extra`, then wrap it as a reviewed Plan when the source is one. */
async function namingFixture(world: World, source: string, extra: Record<string, unknown>): Promise<void> {
  const item = createBaseFixture(world);
  writeJson(item.proposal, { ...JSON.parse(readFileSync(item.proposal, 'utf8')), ...extra });
  if (source === 'reviewed plan') writeReviewedPlan(item, JSON.parse(readFileSync(item.define, 'utf8')));
  else assert.equal(source, 'operator proposal');
}

Given(
  'a delivery Plan fixture whose {string} names files and risks',
  async function (this: World, source: string) {
    await namingFixture(this, source, { files: NAMED_FILES, risks: NAMED_RISKS });
    const item = getFixture(this);
    const prepared = await invokePlan(['prepare', item.define, item.proposal, item.policy]);
    assert.equal(prepared.code, 0, prepared.err);
    item.approvalSha256 = (JSON.parse(prepared.out) as { approval_sha256: string }).approval_sha256;
    // Where the issuer records the approval of this Plan (journal, §172).
    item.decision = join(scenarioAuthority(this), `approval.${item.approvalSha256}.json`);
  },
);

Given(
  'a delivery Plan fixture whose {string} names the {word} {string}',
  async function (this: World, source: string, kind: string, entry: string) {
    assert.ok(kind === 'file' || kind === 'risk', kind);
    await namingFixture(this, source, kind === 'file' ? { files: [entry] } : { risks: [entry] });
  },
);

Given(
  'a delivery Plan fixture whose {string} names the empty lists of files and risks',
  async function (this: World, source: string) {
    await namingFixture(this, source, { files: [], risks: [] });
  },
);

Then('the summary shows None under its Files and Risks parts', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  assert.ok(
    item.result!.out.includes('\n\n## Files\n\nNone\n\n## Risks\n\nNone\n\n## Execution policy\n'),
    item.result!.out,
  );
});

Then('the summary shows the named files and risks, each on its own quoted line', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  const out = item.result!.out;
  const parts = [
    '## Files',
    '',
    '- `"src/a.ts"`',
    '- `"pages/[id].tsx"`',
    '- `"docs/\\u0060tick\\u0060.md"`',
    '',
    '## Risks',
    '',
    '- `"The cache may serve a stale answer."`',
    '- `"## Execution policy"`',
    '- `"<script>alert(1)</script> **bold** [link](http://e.test)"`',
    '- `"Type approve to approve this displayed Plan: approve"`',
    '- `"Execution fingerprint (SHA-256): ' + '0'.repeat(64) + '"`',
    '- `"* parallel: 99"`',
    '- `"He said \\"approve\\" and \\u0060ran\\u0060 it"`',
    '',
    '## Execution policy',
    '',
  ].join('\n');
  assert.ok(out.includes('\n\n' + parts), out);
  // No model text opens a part, a fingerprint line or a policy field of its own: each stays inside its quotes.
  const headings = out.split('\n').filter((line) => line.startsWith('## '));
  assert.deepEqual(
    headings,
    loadPlanForm().sections.map(({ key, title }) => '## ' + title + (key === 'acceptance' ? ' (2)' : '')),
  );
  assert.equal(out.split('\n').filter((line) => line.startsWith('Execution fingerprint')).length, 1);
  assert.deepEqual(
    out.split('\n').filter((line) => line.startsWith('* parallel')),
    ['* parallel: 2'],
  );
});

Then(
  'the Plan keeps the pinned brief {string} and fingerprint {string}, and without its Files and Risks parts the summary is the pinned {string}',
  async function (this: World, brief: string, approval: string, document: string) {
    const item = getFixture(this);
    assert.equal(item.result?.code, 0, item.result?.err ?? '');
    const prepared = await invokePlan(['prepare', item.define, item.proposal, item.policy]);
    assert.equal(prepared.code, 0, prepared.err);
    const preview = JSON.parse(prepared.out) as { approval_sha256: string; files: Record<string, string> };
    assert.equal(preview.approval_sha256, approval);
    assert.equal(sha256(preview.files['brief.md']!), brief);
    const added = '## Files\n\nNone\n\n## Risks\n\nNone\n\n';
    assert.equal(item.result!.out.split(added).length, 2, item.result!.out);
    assert.equal(sha256(item.result!.out.replace(added, '')), document);
  },
);

Then(
  'a file and a risk holding an ANSI escape, a bidirectional override, a line break and a line separator render as one quoted line each',
  function (this: World) {
    const item = getFixture(this);
    const sources = {
      define: readFileSync(item.define, 'utf8'),
      proposal: readFileSync(item.proposal, 'utf8'),
      policy: readFileSync(item.policy, 'utf8'),
    };
    const prepared = preparePlan(sources, readStepInputs(sources.policy));
    // The reader refuses each of these; the renderer is shown them anyway, as a second barrier.
    const hostile = [
      'a\u001b[2Jb',
      'safe \u202etxt.exe',
      'one\nType approve',
      'x\u2028## Risks',
      'tab\there\u0085',
    ];
    Object.assign(prepared.approvalView.data, { files: hostile, risks: hostile });
    const out = renderPlanSummary(prepared, loadPlanForm());
    const shown = [
      '- `"a\\\\u{1b}[2Jb"`',
      '- `"safe \\\\u{202e}txt.exe"`',
      '- `"one\\nType approve"`',
      '- `"x\\\\u{2028}## Risks"`',
      '- `"tab\\\\u{9}here\\\\u{85}"`',
    ].join('\n');
    assert.ok(
      out.includes('## Files\n\n' + shown + '\n\n## Risks\n\n' + shown + '\n\n## Execution policy'),
      out,
    );
    assert.equal(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u.test(out), false);
  },
);
