import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { After, Given, Then, When } from '@cucumber/cucumber';
import { runPlan } from '../../src/main.js';
import { readLineFromFd } from '../../src/infrastructure/decision.js';

interface World {
  state: Record<string, unknown>;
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
  decision: string;
  folder: string;
  symlinkTarget?: string;
  approvalSha256?: string;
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

function invokePlan(args: readonly string[], readLine?: () => string | null): CommandResult {
  let out = '';
  let err = '';
  const code = runPlan({
    argv: [process.execPath, 'plan', ...args],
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
    ...(readLine ? { readLine } : {}),
  });
  return { code, out, err };
}

function createBaseFixture(world: World): HumanPlanFixture {
  const root = mkdtempSync(join(tmpdir(), 'aos-human-plan-'));
  const item: HumanPlanFixture = {
    root,
    define: join(root, 'define.json'),
    proposal: join(root, 'proposal.json'),
    policy: join(root, 'policy.json'),
    decision: join(root, 'decision.json'),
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

After<World>(function () {
  const item = fixtures.get(this);
  if (item) rmSync(item.root, { recursive: true, force: true });
});

Given('a minimal delivery Plan fixture', function (this: World) {
  const item = createBaseFixture(this);
  const prepared = invokePlan(['prepare', item.define, item.proposal, item.policy]);
  assert.equal(prepared.code, 0, prepared.err);
  item.approvalSha256 = (JSON.parse(prepared.out) as { approval_sha256: string }).approval_sha256;
});

Given(
  'a delivery Plan fixture with tickets, checks, reviews, and independent planning review',
  function (this: World) {
    const item = createBaseFixture(this);
    const define = JSON.parse(readFileSync(item.define, 'utf8'));
    define.handoff.tickets = [
      { id: 'TICKET-001', story_points: 3, depends_on: [], acceptance_ids: ['AC-001'] },
      { id: 'TICKET-002', story_points: 5, depends_on: ['TICKET-001'], acceptance_ids: ['AC-002'] },
    ];
    writeJson(item.define, define);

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

    const prepared = invokePlan(['prepare', item.define, item.proposal, item.policy]);
    assert.equal(prepared.code, 0, prepared.err);
    item.approvalSha256 = (JSON.parse(prepared.out) as { approval_sha256: string }).approval_sha256;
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

Given('the decision output path is {string}', function (this: World, target: string) {
  const item = getFixture(this);
  if (target === 'existing file') {
    writeFileSync(item.decision, 'keep-existing');
  } else if (target === 'symlink') {
    item.symlinkTarget = join(item.root, 'real-target.json');
    writeFileSync(item.symlinkTarget, 'keep-symlink-target');
    symlinkSync(item.symlinkTarget, item.decision);
  } else if (target === 'absent parent') {
    item.decision = join(item.root, 'missing-dir', 'decision.json');
  } else {
    assert.fail(target);
  }
});

When('I run plan summary once', function (this: World) {
  const item = getFixture(this);
  item.result = invokePlan(['summary', item.define, item.proposal, item.policy]);
});

When('I run plan summary twice', function (this: World) {
  const item = getFixture(this);
  item.firstResult = invokePlan(['summary', item.define, item.proposal, item.policy]);
  item.result = invokePlan(['summary', item.define, item.proposal, item.policy]);
});

When('I invoke the human Plan command with invalid {string}', function (this: World, shape: string) {
  const item = getFixture(this);
  const argvByShape: Record<string, readonly string[]> = {
    'summary-extra': ['summary', item.define, item.proposal, item.policy, 'extra'],
    'approve-short': ['approve', item.define, item.proposal, item.policy],
    'approve-extra': ['approve', item.define, item.proposal, item.policy, item.decision, 'extra'],
    'approve-empty': ['approve', item.define, item.proposal, item.policy, ''],
  };
  item.result = invokePlan(argvByShape[shape]!);
});

When('I run plan approve with confirmation {string}', function (this: World, reply: string) {
  const item = getFixture(this);
  const input = reply === '<EOF>' ? null : reply === '<whitespace>' ? '   \t  ' : reply;
  item.result = invokePlan(['approve', item.define, item.proposal, item.policy, item.decision], () => input);
});

When(
  'I run plan approve using the default stdin descriptor with {string}',
  function (this: World, raw: string) {
    const item = getFixture(this);
    const decoded = raw.replace(/\\n/g, '\n');
    const data = Buffer.from(decoded, 'utf8');
    let offset = 0;
    const realReadSync = fs.readSync;
    const stub = mock.method(
      fs,
      'readSync',
      (fd: number, buffer: NodeJS.ArrayBufferView, ...rest: unknown[]) => {
        if (fd !== 0) return (realReadSync as (...args: unknown[]) => number)(fd, buffer, ...rest);
        if (offset >= data.length) return 0;
        (buffer as Buffer)[0] = data[offset++]!;
        return 1;
      },
    );
    syncBuiltinESMExports();
    try {
      item.result = invokePlan(['approve', item.define, item.proposal, item.policy, item.decision]);
    } finally {
      stub.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

When('I read a line from a descriptor containing {string}', function (this: World, raw: string) {
  const root = mkdtempSync(join(tmpdir(), 'aos-fd-line-'));
  const file = join(root, 'input.txt');
  const content = raw.replace(/\\r/g, '\r').replace(/\\n/g, '\n');
  writeFileSync(file, content, 'utf8');
  const fd = openSync(file, 'r');
  try {
    const item: HumanPlanFixture = {
      root,
      define: '',
      proposal: '',
      policy: '',
      decision: '',
      folder: '',
      decodedLine: readLineFromFd(fd),
    };
    fixtures.set(this, item);
  } finally {
    closeSync(fd);
  }
});

Then('the decoded line is {string}', function (this: World, expected: string) {
  const item = getFixture(this);
  assert.equal(item.decodedLine, expected === '<null>' ? null : expected);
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
  const expected = [
    '# Plan: delivery',
    '',
    '- Run: run_human_demo',
    `- Approval fingerprint: ${item.approvalSha256!.slice(0, 12)}`,
    '',
    '## Objective',
    '',
    'Deliver human-readable plan validation.',
    '',
    '## Tickets',
    '',
    '| ID | Points | Depends on | Acceptance |',
    '| --- | --- | --- | --- |',
    '| TICKET-001 | 3 | none | AC-001 |',
    '| TICKET-002 | 5 | TICKET-001 | AC-002 |',
    '',
    '## Acceptance criteria (2)',
    '',
    '- AC-001: Show a scannable Markdown summary without raw JSON.',
    '- AC-002: Write a sealed decision file only after explicit confirmation.',
    '',
    '## Execution policy',
    '',
    '- Build: claude-sonnet-5-5 (medium)',
    '- Checks: lint, arch',
    '- Independent reviews: correctness (claude-opus-5-5, medium), security (claude-opus-5-5, high)',
    '',
    '## Independent planning review',
    '',
    '- Define: claude-fable-5-2 -> claude-opus-5-5 (clear)',
    '- Plan: claude-fable-5-2 -> claude-opus-5-5 (clear)',
    '',
  ].join('\n');
  assert.equal(item.result?.out, expected);
  assert.equal(item.result?.out.includes('```json'), false);
  assert.equal(item.result?.out.includes('{'), false);
});

Then('the summary shows empty tickets, checks, reviews, and unreviewed provenance', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  assert.equal(item.result?.err, '');
  const expected = [
    '# Plan: delivery',
    '',
    '- Run: run_human_demo',
    `- Approval fingerprint: ${item.approvalSha256!.slice(0, 12)}`,
    '',
    '## Objective',
    '',
    'Deliver human-readable plan validation.',
    '',
    '## Tickets',
    '',
    'None',
    '',
    '## Acceptance criteria (2)',
    '',
    '- AC-001: Show a scannable Markdown summary without raw JSON.',
    '- AC-002: Write a sealed decision file only after explicit confirmation.',
    '',
    '## Execution policy',
    '',
    '- Build: claude-sonnet-5-5 (medium)',
    '- Checks: none',
    '- Independent reviews: none',
    '',
    '## Independent planning review',
    '',
    'None (unreviewed proposal)',
    '',
  ].join('\n');
  assert.equal(item.result?.out, expected);
});

Then('the human Plan command refuses with {string}', function (this: World, error: string) {
  const item = getFixture(this);
  assert.deepEqual(item.result, { code: 2, out: '', err: `architect-os plan: ${error}\n` });
});

Then('the human Plan command prints usage', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 2);
  assert.equal(item.result?.out, '');
  assert.equal(
    item.result?.err,
    'architect-os plan: usage: plan prepare <define> <proposal> <policy> | plan summary <define> <proposal> <policy> | plan approve <define> <proposal> <policy> <decision-out> | plan materialize <define> <proposal> <policy> <decision> <folder>\n',
  );
});

Then('plan approve succeeds and writes a valid sealed decision file', function (this: World) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 0, item.result?.err ?? '');
  assert.equal(item.result?.err, '');
  assert.ok(item.result?.out.includes('# Plan: delivery\n'));
  assert.ok(item.result?.out.includes('\nApprove this plan? [approve/yes/y]: '));
  assert.ok(item.result?.out.endsWith(`Approved (${item.approvalSha256!.slice(0, 12)}): ${item.decision}\n`));
  assert.equal(existsSync(item.decision), true);
  assert.equal(statSync(item.decision).mode & 0o777, 0o600);
  const raw = readFileSync(item.decision, 'utf8');
  assert.ok(raw.endsWith('\n'));
  assert.deepEqual(JSON.parse(raw), {
    version: 1,
    decision: 'approve',
    approval_sha256: item.approvalSha256,
  });
});

Then('plan materialize accepts the written decision file', function (this: World) {
  const item = getFixture(this);
  const materialized = invokePlan([
    'materialize',
    item.define,
    item.proposal,
    item.policy,
    item.decision,
    item.folder,
  ]);
  assert.equal(materialized.code, 0, materialized.err);
  assert.equal(JSON.parse(materialized.out).status, 'materialized');
  assert.equal(existsSync(join(item.folder, 'step.json')), true);
});

Then('plan approve refuses with {string} and writes no decision file', function (this: World, error: string) {
  const item = getFixture(this);
  assert.equal(item.result?.code, 2);
  assert.equal(item.result?.err, `architect-os plan: ${error}\n`);
  if (error === 'PLAN_APPROVAL_DECLINED') {
    assert.ok(item.result?.out.includes('Approve this plan? [approve/yes/y]: '));
    assert.equal(item.result?.out.includes('Approved ('), false);
  } else {
    assert.equal(item.result?.out, '');
  }
  assert.equal(existsSync(item.decision), false);
});

Then(
  'plan approve refuses with {string} without replacing the target',
  function (this: World, error: string) {
    const item = getFixture(this);
    assert.equal(item.result?.code, 2);
    assert.equal(item.result?.err, `architect-os plan: ${error}\n`);
    if (item.symlinkTarget) {
      assert.equal(lstatSync(item.decision).isSymbolicLink(), true);
      assert.equal(readFileSync(item.symlinkTarget, 'utf8'), 'keep-symlink-target');
    } else if (existsSync(item.decision)) {
      assert.equal(readFileSync(item.decision, 'utf8'), 'keep-existing');
    }
  },
);
