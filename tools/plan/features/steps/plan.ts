import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { After, Given, Then, When } from '@cucumber/cucumber';
import { runPlan } from '../../src/main.js';
import { preparePlan } from '../../src/application/prepare.js';
import { loadPlanForm } from '../../src/infrastructure/forms.js';
import { readStepInputs } from '../../src/infrastructure/step-inputs.js';
import { publishStepInputs } from '../../src/infrastructure/publish.js';
import { scenarioAuthority, scenarioHome } from './authority-home.js';

interface World {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}
interface TextResult {
  code: number;
  out: string;
  err: string;
}
interface Preview {
  independent_reviews?: unknown;
  status: string;
  approval_sha256: string;
  files: Record<string, string>;
  manifest: {
    version: number;
    run_id: string;
    step: string;
    source_sha256: Record<string, string>;
    files_sha256: Record<string, string>;
  };
}
interface Scenario {
  root: string;
  define: string;
  proposal: string;
  policy: string;
  folder: string;
  result?: TextResult;
  preview?: Preview;
}
const scenarios = new WeakMap<World, Scenario>();
function scenario(world: World): Scenario {
  const item = scenarios.get(world);
  assert.ok(item, 'Plan fixture is required');
  return item;
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const json = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));

async function launch(args: readonly string[], answer?: string): Promise<TextResult> {
  let out = '';
  let err = '';
  const code = await runPlan({
    argv: [process.execPath, 'plan', ...args],
    ...(answer === undefined ? {} : { readLine: () => answer }),
    stdout: {
      write: (text) => {
        out += text;
      },
    },
    stderr: {
      write: (text) => {
        err += text;
      },
    },
  });
  return { code, out, err };
}

Given('a recorded delivery Plan input', function (this: World) {
  const root = mkdtempSync(join(tmpdir(), 'aos-plan-'));
  const item: Scenario = {
    root,
    define: join(root, 'define.json'),
    proposal: join(root, 'proposal.json'),
    policy: join(root, 'policy.json'),
    folder: join(root, 'delivery'),
  };
  scenarios.set(this, item);
  json(item.define, {
    handoff: {
      version: 1,
      run_id: 'run_delivery_demo',
      requirements: [
        { id: 'FR-001', text: 'Publish only the verified commit.' },
        { id: 'NFR-002', text: 'Retain the exact ruleset verdict.' },
      ],
      acceptance: [
        {
          id: 'AC-001',
          text: 'Verify the checked commit and evidence.',
          requirement_ids: ['FR-001', 'NFR-002'],
        },
        {
          id: 'AC-002',
          text: 'Stop before publication when CI only is requested.',
          requirement_ids: ['FR-001'],
        },
      ],
    },
  });
  json(item.proposal, {
    step: 'delivery',
    objective: 'Deliver the commit accepted by the gate.',
    verification: 'Observe a CI-only stop and the verified commit.',
    acceptance_ids: ['AC-001', 'AC-002'],
  });
  json(item.policy, {
    step: { build: { model: 'operator-build', effort: 'medium', limitSeconds: 60 } },
    scout_questions: {},
  });
});

Given('the Plan uses the bundled first Plan example', function (this: World) {
  const item = scenario(this);
  const example = join(process.cwd(), 'docs', 'examples', 'first-plan');
  for (const key of ['define', 'proposal', 'policy'] as const) {
    writeFileSync(item[key], readFileSync(join(example, `${key}.json`)));
  }
  item.folder = join(item.root, 'update-docs');
});

Then('the first Plan preview covers the documented criterion', function (this: World) {
  const preview = scenario(this).preview;
  assert.equal(preview?.manifest.step, 'update-docs');
  assert.deepEqual(JSON.parse(preview!.files['step.json']!).acceptance, ['AC-001']);
});

After<World>(function () {
  const item = scenarios.get(this);
  if (item) rmSync(item.root, { recursive: true });
});

function scout(item: Scenario) {
  const policy = load(item.policy);
  policy.step.scouts = [{ name: 'history', model: 'operator-scout', effort: 'low', limitSeconds: 30 }];
  policy.scout_questions = { history: 'Where is the CI-only stop enforced?\n' };
  json(item.policy, policy);
}

Given('the saved Define handoff contains ticket estimates', function (this: World) {
  const item = scenario(this);
  const define = load(item.define);
  define.handoff.tickets = [
    { id: 'TICKET-001', story_points: 5, depends_on: [], acceptance_ids: ['AC-001'] },
    { id: 'TICKET-002', story_points: 13, depends_on: ['TICKET-001'], acceptance_ids: ['AC-002'] },
  ];
  json(item.define, define);
});

Given('the Plan reads the saved Define and verified proposal CLI output', function (this: World) {
  const item = scenario(this);
  const result = this.state['defineResult'] as TextResult & { stdout: string };
  assert.equal(result.code, 0);
  writeFileSync(item.define, result.stdout);
  writeFileSync(item.proposal, this.state['verifiedProposalOutput'] as string);
});

Then(
  'the approved Step inputs contain the tickets and the operator build configuration',
  function (this: World) {
    const item = scenario(this);
    assert.equal(item.result?.code, 0);
    const files = item.preview!.files;
    const expected = load(item.define).handoff.tickets;
    assert.ok(files['step.json']!.endsWith('\n'));
    assert.deepEqual(JSON.parse(files['step.json']!), {
      build: { model: 'operator-build', effort: 'medium', limitSeconds: 60 },
      scouts: [],
      checks: [],
      reviews: [],
      parallel: 2,
      tickets: expected,
      acceptance:
        load(item.proposal).acceptance_ids ?? load(item.proposal).reviewed_plan.proposal.acceptance_ids,
    });
    assert.deepEqual(JSON.parse(files['brief.md']!.split('```')[1]!.slice(4)).tickets, expected);
  },
);

When('the ticket estimate changes after approval', function (this: World) {
  const item = scenario(this);
  const define = load(item.define);
  define.handoff.tickets[0].story_points = 8;
  json(item.define, define);
});
Given('the Plan policy includes a named scout', function (this: World) {
  scout(scenario(this));
});

Given('the Plan input is changed to {string}', async function (this: World, change: string) {
  const item = scenario(this);
  const define = load(item.define);
  const proposal = load(item.proposal);
  const policy = load(item.policy);
  switch (change) {
    case 'invalid handoff tickets':
      define.handoff.tickets = [
        { id: 'TICKET-001', story_points: 5, depends_on: ['TICKET-001'], acceptance_ids: ['AC-001'] },
      ];
      break;
    case 'proposal tickets':
      proposal.tickets = [];
      break;
    case 'policy acceptance':
      policy.step.acceptance = ['AC-001', 'AC-002'];
      break;
    case 'policy tickets':
      policy.step.tickets = [
        { id: 'TICKET-001', story_points: 5, depends_on: [], acceptance_ids: ['AC-001'] },
      ];
      break;
    case 'invalid utf8': {
      const text = readFileSync(item.proposal, 'utf8');
      const at = text.indexOf('Deliver');
      writeFileSync(
        item.proposal,
        Buffer.concat([Buffer.from(text.slice(0, at)), Buffer.from([255]), Buffer.from(text.slice(at))]),
      );
      return;
    }
    case 'byte order mark':
      writeFileSync(item.proposal, '\uFEFF' + readFileSync(item.proposal, 'utf8'));
      return;
    case 'historical refusal':
      json(item.define, { error: { code: 'define_document_invalid' } });
      return;
    case 'unlinked acceptance':
      define.handoff.acceptance[0].requirement_ids = ['FR-001'];
      break;
    case 'unknown criterion':
      proposal.acceptance_ids = ['AC-001', 'AC-099'];
      break;
    case 'incomplete coverage':
      proposal.acceptance_ids = ['AC-001'];
      break;
    case 'repeated criterion':
      proposal.acceptance_ids = ['AC-001', 'AC-001'];
      break;
    case 'proposal command':
      proposal.command = ['git', 'push'];
      break;
    case 'policy command':
      policy.step.build.command = ['git', 'push'];
      break;
    case 'malformed policy':
      writeFileSync(item.policy, '{');
      return;
    case 'prototype question':
      Object.defineProperty(policy.scout_questions, '__proto__', {
        enumerable: true,
        value: 'Extra question',
      });
      break;
    case 'extra question':
      policy.scout_questions.extra = 'Extra question';
      break;
    case 'wrong question':
    case 'missing question':
    case 'blank question': {
      scout(item);
      const next = load(item.policy);
      next.scout_questions =
        change === 'wrong question'
          ? { other: 'What?' }
          : change === 'blank question'
            ? { history: ' ' }
            : {};
      json(item.policy, next);
      return;
    }
    case 'blank objective':
      proposal.objective = ' ';
      break;
    case 'blank verification':
      proposal.verification = ' ';
      break;
    case 'unsafe step name':
      proposal.step = '../escape';
      break;
    default:
      throw Error(change);
  }
  json(item.define, define);
  json(item.proposal, proposal);
  json(item.policy, policy);
});

async function prepare(item: Scenario): Promise<TextResult> {
  const result = await launch(['prepare', item.define, item.proposal, item.policy]);
  item.result = result;
  if (result.code === 0) item.preview = JSON.parse(result.out);
  return result;
}
When('I prepare the Plan once', async function (this: World) {
  await prepare(scenario(this));
});
When('I prepare the Plan twice', async function (this: World) {
  const item = scenario(this);
  const first = await prepare(item);
  assert.equal(first.code, 0, first.err);
  assert.deepEqual(await prepare(item), first);
});
Then('the Plan digest is stable and no Step folder exists', function (this: World) {
  const item = scenario(this);
  assert.equal(item.preview?.status, 'pending');
  assert.equal(item.preview?.approval_sha256, hash(JSON.stringify(item.preview.manifest)));
  assert.equal(existsSync(item.folder), false);
});

/**
 * The operator approves the displayed Plan as `plan approve` asks, typing `answer`: on `approve` the issuer records the
 * decision in the authority directory of the scenario home (journal, §172).
 */
async function approve(world: World, item: Scenario, answer = 'approve'): Promise<TextResult> {
  scenarioHome(world);
  const result = await launch(['approve', item.define, item.proposal, item.policy], answer);
  if (answer === 'approve') assert.equal(result.code, 0, result.err);
  return result;
}
When('the operator records an approval of the preview', async function (this: World) {
  await approve(this, scenario(this));
});

/** The approval the authority of the scenario holds for the preview, changed by `edit` in place, as it is. */
function changeRecorded(world: World, item: Scenario, edit: (decision: Record<string, unknown>) => unknown) {
  const path = join(scenarioAuthority(world), `approval.${item.preview!.approval_sha256}.json`);
  const decision = load(path);
  const changed = edit(decision) ?? decision;
  writeFileSync(path, JSON.stringify(changed));
}

When('the Plan decision is {string}', async function (this: World, kind: string) {
  const item = scenario(this);
  scenarioHome(this);
  if (kind === 'missing') return;
  if (kind === 'changed question') {
    scout(item);
    await prepare(item);
    await approve(this, item);
    const policy = load(item.policy);
    policy.scout_questions.history = 'Another host question.';
    json(item.policy, policy);
    return;
  }
  if (kind === 'rejected') {
    assert.deepEqual((await approve(this, item, 'reject')).code, 2);
    return;
  }
  await approve(this, item);
  switch (kind) {
    case 'another approval digest':
      changeRecorded(this, item, (decision) => void (decision.approval_sha256 = '0'.repeat(64)));
      break;
    case 'another document':
      changeRecorded(this, item, (decision) => void (decision.document_sha256 = hash('another Markdown')));
      break;
    case 'version 1':
      changeRecorded(this, item, ({ decision, approval_sha256 }) => ({
        version: 1,
        decision,
        approval_sha256,
      }));
      break;
    case 'injected command':
      changeRecorded(this, item, (decision) => void (decision.argv = ['git', 'push']));
      break;
    case 'changed Define':
      writeFileSync(item.define, readFileSync(item.define, 'utf8') + '\n');
      break;
    case 'changed proposal':
      writeFileSync(item.proposal, readFileSync(item.proposal, 'utf8') + '\n');
      break;
    case 'changed policy':
      writeFileSync(item.policy, readFileSync(item.policy, 'utf8') + '\n');
      break;
    default:
      throw Error(kind);
  }
});

When('I materialize the Plan with the path of a decision file', async function (this: World) {
  const item = scenario(this);
  const decision = join(item.root, 'decision.json');
  json(decision, {
    version: 2,
    decision: 'approve',
    approval_sha256: item.preview!.approval_sha256,
    document_sha256: hash('a document'),
  });
  item.result = await launch(['materialize', item.define, item.proposal, item.policy, decision, item.folder]);
});

When('I materialize the Plan', async function (this: World) {
  const item = scenario(this);
  item.result = await launch(['materialize', item.define, item.proposal, item.policy, item.folder]);
  this.state['planFolder'] = item.folder;
  this.state['planManifest'] = item.preview?.manifest;
  this.state['planSources'] = {
    root: item.root,
    define: item.define,
    proposal: item.proposal,
    policy: item.policy,
    preview: item.preview,
  };
});

When('the Plan destination is {string}', function (this: World, choice: string) {
  const item = scenario(this);
  switch (choice) {
    case 'relative':
      item.folder = 'delivery';
      break;
    case 'different name':
      item.folder = join(item.root, 'other');
      break;
    case 'already exists':
      mkdirSync(item.folder);
      writeFileSync(join(item.folder, 'step.json'), 'keep');
      break;
    case 'worktree':
    case 'worktree alias':
    case 'archive alias': {
      const repo = join(item.root, 'checkout');
      const parent = join(repo, choice === 'archive alias' ? 'steps' : 'intake');
      mkdirSync(parent, { recursive: true });
      writeFileSync(join(repo, '.git'), 'gitdir: /some/repo/.git/worktrees/checkout');
      if (choice === 'worktree') {
        item.folder = join(parent, 'delivery');
      } else {
        symlinkSync(parent, join(item.root, 'alias'));
        item.folder = join(item.root, 'alias', 'delivery');
      }
      break;
    }
    case 'absent parent':
      item.folder = join(item.root, 'absent', 'delivery');
      break;
    default:
      throw Error(choice);
  }
});

Then('Plan refuses with {string} and publishes nothing', function (this: World, error: string) {
  const item = scenario(this);
  assert.deepEqual(item.result, { code: 2, out: '', err: `architect-os plan: ${error}\n` });
  assert.equal(existsSync(item.folder), false);
});
Then('Plan refuses the destination without replacing existing files', function (this: World) {
  const item = scenario(this);
  assert.deepEqual(item.result, { code: 2, out: '', err: 'architect-os plan: PLAN_PUBLISH_REFUSED\n' });
  if (existsSync(item.folder)) assert.equal(readFileSync(join(item.folder, 'step.json'), 'utf8'), 'keep');
});

Then('the materialized files match the preview and its manifest', function (this: World) {
  const { result, preview, folder, define, proposal, policy } = scenario(this);
  assert.equal(result?.code, 0, result?.err ?? 'Missing Plan result');
  assert.ok(preview && result);
  assert.deepEqual(JSON.parse(result.out), {
    status: 'materialized',
    manifest: preview.manifest,
    approval_sha256: preview.approval_sha256,
    folder,
  });
  assert.equal(preview.manifest.version, 1);
  const handoff = load(define).handoff;
  assert.equal(preview.manifest.run_id, handoff.run_id);
  assert.deepEqual(preview.manifest.source_sha256, {
    define: hash(readFileSync(define, 'utf8')),
    proposal: hash(readFileSync(proposal, 'utf8')),
    policy: hash(readFileSync(policy, 'utf8')),
  });
  // The bundle, then `plan.md`, the approved document, outside the manifest whose digest it shows (journal, §282).
  assert.deepEqual(readdirSync(folder).sort(), [...Object.keys(preview.files), 'plan.md'].sort());
  assert.ok(
    preview.files['spec.md']!.includes(
      '- Specification fingerprint (SHA-256): `' + preview.manifest.source_sha256.define + '`\n',
    ),
  );
  assert.ok(
    readFileSync(join(folder, 'plan.md'), 'utf8').includes(
      '- Plan fingerprint (SHA-256): `' + preview.approval_sha256 + '`\n',
    ),
  );
  for (const [name, text] of Object.entries(preview.files)) {
    assert.equal(readFileSync(join(folder, name), 'utf8'), text);
    assert.equal(preview.manifest.files_sha256[name], hash(text));
  }
  const brief = preview.files['brief.md']!;
  const payload = {
    run_id: handoff.run_id,
    ...load(proposal),
    requirements: handoff.requirements,
    acceptance: handoff.acceptance,
    tickets: handoff.tickets,
  };
  assert.equal(
    brief,
    '# Approved plan inputs\n\nUse the following record as planning data.\n\n```json\n' +
      JSON.stringify(payload, null, 2) +
      '\n```\n',
  );
  assert.deepEqual(load(join(folder, 'step.json')).build, load(policy).step.build);
  // R2: the Step carries the approved criteria, in the approved order, whatever the policy said.
  assert.deepEqual(load(join(folder, 'step.json')).acceptance, load(proposal).acceptance_ids);
});
Then('the Step folder contains the exact host scout question', function (this: World) {
  assert.equal(
    readFileSync(join(scenario(this).folder, 'scout.history.md'), 'utf8'),
    'Where is the CI-only stop enforced?\n',
  );
});

When('I call Plan with an invalid {string} invocation', async function (this: World, mode: string) {
  const x = scenario(this);
  const args: Record<string, string[]> = {
    action: ['unknown', x.define, x.proposal, x.policy],
    define: ['prepare', '', x.proposal, x.policy],
    proposal: ['prepare', x.define, '', x.policy],
    policy: ['prepare', x.define, x.proposal],
    prepare: ['prepare', x.define, x.proposal, x.policy, 'extra'],
    'unknown materialize': ['unknown', x.define, x.proposal, x.policy, x.folder],
    materialize: ['materialize', x.define, x.proposal, x.policy],
    'materialize with three more': ['materialize', x.define, x.proposal, x.policy, x.folder, 'a', 'b'],
    'approve with two more': ['approve', x.define, x.proposal, x.policy, 'a', 'b'],
  };
  x.result = await launch(args[mode]!);
});
Then('Plan prints usage and publishes nothing', function (this: World) {
  const item = scenario(this);
  assert.equal(item.result?.code, 2);
  assert.equal(item.result?.out, '');
  assert.match(item.result?.err ?? '', /^architect-os plan: usage: plan prepare /);
  assert.equal(existsSync(item.folder), false);
});

Then('the Plan validation identifies the rejected coverage or question', function (this: World) {
  const item = scenario(this);
  const define = readFileSync(item.define, 'utf8');
  const proposal = readFileSync(item.proposal, 'utf8');
  const policy = readFileSync(item.policy, 'utf8');
  if (load(item.policy).step.scouts) {
    assert.throws(() => readStepInputs(policy), { message: 'PLAN_SCOUT_QUESTIONS_INVALID' });
  } else {
    assert.throws(() => preparePlan({ define, proposal, policy }, readStepInputs(policy), loadPlanForm()), {
      message: 'PLAN_COVERAGE_INVALID',
    });
  }
});

When('I simulate a failed write of the approved Step policy', async function (this: World) {
  const item = scenario(this);
  const realWrite = fs.writeFileSync;
  const io = mock.method(
    fs,
    'writeFileSync',
    (...[path, data, options]: Parameters<typeof writeFileSync>) => {
      if (path === join(item.folder, 'step.json')) throw new Error('injected write failure');
      realWrite(path, data, options);
    },
  );
  const mkdir = mock.method(fs, 'mkdirSync');
  syncBuiltinESMExports();
  try {
    item.result = await launch(['materialize', item.define, item.proposal, item.policy, item.folder]);
    const claim = mkdir.mock.calls[0]?.arguments;
    assert.equal(claim?.[0], item.folder);
    assert.deepEqual(claim?.[1], { mode: 0o700 });
    assert.deepEqual(io.mock.calls[0]?.arguments[2], { flag: 'wx' });
    assert.equal(io.mock.calls[0]?.arguments[0], join(item.folder, 'brief.md'));
  } finally {
    io.mock.restore();
    mkdir.mock.restore();
    syncBuiltinESMExports();
  }
});

Then('the Plan publisher detects the archived destination', function (this: World) {
  const item = scenario(this);
  assert.throws(() => publishStepInputs(item.folder, 'delivery', item.preview!.files), {
    message: 'PLAN_DESTINATION_RESERVED',
  });
});

Then('the Plan publisher detects the invalid destination', function (this: World) {
  const item = scenario(this);
  assert.throws(() => publishStepInputs(item.folder, 'delivery', item.preview!.files), {
    message: 'PLAN_DESTINATION_INVALID',
  });
});

Given('the recorded proposal carries independent Define and Plan reviews', function (this: World) {
  const item = scenario(this);
  const proposal = load(item.proposal);
  const binding = {
    version: 1,
    run_id: load(item.define).handoff.run_id,
    define_sha256: hash(readFileSync(item.define, 'utf8')),
    proposal_sha256: hash(JSON.stringify(proposal) + '\n'),
  };
  const plan_sha256 = hash(JSON.stringify(binding) + '\n');
  const drafter = { provider: 'openai', model: 'fixture-drafter' };
  const reviewer = { provider: 'google', model: 'fixture-reviewer' };
  const clear = { status: 'clear', citations: [] };
  json(item.proposal, {
    reviewed_plan: {
      ...binding,
      plan_sha256,
      proposal,
      drafter,
      reviewer,
      verdict: { plan_sha256, status: 'clear', findings: [] },
    },
    define_review: {
      version: 1,
      define_sha256: binding.define_sha256,
      input_sha256: hash('Define fixture'),
      drafter: { provider: 'anthropic', model: 'define-author' },
      reviewer: { provider: 'openai', model: 'define-reviewer' },
      axes: { scope_creep: clear, missing_edge_case: clear },
    },
  });
});

When('the reviewed Plan bytes are changed after review', function (this: World) {
  const item = scenario(this);
  const receipt = load(item.proposal);
  receipt.reviewed_plan.proposal.objective = 'A different plan.';
  json(item.proposal, receipt);
});

Then('the Plan preview binds the complete review receipt', function (this: World) {
  const item = scenario(this);
  assert.equal(item.result?.code, 0);
  assert.equal(item.preview?.status, 'pending');
  assert.equal(
    item.preview?.manifest.source_sha256['reviewed_plan'],
    hash(readFileSync(item.proposal, 'utf8')),
  );
  const receipt = load(item.proposal);
  assert.equal(
    item.preview?.manifest.source_sha256['proposal'],
    hash(JSON.stringify(receipt.reviewed_plan.proposal) + '\n'),
  );
  assert.deepEqual(item.preview?.independent_reviews, {
    define: {
      drafter: receipt.define_review.drafter,
      reviewer: receipt.define_review.reviewer,
      status: 'clear',
    },
    plan: {
      drafter: receipt.reviewed_plan.drafter,
      reviewer: receipt.reviewed_plan.reviewer,
      status: 'clear',
    },
  });
  assert.equal(existsSync(item.folder), false);
});

Then(
  'preparing the independently reviewed receipt with a changed {string} rejects the binding',
  function (this: World, field: string) {
    const item = scenario(this);
    const define = readFileSync(item.define, 'utf8');
    const policy = readFileSync(item.policy, 'utf8');
    const receipt = load(item.proposal);
    const plan = receipt.reviewed_plan;
    switch (field) {
      case 'run':
        plan.run_id += '-other';
        break;
      case 'Define digest':
        plan.define_sha256 = receipt.define_review.define_sha256 = hash('different Define');
        break;
      case 'proposal digest':
        plan.proposal_sha256 = hash('different proposal');
        break;
      case 'binding digest':
        plan.plan_sha256 = plan.verdict.plan_sha256 = hash('different binding');
        break;
      default:
        assert.fail(field);
    }
    assert.throws(
      () =>
        preparePlan(
          { define, proposal: JSON.stringify(receipt), policy },
          readStepInputs(policy),
          loadPlanForm(),
        ),
      { message: 'PLAN_REVIEW_EVIDENCE_MISMATCH' },
    );
  },
);

Then('Plan reports a schema error for the JSON primitive {string}', function (this: World, proposal: string) {
  const item = scenario(this);
  const define = readFileSync(item.define, 'utf8');
  const policy = readFileSync(item.policy, 'utf8');
  assert.throws(() => preparePlan({ define, proposal, policy }, readStepInputs(policy), loadPlanForm()), {
    name: 'ZodError',
  });
});

Given('the proposal uses {string} criterion IDs', function (this: World, change: string) {
  const item = scenario(this),
    proposal = load(item.proposal);
  switch (change) {
    case 'padded':
      proposal.acceptance_ids[0] = ' ' + proposal.acceptance_ids[0] + ' ';
      break;
    case 'reordered':
      proposal.acceptance_ids.reverse();
      break;
    case 'extra trailing':
      proposal.acceptance_ids.push('AC-099');
      break;
    default:
      assert.fail(change);
  }
  json(item.proposal, proposal);
});

Then('preparing the reviewed proposal refuses its coverage', function (this: World) {
  const item = scenario(this),
    define = readFileSync(item.define, 'utf8'),
    proposal = readFileSync(item.proposal, 'utf8'),
    policy = readFileSync(item.policy, 'utf8');
  assert.throws(() => preparePlan({ define, proposal, policy }, readStepInputs(policy), loadPlanForm()), {
    message: 'PLAN_COVERAGE_INVALID',
  });
});

Then('the prepared Plan contains the normalized criteria in the supplied order', function (this: World) {
  const item = scenario(this);
  assert.equal(item.result?.code, 0);
  const brief = item.preview!.files['brief.md']!;
  const data = JSON.parse(brief.split('```json\n')[1]!.split('\n```')[0]!);
  assert.deepEqual(
    data.acceptance_ids,
    load(item.proposal).acceptance_ids.map((id: string) => id.trim()),
  );
});

Given('the host binds the Plan checks {string}', function (this: World, bindings: string) {
  const item = scenario(this);
  const policy = load(item.policy);
  policy.step.checks = ['syntax', 'behavior'].map((name) => ({
    name,
    command: ['check', name],
    limitSeconds: 60,
  }));
  policy.step.acceptanceChecks =
    bindings === 'none'
      ? []
      : bindings.split(' ').map((row) => {
          const [id, check] = row.split('=');
          return { id, check };
        });
  json(item.policy, policy);
});
Then('the Step binds the two checks to the approved criteria', async function (this: World) {
  const item = scenario(this);
  const plan = item.preview!;
  const summary = await launch(['summary', item.define, item.proposal, item.policy]);
  assert.equal(summary.code, 0);
  assert.match(summary.out, /AC-001.*requires.*syntax.*All earlier checks must pass first/);
  assert.match(summary.out, /AC-002.*requires.*behavior.*All earlier checks must pass first/);
  const step = plan.files['step.json']!;
  assert.deepEqual(JSON.parse(step).acceptanceChecks, [
    { id: 'AC-001', check: 'syntax' },
    { id: 'AC-002', check: 'behavior' },
  ]);
  assert.equal(plan.manifest.files_sha256['step.json'], hash(step));
});
