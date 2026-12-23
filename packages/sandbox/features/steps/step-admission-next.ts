import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { mock } from 'node:test';
import { ClaudeBuilder } from '../../src/builder.js';
import * as issuer from '../../src/step-admission-issuer.js';
import {
  parseSealedStepAdmission,
  readStepAdmission,
  requireStepAdmission,
  type StepAdmissionAuthority,
  type StepAdmissionSubject,
} from '../../src/step-admission.js';
import { parseStepFile } from '../../src/step-file.js';
import { runStepNext, stepNextDependencies } from '../../src/step-next-tool.js';
import { stepRecordSchema } from '../../src/step-record.js';
import { artifactFile } from '../../src/step-store.js';
import { launcherFiles, runStep, stepDependencies, type StepDependencies } from '../../src/step-tool.js';
import { fingerprintTree } from '../../src/tree-fingerprint.js';
import { commitAllInFixture } from '../git-fixture.js';
import { heldSpecimens, provenProof } from './specimen-fixture.js';
import { fixtureGit } from './pass-repository.js';
import { Given, PKG, Then, When, launcherUnderFile, stored, type SandboxWorld } from './helpers.js';
import { repoOf } from './runner.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

interface NextIssuance {
  root: string;
  runtimeRoot: string;
  worktree: string;
  authority: string;
  host: issuer.AdmissionHost;
  env: NodeJS.ProcessEnv;
  pass1Folder: string;
  pass1Receipt: issuer.IssuedAdmission;
  previousReceiptPath: string;
  publishedFolder: string;
  retainedFolder: string;
  nextFolder: string;
  receiptCountBefore: number;
  issued?: issuer.IssuedAdmission;
  refusal?: string;
}

const nextIssuance = (world: SandboxWorld) => stored<NextIssuance>(world, 'nextIssuance');

function privateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

function privateJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function makeRefusedRecord(
  stepName: string,
  inputs: Record<string, string>,
  tree: { commit: string; tree: string; clean: boolean },
  admissionSha: string | undefined,
  options: { outcome?: 'refused' | 'passed'; checkPassed?: boolean } = {},
) {
  const outcome = options.outcome ?? 'refused';
  const checkPassed = options.checkPassed ?? false;
  return {
    step: stepName,
    startedAt: '2026-12-06T20:00:00.000Z',
    tree,
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, hash(v)])),
    work: { before: '1'.repeat(40), after: '2'.repeat(40) },
    ...(admissionSha === undefined ? {} : { admission_sha256: admissionSha }),
    launcher: { 'code.json': hash('code') },
    sessions: [
      {
        role: 'build',
        model: 'claude-sonnet-5-5',
        effort: 'medium',
        completed: true,
        exitCode: 0,
        stopped: false,
        durationSeconds: 10,
        costUsd: 0.05,
        costByModel: { 'claude-sonnet-5-5': 0.05 },
      },
      {
        role: 'review',
        name: 'quality',
        model: 'claude-opus-5-5',
        effort: 'high',
        completed: true,
        exitCode: 0,
        stopped: false,
        durationSeconds: 12,
        costUsd: 0.08,
        costByModel: { 'claude-opus-5-5': 0.08 },
      },
    ],
    checks: [
      {
        name: 'unit',
        passed: checkPassed,
        stopped: false,
        durationSeconds: 2,
      },
    ],
    reviews: [
      {
        name: 'quality',
        verdict: outcome === 'passed' ? 'accept' : 'request_changes',
        findings: outcome === 'passed' ? 0 : 1,
        criteria: [{ id: 'AC-001', status: outcome === 'passed' ? 'met' : 'unmet' }],
      },
    ],
    outcome,
  };
}

function writePublishedAndRetained(
  worktree: string,
  runtimeRoot: string,
  runId: string,
  stepName: string,
  inputs: Record<string, string>,
  admissionSha: string,
  refusal: { reason: string; quoted: readonly string[] } = {
    reason: 'Missing edge case check.',
    quoted: ['export const x = 1;'],
  },
) {
  const tree = fingerprintTree(worktree);
  const published = join(worktree, 'steps', stepName);
  mkdirSync(published, { recursive: true });
  for (const [file, text] of Object.entries(inputs)) writeFileSync(join(published, file), text);
  const retained = join(runtimeRoot, 'state', 'steps', runId, stepName);
  privateDir(retained);
  privateJson(join(retained, 'check.unit.json'), {
    command: ['npm', 'test'],
    exitCode: 1,
    stopped: false,
    durationSeconds: 2,
    cut: false,
    output: 'FAIL: expected 2, got 1',
  });
  privateJson(join(retained, 'review.quality.verdict.json'), {
    verdict: 'request_changes',
    findings: refusal.quoted.map((quote) => ({
      level: 'rule',
      file: 'src/index.ts',
      line: 1,
      quote,
      reason: refusal.reason,
    })),
    not_checked: [],
    criteria: [{ id: 'AC-001', status: 'unmet', evidence: [], reason: refusal.reason }],
    claims: [],
  });
  const recorded = makeRefusedRecord(stepName, inputs, tree, admissionSha);
  const record = {
    ...recorded,
    reviews: recorded.reviews.map((review) => ({ ...review, findings: refusal.quoted.length })),
    kept: {
      run: runId,
      files: Object.fromEntries(
        ['check.unit.json', 'review.quality.verdict.json'].map((file) => [
          file,
          hash(readFileSync(join(retained, file), 'utf8')),
        ]),
      ),
    },
  };
  const recordText = JSON.stringify(record, null, 2) + '\n';
  writeFileSync(join(published, 'record.json'), recordText);
  commitAllInFixture(worktree, 'record refused pass ' + stepName);
  privateJson(join(retained, artifactFile('pass.commit', undefined)), {
    commit: fingerprintTree(worktree).commit,
    record_sha256: hash(recordText),
  });
  return { published, retained };
}

function runStepNextFixture(
  env: NodeJS.ProcessEnv,
  published: string,
  retained: string,
  nextFolder: string,
): void {
  let out = '';
  let err = '';
  const code = runStepNext(
    stepNextDependencies({
      argv: [process.execPath, 'step-next', published, retained, nextFolder],
      env,
      stdout: new Writable({
        write(chunk, _enc, cb) {
          out += String(chunk);
          cb();
        },
      }),
      stderr: new Writable({
        write(chunk, _enc, cb) {
          err += String(chunk);
          cb();
        },
      }),
    }),
  );
  assert.equal(code, 0, `step:next failed: ${err} (${out})`);
}

/** What the issuer and Step share of a first pass: its intake folder, its sealed receipt and the host that issued it. */
interface FirstPass {
  root: string;
  runtimeRoot: string;
  worktree: string;
  authority: string;
  host: issuer.AdmissionHost;
  env: NodeJS.ProcessEnv;
  folder: string;
  files: Record<string, string>;
  receipt: issuer.IssuedAdmission;
}

/**
 * The first pass `name`, admitted by the production issuer on the scenario's worktree. Its files are named in the
 * order `runStep` records their digests (`inputs` of src/step-tool.ts): the brief, the step file, then each scout.
 */
function admitFirstPass(
  world: SandboxWorld,
  version: 1 | 2,
  name: string,
  step: Record<string, unknown>,
): FirstPass {
  const { worktree } = repoOf(world);
  // The destination the target names, as a clone holds it: the Step reads the review policy of the repository in that
  // commit (src/git-destination-tree.ts), and refuses a repository that does not hold the reference.
  fixtureGit(
    worktree,
    'update-ref',
    'refs/remotes/origin/main',
    fixtureGit(worktree, 'rev-parse', 'HEAD').trim(),
  );
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-admit-next-')));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));

  const runtimeRoot = process.env.ARCHITECT_OS_RUNTIME_ROOT!;
  assert.ok(runtimeRoot, 'test must run under ./aos');
  const env: NodeJS.ProcessEnv = process.env;

  const folder = join(root, 'intake', name);
  mkdirSync(folder, { recursive: true });
  const files: Record<string, string> = {
    'brief.md': '# Approved plan inputs\n\nDeliver the verified commit.\n',
    'step.json': `${JSON.stringify(step, null, 2)}\n`,
    'scout.history.md': 'Where is the CI-only stop enforced?\n',
    // The specification, a file of the bundle the manifest binds (journal, §282).
    'spec.md': '# Specification: delivery\n',
  };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
  // The document the operator approved, beside the bundle as `plan materialize` writes it, out of the manifest whose
  // digest it shows (journal, §282).
  const document = '# Operator Plan\n';
  writeFileSync(join(folder, 'plan.md'), document);

  const define = hash('reviewed Define');
  const manifest = {
    version: 1 as const,
    run_id: 'run_delivery_demo',
    step: name,
    source_sha256: {
      define,
      proposal: hash('reviewed proposal'),
      reviewed_plan: hash('reviewed Plan receipt'),
      policy: hash('policy'),
    },
    files_sha256: Object.fromEntries(Object.entries(files).map(([file, text]) => [file, hash(text)])),
  };
  const review = (drafter: string, reviewer: string) => ({
    drafter: { provider: 'openai' as const, model: drafter },
    reviewer: { provider: 'google' as const, model: reviewer },
    status: 'clear' as const,
  });
  const approval_sha256 = hash(JSON.stringify(manifest));
  const approval = {
    version: 2 as const,
    decision: 'approve' as const,
    approval_sha256,
    document_sha256: hash(document),
  };
  const plan: issuer.ApprovedPlan = {
    manifest,
    approval,
    define: { sha256: define, review: review('define-author', 'define-reviewer') },
    plan: {
      sha256: manifest.source_sha256.proposal,
      define_sha256: define,
      raw_receipt_sha256: manifest.source_sha256.reviewed_plan,
      review: review('plan-author', 'plan-reviewer'),
    },
  };
  const readLauncher = (file: string) => readFileSync(join(PKG, file), 'utf8');
  const authority = join(root, 'home', '.config', 'architect-os', 'step-admission');
  const target = join(root, 'target.json');
  writeFileSync(
    target,
    JSON.stringify({
      description: 'Fixture delivery target.',
      repository: 'cdeust/architect-os',
      remote: 'origin',
      destination: 'main',
      workPrefix: 'deliver/',
      pullRequestTitle: 'Deliver the step ${name}',
      trialPrefix: 'sentinel/gate-1a-',
      requires: { step: { outcome: 'passed', checks: ['unit'] }, gate: 'none', ci: 'none' },
      appendOnly: [],
    }),
  );

  const held = heldSpecimens();
  const host: issuer.AdmissionHost = {
    readLauncher,
    launcherRoot: PKG,
    specimens: () => held.sources,
    specimensCommitted: () => true,
    fingerprint: (wt) => fingerprintTree(wt),
    authority: () => authority,
    uid: () => process.getuid?.(),
  };

  // The approval the operator typed, recorded where `plan approve` records it (journal, §172).
  issuer.writePlanApproval(approval, host);
  const issued = issuer.issueStepAdmission(
    {
      plan,
      specimens: provenProof(parseStepFile(step), held.specimens()),
      folder,
      worktree,
      target,
    },
    host,
  );
  const receipt = version === 1 ? sealedBeforeApprovalAuthority(issued) : issued;
  // What the folder holds, as Step reads it: the bundle and the approved document beside it.
  return {
    root,
    runtimeRoot,
    worktree,
    authority,
    host,
    env,
    folder,
    files: { ...files, 'plan.md': document },
    receipt,
  };
}

/**
 * The receipt as it was sealed before §172, when a version 1 decision could still be approved: the same payload with
 * that approval, sealed by the same digest, in place of the issued one. No issuer seals one any more.
 */
function sealedBeforeApprovalAuthority(issued: issuer.IssuedAdmission): issuer.IssuedAdmission {
  const sealed = JSON.parse(readFileSync(issued.path, 'utf8'));
  const { decision, approval_sha256 } = sealed.payload.approval;
  sealed.payload.approval = { version: 1, decision, approval_sha256 };
  const approved_sha256 = hash(JSON.stringify(sealed.payload));
  const path = join(dirname(issued.path), `${basename(issued.path).split('-')[0]}-${approved_sha256}.json`);
  writeFileSync(path, JSON.stringify({ ...sealed, approved_sha256 }) + '\n', { mode: 0o600, flag: 'wx' });
  rmSync(issued.path);
  return { path, approved_sha256 };
}

/**
 * The receipt as it was sealed before §282, when the folder held no plan.md: the same payload without its digest,
 * sealed by its own digest in place of the issued one. No issuer seals one any more.
 */
function sealedBeforeReadableDocuments(issued: issuer.IssuedAdmission): issuer.IssuedAdmission {
  const sealed = JSON.parse(readFileSync(issued.path, 'utf8'));
  delete sealed.payload.inputs_sha256['plan.md'];
  const approved_sha256 = hash(JSON.stringify(sealed.payload));
  const path = join(dirname(issued.path), `${basename(issued.path).split('-')[0]}-${approved_sha256}.json`);
  writeFileSync(path, JSON.stringify({ ...sealed, approved_sha256 }) + '\n', { mode: 0o600, flag: 'wx' });
  rmSync(issued.path);
  return { path, approved_sha256 };
}

/** The state the scenarios of the next-pass issuer work on, once `published` and `retained` hold a refused pass. */
function refusedFirstPass(
  world: SandboxWorld,
  first: FirstPass,
  published: string,
  retained: string,
  nextFolder: string,
): void {
  world.state['nextIssuance'] = {
    root: first.root,
    runtimeRoot: first.runtimeRoot,
    worktree: first.worktree,
    authority: first.authority,
    host: first.host,
    env: first.env,
    pass1Folder: first.folder,
    pass1Receipt: first.receipt,
    previousReceiptPath: first.receipt.path,
    publishedFolder: published,
    retainedFolder: retained,
    nextFolder,
    receiptCountBefore: readdirSync(first.authority).length,
  } satisfies NextIssuance;
}

const prepareRefusedStep = (version: 1 | 2, reason?: () => string, before282 = false) =>
  function (this: SandboxWorld, nextName: string) {
    const admitted = admitFirstPass(this, version, 'delivery', {
      build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 600 },
      scouts: [{ name: 'history', model: 'claude-sonnet-5-5', effort: 'low', limitSeconds: 300 }],
      checks: [{ name: 'unit', command: ['npm', 'test'], limitSeconds: 60 }],
      reviews: [{ name: 'quality', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 }],
      acceptance: ['AC-001'],
    });
    const { 'plan.md': _document, ...bundle } = admitted.files;
    const first = before282
      ? { ...admitted, files: bundle, receipt: sealedBeforeReadableDocuments(admitted.receipt) }
      : admitted;
    const runId = `test-admit-next-${randomUUID().slice(0, 8)}`;
    const runStateRoot = join(first.runtimeRoot, 'state', 'steps', runId);
    this.cleanups.push(() => rmSync(runStateRoot, { recursive: true, force: true }));
    const { published, retained } = writePublishedAndRetained(
      first.worktree,
      first.runtimeRoot,
      runId,
      'delivery',
      first.files,
      first.receipt.approved_sha256,
      reason && { reason: reason(), quoted: ['export const x = 1;'] },
    );
    const nextFolder = join(first.root, 'intake', nextName);
    runStepNextFixture(first.env, published, retained, nextFolder);
    refusedFirstPass(this, first, published, retained, nextFolder);
  };

/** The home of the account as the account database gives it, real path: what the host writes as `<home>`. */
const homeOfAccount = (): string => realpathSync(os.userInfo().homedir);

Given(
  'a refused pass 1 Step with its sealed receipt, retained state and step:next folder {string}, whose review cites a file under the home of the account and one under HOME',
  prepareRefusedStep(
    2,
    () => `Reads ${homeOfAccount()}/cited.ts and ${process.env['HOME']!}/cited.ts without a check.`,
  ),
);

Then(
  'the brief of the next folder cites the first as {string}, and the second, under HOME, by another name',
  function (cited: string) {
    assert.notEqual(process.env['HOME'], homeOfAccount());
    const brief = readFileSync(join(nextIssuance(this).nextFolder, 'brief.md'), 'utf8');
    assert.ok(brief.includes(`Reads ${cited} and `), brief);
    assert.ok(!brief.includes(`and ${cited} without a check.`), brief);
    assert.ok(!brief.includes(homeOfAccount()), 'the brief holds the home of the account');
  },
);

Given(
  'a refused pass 1 Step with its sealed receipt, retained state and step:next folder {string}',
  prepareRefusedStep(2),
);

Given(
  'a refused pass 1 Step admitted before §282, without plan.md, with its sealed receipt, retained state and step:next folder {string}',
  prepareRefusedStep(2, undefined, true),
);

Given(
  'the operator approves the same Plan again, which records the same decision',
  function (this: SandboxWorld) {
    const item = nextIssuance(this);
    const previous = parseSealedStepAdmission(
      readStepAdmission(item.previousReceiptPath, item.worktree, item.authority),
    );
    assert.ok(previous && previous.payload.approval.version === 2);
    // `plan approve` on the same three sources renders the same document: the same decision, through the one writer.
    issuer.writePlanApproval(previous.payload.approval, item.host);
    item.receiptCountBefore = readdirSync(item.authority).length;
  },
);

Given('the authority directory no longer holds the approval of the Plan', function (this: SandboxWorld) {
  const item = nextIssuance(this);
  for (const name of readdirSync(item.authority))
    if (name.startsWith('approval.')) rmSync(join(item.authority, name));
  item.receiptCountBefore = readdirSync(item.authority).length;
});

Given('the authority directory of the host is gone, its receipts with it', function (this: SandboxWorld) {
  const item = nextIssuance(this);
  rmSync(item.authority, { recursive: true });
});

Then(
  'the next-pass issuer refuses with {string} and the authority directory is not created again',
  function (this: SandboxWorld, code: string) {
    const item = nextIssuance(this);
    assert.equal(item.issued, undefined);
    assert.equal(item.refusal, code);
    // The reading of the previous receipt creates nothing, not even the directory it reads in.
    assert.equal(existsSync(item.authority), false);
  },
);

Given(
  'a refused pass 1 Step with its sealed receipt, retained state and step:next folder {string} using approval version {int}',
  function (this: SandboxWorld, nextName: string, version: number) {
    assert.ok(version === 1 || version === 2);
    prepareRefusedStep(version).call(this, nextName);
  },
);

// --- the joint: the production Step, step:next, the issuer, then the production Step again ---------------------

/** One pass of the production Step, as its process ended it. */
interface PlayedPass {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * One pass of `npm run step` on `folder`, with the dependencies of production (`stepDependencies`): its file store
 * under the admitted run, its reading of the worktree, its git, its publication and its `admit`, which reads
 * `receipt` from the authority directory of the host. Three ports alone are scripted, those whose adapter of
 * production starts a model or a sandbox: the sessions answer the committed streams (as features/steps/pass-commit.ts
 * plays its build), and the check ends with `checkExit`. The home of the host is the one of the scenario for the
 * time of the pass (as features/steps/step-tool.ts isolates its Step host), so the authority `admit` computes is the
 * directory the issuer wrote, never the operator's own.
 */
async function playProductionStep(
  world: SandboxWorld,
  item: NextIssuance,
  folder: string,
  receipt: string,
  script: { review: string; checkExit: number },
): Promise<PlayedPass> {
  const name = basename(folder);
  const run = process.env.ARCHITECT_OS_RUN_DIR!;
  assert.ok(run, 'test must run under ./aos');
  // What the store of production reserves for this pass (src/step-outputs.ts), removed with the scenario.
  for (const reserved of [
    join(item.runtimeRoot, 'state', 'steps', basename(run), name),
    join(run, 'tmp', 'steps', name),
  ])
    world.cleanups.push(() => rmSync(reserved, { recursive: true, force: true }));
  const played: PlayedPass = { code: -1, stdout: '', stderr: '' };
  const stdout = new PassThrough().on('data', (chunk: Buffer) => (played.stdout += chunk.toString()));
  const stderr = new PassThrough().on('data', (chunk: Buffer) => (played.stderr += chunk.toString()));
  const streams: Record<string, string> = {
    'scout.json': 'scout-facts-a.jsonl',
    'code.json': 'build-exact.jsonl',
    'review.json': script.review,
  };
  const session: StepDependencies['session'] = async (tool, _argv, _brief, _limit, onOutput) => {
    const stream = streams[tool];
    assert.ok(stream, `no stream scripted for ${tool}`);
    onOutput(readFileSync(join(PKG, 'fixtures', stream)));
    return { exitCode: 0, stopped: false };
  };
  const user = os.userInfo();
  const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: join(item.root, 'home') }));
  syncBuiltinESMExports();
  try {
    const production = stepDependencies({
      ...process,
      argv: [process.execPath, 'step', folder],
      env: { ...process.env, INIT_CWD: item.worktree, ARCHITECT_OS_STEP_EVIDENCE: receipt },
      cwd: () => item.worktree,
      stdout,
      stderr,
      progress: new PassThrough().resume(),
      stdin: new PassThrough(),
    } as unknown as Parameters<typeof stepDependencies>[0]);
    played.code = await runStep({
      ...production,
      session,
      builder: new ClaudeBuilder(session),
      check: async () => ({
        exitCode: script.checkExit,
        stopped: false,
        output: `unit ended with ${script.checkExit}\n`,
        cut: false,
      }),
    });
  } finally {
    info.mock.restore();
    syncBuiltinESMExports();
  }
  return played;
}

const publishedRecord = (worktree: string, name: string) =>
  stepRecordSchema().parse(JSON.parse(readFileSync(join(worktree, 'steps', name, 'record.json'), 'utf8')));

Given(
  'a pass {string} with one scout, admitted by the issuer, that the production Step played and refused',
  async function (this: SandboxWorld, name: string) {
    const { worktree } = repoOf(this);
    // The file the committed streams of the scout and of the reviews quote, in the tree before the pass starts.
    mkdirSync(join(worktree, 'src'));
    writeFileSync(
      join(worktree, 'src', 'a.ts'),
      'export const a = 1;\nconst b = 2;\nexport const x = a + b;\n',
    );
    commitAllInFixture(worktree, 'the source the sessions quote');
    const first = admitFirstPass(this, 2, name, {
      build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 600 },
      scouts: [{ name: 'history', model: 'claude-sonnet-5-5', effort: 'low', limitSeconds: 300 }],
      checks: [{ name: 'unit', command: ['npm', 'test'], limitSeconds: 60 }],
      reviews: [{ name: 'quality', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 }],
    });
    const published = join(worktree, 'steps', name);
    const retained = join(
      first.runtimeRoot,
      'state',
      'steps',
      basename(process.env.ARCHITECT_OS_RUN_DIR!),
      name,
    );
    // No next folder yet: step:next writes it from what this pass leaves.
    refusedFirstPass(this, first, published, retained, join(first.root, 'intake', 'not-written'));
    const played = await playProductionStep(this, nextIssuance(this), first.folder, first.receipt.path, {
      review: 'review-request-changes.jsonl',
      checkExit: 1,
    });
    assert.deepEqual({ code: played.code, stderr: played.stderr }, { code: 1, stderr: '' });
    const record = publishedRecord(worktree, name);
    assert.equal(record.outcome, 'refused');
    assert.equal(record.admission_sha256, first.receipt.approved_sha256);
    // The order `runStep` writes, which is not the sorted order of the receipt: the joint must hold on it.
    assert.deepEqual(Object.keys(record.inputs), [
      'brief.md',
      'step.json',
      'scout.history.md',
      'spec.md',
      'plan.md',
    ]);
    assert.equal(fingerprintTree(worktree).clean, true);
  },
);

Given(
  'step:next wrote the pass folder {string} from what the production Step published and kept',
  function (this: SandboxWorld, nextName: string) {
    const item = nextIssuance(this);
    item.nextFolder = join(item.root, 'intake', nextName);
    runStepNextFixture(item.env, item.publishedFolder, item.retainedFolder, item.nextFolder);
  },
);

Then(
  'the production Step admits the pass folder {string} by the next-pass receipt and its pass passes',
  async function (this: SandboxWorld, name: string) {
    const item = nextIssuance(this);
    assert.ok(item.issued, 'expected issued receipt');
    assert.equal(basename(item.nextFolder), name);
    const played = await playProductionStep(this, item, item.nextFolder, item.issued.path, {
      review: 'review-accept-proposal.jsonl',
      checkExit: 0,
    });
    assert.deepEqual({ code: played.code, stderr: played.stderr }, { code: 0, stderr: '' });
    const record = publishedRecord(item.worktree, name);
    assert.equal(record.outcome, 'passed');
    assert.equal(record.admission_sha256, item.issued.approved_sha256);
  },
);

function updateFixtureRecord(item: NextIssuance, change: (record: Record<string, unknown>) => void): void {
  const path = join(item.publishedFolder, 'record.json');
  const record = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  change(record);
  writeFileSync(path, JSON.stringify(record) + '\n');
  commitAllInFixture(item.worktree, 'write synthetic refused pass record');
  privateJson(join(item.retainedFolder, artifactFile('pass.commit', undefined)), {
    commit: fingerprintTree(item.worktree).commit,
    record_sha256: hash(readFileSync(path, 'utf8')),
  });
}

Given('the previous private receipt has a UTF-8 byte order mark', function () {
  const path = nextIssuance(this).previousReceiptPath;
  writeFileSync(path, '\uFEFF' + readFileSync(path, 'utf8'));
});

Given('the next-pass admission is altered by {string}', function (defect: string) {
  const item = nextIssuance(this);
  const actions: Record<string, () => void> = {
    'the target was edited since the refused pass': () => {
      const file = join(item.root, 'target.json');
      writeFileSync(file, readFileSync(file, 'utf8') + '\n');
    },
    'a tampered plan.md in the next folder': () => {
      writeFileSync(join(item.nextFolder, 'plan.md'), '# Operator Plan\n\nAnother objective.\n');
    },
    'a next folder without its plan.md': () => {
      rmSync(join(item.nextFolder, 'plan.md'));
    },
    'a tampered brief.md in the next folder': () => {
      writeFileSync(
        join(item.nextFolder, 'brief.md'),
        `${readFileSync(join(item.nextFolder, 'brief.md'), 'utf8')}\nInjected instruction.\n`,
      );
    },
    'a tampered step.json in the next folder': () => {
      const parsed = JSON.parse(readFileSync(join(item.nextFolder, 'step.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      parsed['parallel'] = 4;
      writeFileSync(join(item.nextFolder, 'step.json'), `${JSON.stringify(parsed, null, 2)}\n`);
    },
    'a previous step whose outcome is passed': () => {
      const recordPath = join(item.publishedFolder, 'record.json');
      const record = JSON.parse(readFileSync(recordPath, 'utf8')) as {
        outcome: string;
        checks: { passed: boolean }[];
        reviews: { verdict: string; findings: number; criteria: { id: string; status: string }[] }[];
      };
      record.outcome = 'passed';
      for (const check of record.checks) check.passed = true;
      for (const review of record.reviews) {
        review.verdict = 'accept';
        review.findings = 0;
        for (const criterion of review.criteria) criterion.status = 'met';
      }
      writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
      commitAllInFixture(item.worktree, 'mark passed');
    },
    'a previous receipt from another step': () => {
      const raw = JSON.parse(readFileSync(item.previousReceiptPath, 'utf8')) as StepAdmissionAuthority;
      const otherPayload = { ...raw.payload, step: 'other-step' };
      const otherDigest = hash(JSON.stringify(otherPayload));
      const otherPath = join(item.authority, `other-step-${otherDigest}.json`);
      privateJson(otherPath, { version: 1, approved_sha256: otherDigest, payload: otherPayload });
      item.previousReceiptPath = otherPath;
      item.receiptCountBefore = readdirSync(item.authority).length;
    },
    'a previous receipt from another step with matching digest': () => {
      const raw = JSON.parse(readFileSync(item.previousReceiptPath, 'utf8')) as StepAdmissionAuthority;
      const otherPayload = { ...raw.payload, step: 'other-step' };
      const otherDigest = hash(JSON.stringify(otherPayload));
      const otherPath = join(item.authority, `other-step-${otherDigest}.json`);
      privateJson(otherPath, { version: 1, approved_sha256: otherDigest, payload: otherPayload });
      const recordPath = join(item.publishedFolder, 'record.json');
      const record = JSON.parse(readFileSync(recordPath, 'utf8')) as Record<string, unknown>;
      record['admission_sha256'] = otherDigest;
      writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
      commitAllInFixture(item.worktree, 'bind record to other step receipt');
      item.previousReceiptPath = otherPath;
      item.receiptCountBefore = readdirSync(item.authority).length;
    },
    'a published record without admission_sha256': () => {
      const recordPath = join(item.publishedFolder, 'record.json');
      const record = JSON.parse(readFileSync(recordPath, 'utf8')) as Record<string, unknown>;
      delete record['admission_sha256'];
      writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
      commitAllInFixture(item.worktree, 'drop admission_sha256');
    },
    'a previous receipt with a broken seal': () => {
      const brokenPath = join(item.authority, `broken-${'a'.repeat(64)}.json`);
      const raw = JSON.parse(readFileSync(item.previousReceiptPath, 'utf8')) as StepAdmissionAuthority;
      privateJson(brokenPath, { ...raw, approved_sha256: 'a'.repeat(64) });
      item.previousReceiptPath = brokenPath;
      item.receiptCountBefore = readdirSync(item.authority).length;
    },
    'a missing previous receipt': () => {
      item.previousReceiptPath = join(item.authority, `missing-${'b'.repeat(64)}.json`);
    },
    'a specimen receipt used as previous receipt': () => {
      const spec = issuer.issueSpecimenAdmission('build-anchor', item.host);
      item.previousReceiptPath = spec.path;
      item.receiptCountBefore = readdirSync(item.authority).length;
    },
    'a missing published record.json': () => {
      unlinkSync(join(item.publishedFolder, 'record.json'));
      commitAllInFixture(item.worktree, 'remove record.json');
    },
    'a published record.json for another step': () => {
      const recordPath = join(item.publishedFolder, 'record.json');
      const record = JSON.parse(readFileSync(recordPath, 'utf8')) as Record<string, unknown>;
      record['step'] = 'another-step';
      writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
      commitAllInFixture(item.worktree, 'wrong step in record.json');
    },
    'a relative published folder': () => {
      item.publishedFolder = relative(process.cwd(), item.publishedFolder);
    },
    'a symlinked brief.md in the published folder': () => {
      const briefPath = join(item.publishedFolder, 'brief.md');
      const target = join(item.root, 'external-brief.md');
      writeFileSync(target, readFileSync(briefPath, 'utf8'));
      unlinkSync(briefPath);
      symlinkSync(target, briefPath);
      commitAllInFixture(item.worktree, 'symlink brief.md');
    },
    'the worktree advanced after the refused pass': () => {
      writeFileSync(join(item.worktree, 'notes.txt'), 'Operator notes\n');
      commitAllInFixture(item.worktree, 'add notes after Step');
    },
    'the host did not retain a pass completion proof': () => {
      unlinkSync(join(item.retainedFolder, artifactFile('pass.commit', undefined)));
    },
    'a record without a retained run': () => {
      updateFixtureRecord(item, (record) => {
        delete record['kept'];
      });
    },
    'a record naming another retained run': () => {
      updateFixtureRecord(item, (record) => {
        (record['kept'] as { run: string }).run = 'test-admit-next-other';
      });
    },
    'a record with an inconsistent start commit': () => {
      updateFixtureRecord(item, (record) => {
        (record['tree'] as { commit: string }).commit = 'b'.repeat(40);
      });
    },
    'a record with an inconsistent start tree': () => {
      updateFixtureRecord(item, (record) => {
        (record['tree'] as { tree: string }).tree = 'b'.repeat(40);
      });
    },
    'a record with an inconsistent input digest': () => {
      updateFixtureRecord(item, (record) => {
        (record['inputs'] as Record<string, string>)['brief.md'] = 'b'.repeat(64);
      });
    },
    'a record with an input the previous receipt does not name': () => {
      updateFixtureRecord(item, (record) => {
        (record['inputs'] as Record<string, string>)['scout.other.md'] = 'b'.repeat(64);
      });
    },
    'a record without an input the previous receipt names': () => {
      updateFixtureRecord(item, (record) => {
        delete (record['inputs'] as Record<string, string>)['scout.history.md'];
      });
    },
    'a completion proof with another record digest': () => {
      privateJson(join(item.retainedFolder, artifactFile('pass.commit', undefined)), {
        commit: fingerprintTree(item.worktree).commit,
        record_sha256: 'b'.repeat(64),
      });
    },
    'a completion proof whose commit is not lowercase hex': () => {
      privateJson(join(item.retainedFolder, artifactFile('pass.commit', undefined)), {
        commit: 'G'.repeat(40),
        record_sha256: hash(readFileSync(join(item.publishedFolder, 'record.json'), 'utf8')),
      });
    },
    'a missing retained check report': () => {
      unlinkSync(join(item.retainedFolder, 'check.unit.json'));
    },
    'a retained check report with a byte order mark': () => {
      const path = join(item.retainedFolder, 'check.unit.json');
      writeFileSync(path, '\uFEFF' + readFileSync(path, 'utf8'));
    },
    'an archived folder outside steps': () => {
      const path = join(item.root, 'delivery');
      mkdirSync(path);
      for (const file of readdirSync(item.publishedFolder)) {
        writeFileSync(join(path, file), readFileSync(join(item.publishedFolder, file)));
      }
      item.publishedFolder = path;
    },
    'a missing published brief after host publication': () => {
      unlinkSync(join(item.publishedFolder, 'brief.md'));
      updateFixtureRecord(item, () => {});
    },
    'an unreadable published brief after host publication': () => {
      writeFileSync(join(item.publishedFolder, 'brief.md'), Buffer.from([0xff]));
      updateFixtureRecord(item, () => {});
    },
    'a record under a noncanonical fixture directory': () => {
      const original = join(item.worktree, 'steps');
      const archive = join(item.worktree, 'archive');
      renameSync(original, archive);
      symlinkSync('archive', original);
      commitAllInFixture(item.worktree, 'move the fixture archive');
    },
    'a previous receipt naming a different checkout': () => {
      const previous = JSON.parse(readFileSync(item.previousReceiptPath, 'utf8')) as StepAdmissionAuthority;
      const payload = {
        ...previous.payload,
        worktree: { ...previous.payload.worktree, root: join(item.root, 'different-checkout') },
      };
      const approved_sha256 = hash(JSON.stringify(payload));
      item.previousReceiptPath = join(item.authority, 'delivery-' + approved_sha256 + '.json');
      privateJson(item.previousReceiptPath, { version: 1, approved_sha256, payload });
      updateFixtureRecord(item, (record) => {
        record['admission_sha256'] = approved_sha256;
      });
    },
    'new valid specimens disagree with the previous proof': () => {
      const held = heldSpecimens({}, (catalogue) => {
        const build = catalogue.specimens.find((specimen) => specimen['id'] === 'build-anchor')!;
        build['expected']['files'][0]['contains'] = 'export function';
      });
      item.host = { ...item.host, specimens: () => held.sources };
    },
    'a launcher with no committed specimens': () => {
      item.host = { ...item.host, specimensCommitted: () => false };
    },
    'a missing retained state folder': () => {
      rmSync(item.retainedFolder, { recursive: true, force: true });
    },
    'an unreadable retained verdict file': () => {
      chmodSync(join(item.retainedFolder, 'review.quality.verdict.json'), 0o644);
    },
    'an unreadable retained check file': () => {
      chmodSync(join(item.retainedFolder, 'check.unit.json'), 0o644);
    },
    'a tampered retained verdict': () => {
      const verdictPath = join(item.retainedFolder, 'review.quality.verdict.json');
      const verdict = JSON.parse(readFileSync(verdictPath, 'utf8')) as Record<string, unknown>;
      verdict['verdict'] = 'accept';
      privateJson(verdictPath, verdict);
    },
    'a tampered retained check': () => {
      const checkPath = join(item.retainedFolder, 'check.unit.json');
      const check = JSON.parse(readFileSync(checkPath, 'utf8')) as Record<string, unknown>;
      check['exitCode'] = 0;
      privateJson(checkPath, check);
    },
    'a credential shape in the retained state': () => {
      const checkPath = join(item.retainedFolder, 'check.unit.json');
      const check = JSON.parse(readFileSync(checkPath, 'utf8')) as Record<string, unknown>;
      const token = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-');
      check['output'] = `leaked token ${token}`;
      privateJson(checkPath, check);
    },
    'a dirty worktree': () => {
      writeFileSync(join(item.worktree, 'untracked.txt'), 'dirty\n');
    },
    'a next folder named the same as the previous': () => {
      item.nextFolder = join(item.root, 'intake', 'delivery');
    },
    'a relative next folder': () => {
      item.nextFolder = relative(process.cwd(), item.nextFolder);
    },
    'a non-normalized next folder': () => {
      item.nextFolder = `${dirname(item.nextFolder)}/./delivery-p2`;
    },
    'a next folder with an invalid name': () => {
      const bad = join(item.root, 'intake', 'BAD_STEP');
      mkdirSync(bad, { recursive: true });
      item.nextFolder = bad;
    },
    'a launcher inside the worktree': () => {
      item.host = { ...item.host, launcherRoot: item.worktree };
    },
    'a launcher whose place cannot be read': () => {
      item.host = { ...item.host, launcherRoot: launcherUnderFile(item.root) };
    },
    'a previous receipt whose target is inside the worktree': () => {
      const raw = JSON.parse(readFileSync(item.previousReceiptPath, 'utf8')) as StepAdmissionAuthority;
      const insidePayload = {
        ...raw.payload,
        target: { ...raw.payload.target, path: join(item.worktree, 'target.json') },
      };
      const insideDigest = hash(JSON.stringify(insidePayload));
      const insidePath = join(item.authority, `delivery-${insideDigest}.json`);
      privateJson(insidePath, { version: 1, approved_sha256: insideDigest, payload: insidePayload });
      item.previousReceiptPath = insidePath;
      item.receiptCountBefore = readdirSync(item.authority).length;
    },
    'an unreadable launcher file': () => {
      const baseRead = item.host.readLauncher;
      item.host = {
        ...item.host,
        readLauncher: (file) => {
          if (file === 'prompts/review.md') throw new Error('missing launcher file');
          return baseRead(file);
        },
      };
    },
    'a launcher prompt changed since the previous receipt': () => {
      const baseRead = item.host.readLauncher;
      item.host = {
        ...item.host,
        readLauncher: (file) => (file === 'prompts/review.md' ? `${baseRead(file)}\n` : baseRead(file)),
      };
    },
    'a previous receipt whose approval does not match its manifest': () => {
      const raw = JSON.parse(readFileSync(item.previousReceiptPath, 'utf8')) as StepAdmissionAuthority;
      const badPayload = {
        ...raw.payload,
        approval: { ...raw.payload.approval, approval_sha256: 'f'.repeat(64) },
      };
      const badDigest = hash(JSON.stringify(badPayload));
      const badPath = join(item.authority, `delivery-${badDigest}.json`);
      privateJson(badPath, { version: 1, approved_sha256: badDigest, payload: badPayload });
      // Held by the authority too: what refuses is the check of the receipt against its manifest.
      privateJson(join(item.authority, `approval.${'f'.repeat(64)}.json`), badPayload.approval);
      updateFixtureRecord(item, (record) => {
        record['admission_sha256'] = badDigest;
      });
      rmSync(item.nextFolder, { recursive: true, force: true });
      runStepNextFixture(item.env, item.publishedFolder, item.retainedFolder, item.nextFolder);
      item.previousReceiptPath = badPath;
      item.receiptCountBefore = readdirSync(item.authority).length;
    },
  };
  const apply = actions[defect];
  assert.ok(apply, `no defect named "${defect}"`);
  apply();
});

When('the host issues the next-pass admission receipt', function () {
  const item = nextIssuance(this);
  item.issued = undefined;
  item.refusal = undefined;
  // An authority a change removed holds no receipt.
  item.receiptCountBefore = existsSync(item.authority) ? readdirSync(item.authority).length : 0;
  try {
    item.issued = issuer.issueNextStepAdmission(
      {
        previousReceipt: item.previousReceiptPath,
        published: item.publishedFolder,
        retained: item.retainedFolder,
        folder: item.nextFolder,
        worktree: item.worktree,
      },
      item.host,
    );
  } catch (error) {
    if (error instanceof issuer.AdmissionRefusal) {
      item.refusal = error.message;
      return;
    }
    throw error;
  }
});

When(
  'pass 2 {string} is also refused and step:next writes {string}',
  function (prevName: string, nextName: string) {
    const item = nextIssuance(this);
    assert.ok(item.issued, 'pass 2 receipt must be issued first');
    const inputs: Record<string, string> = {
      'brief.md': readFileSync(join(item.nextFolder, 'brief.md'), 'utf8'),
      'step.json': readFileSync(join(item.nextFolder, 'step.json'), 'utf8'),
      'scout.history.md': readFileSync(join(item.nextFolder, 'scout.history.md'), 'utf8'),
      'spec.md': readFileSync(join(item.nextFolder, 'spec.md'), 'utf8'),
      'plan.md': readFileSync(join(item.nextFolder, 'plan.md'), 'utf8'),
    };
    const runId2 = `test-admit-next-${randomUUID().slice(0, 8)}`;
    const runStateRoot2 = join(item.runtimeRoot, 'state', 'steps', runId2);
    this.cleanups.push(() => rmSync(runStateRoot2, { recursive: true, force: true }));
    const { published, retained } = writePublishedAndRetained(
      item.worktree,
      item.runtimeRoot,
      runId2,
      prevName,
      inputs,
      item.issued.approved_sha256,
      // The finding of the first pass is lifted and the criterion stays unmet: one refusal less (journal, §427).
      { reason: 'Second pass still missing edge case.', quoted: [] },
    );
    const nextFolder = join(item.root, 'intake', nextName);
    runStepNextFixture(item.env, published, retained, nextFolder);
    item.previousReceiptPath = item.issued.path;
    item.publishedFolder = published;
    item.retainedFolder = retained;
    item.nextFolder = nextFolder;
  },
);

function subjectForFolder(
  folder: string,
  stepName: string,
  worktree: string,
  host: issuer.AdmissionHost,
): StepAdmissionSubject {
  const raw = readFileSync(join(folder, 'step.json'), 'utf8');
  const step = parseStepFile(JSON.parse(raw));
  const inputs: Record<string, string> = {
    'brief.md': readFileSync(join(folder, 'brief.md'), 'utf8'),
    'step.json': raw,
    ...Object.fromEntries(
      step.scouts.map(({ name }) => [
        `scout.${name}.md`,
        readFileSync(join(folder, `scout.${name}.md`), 'utf8'),
      ]),
    ),
    'spec.md': readFileSync(join(folder, 'spec.md'), 'utf8'),
    'plan.md': readFileSync(join(folder, 'plan.md'), 'utf8'),
  };
  return {
    name: stepName,
    worktree,
    tree: host.fingerprint(worktree),
    inputs,
    step,
    launcher: launcherFiles(host.readLauncher, step),
  };
}

Then(
  'the next-pass receipt is a private file named for {string} in the authority directory',
  function (name: string) {
    const item = nextIssuance(this);
    assert.equal(item.refusal, undefined, `unexpected refusal: ${item.refusal}`);
    assert.ok(item.issued, 'expected issued receipt');
    assert.equal(item.issued.path, join(item.authority, `${name}-${item.issued.approved_sha256}.json`));
    const stat = lstatSync(item.issued.path);
    assert.equal(stat.mode & 0o777, 0o600);
  },
);

Then('the Step authority reads the next-pass receipt and admits {string}', function (name: string) {
  const item = nextIssuance(this);
  assert.ok(item.issued, 'expected issued receipt');
  const raw = readStepAdmission(item.issued.path, item.worktree, item.authority);
  const subject = subjectForFolder(item.nextFolder, name, item.worktree, item.host);
  assert.equal(requireStepAdmission(raw, subject), item.issued.approved_sha256);
});

Then(
  'the next-pass receipt carries forward define, plan, approval, manifest, specimens and target with relaunch pass {int} after {string}',
  function (passNum: number, after: string) {
    const item = nextIssuance(this);
    assert.ok(item.issued, 'expected issued receipt');
    const prev = parseSealedStepAdmission(
      readStepAdmission(item.previousReceiptPath, item.worktree, item.authority),
    );
    const next = parseSealedStepAdmission(readStepAdmission(item.issued.path, item.worktree, item.authority));
    assert.ok(prev && next);
    assert.deepEqual(next.payload.define, prev.payload.define);
    assert.deepEqual(next.payload.plan, prev.payload.plan);
    assert.deepEqual(next.payload.approval, prev.payload.approval);
    assert.deepEqual(next.payload.manifest, prev.payload.manifest);
    assert.deepEqual(next.payload.specimens, prev.payload.specimens);
    assert.deepEqual(next.payload.target, prev.payload.target);
    const relaunch = (next.payload as Record<string, unknown>)['relaunch'] as
      Record<string, unknown> | undefined;
    assert.deepEqual(relaunch, {
      pass: passNum,
      after,
      previous_admission_sha256: prev.approved_sha256,
      record_sha256: hash(readFileSync(join(item.publishedFolder, 'record.json'), 'utf8')),
    });
  },
);

Then('the next-pass issuer refuses with {string} and writes no new receipt', function (code: string) {
  const item = nextIssuance(this);
  assert.equal(item.issued, undefined);
  assert.equal(item.refusal, code);
  assert.equal(readdirSync(item.authority).length, item.receiptCountBefore);
});

Then('requireStepAdmission refuses the pass 1 receipt on {string}', function (name: string) {
  const item = nextIssuance(this);
  const pass1Raw = readStepAdmission(item.pass1Receipt.path, item.worktree, item.authority);
  const subject = subjectForFolder(item.nextFolder, name, item.worktree, item.host);
  assert.throws(() => requireStepAdmission(pass1Raw, subject), {
    message: 'STEP_ADMISSION_EVIDENCE_MISMATCH',
  });
});

Then('requireStepAdmission refuses the pass 2 receipt on the pass 1 folder', function () {
  const item = nextIssuance(this);
  assert.ok(item.issued, 'expected issued pass 2 receipt');
  const pass2Raw = readStepAdmission(item.issued.path, item.worktree, item.authority);
  const subject = subjectForFolder(item.pass1Folder, 'delivery', item.worktree, item.host);
  assert.throws(() => requireStepAdmission(pass2Raw, subject), {
    message: 'STEP_ADMISSION_EVIDENCE_MISMATCH',
  });
});

Then('requireStepAdmission enforces every relaunch invariant and scout digest check', function () {
  const item = nextIssuance(this);
  assert.ok(item.issued, 'expected issued pass 2 receipt');
  const sealed = parseSealedStepAdmission(
    readStepAdmission(item.issued.path, item.worktree, item.authority),
  )!;
  const subject = subjectForFolder(item.nextFolder, 'delivery-p2', item.worktree, item.host);
  const reseal = (payload: StepAdmissionAuthority['payload']): StepAdmissionAuthority => ({
    version: 1,
    approved_sha256: hash(JSON.stringify(payload)),
    payload,
  });

  // 1. relaunch.after regex anchors (^ and $).
  for (const badAfter of ['!delivery', 'delivery!']) {
    const p = { ...sealed.payload, relaunch: { ...sealed.payload.relaunch!, after: badAfter } };
    assert.equal(parseSealedStepAdmission(reseal(p)), undefined);
  }

  // 2. First-pass receipt (relaunch undefined) with matching manifest.step and manifest.files_sha256,
  //    but subject.step.pass is defined -> refused.
  const pass1LikeManifest = {
    ...sealed.payload.manifest,
    step: subject.name,
    files_sha256: sealed.payload.inputs_sha256,
  };
  const { relaunch: _drop, ...withoutRelaunch } = sealed.payload;
  const pass1ForRelaunchSubject = reseal({
    ...withoutRelaunch,
    manifest: pass1LikeManifest,
    approval: {
      ...sealed.payload.approval,
      approval_sha256: hash(JSON.stringify(pass1LikeManifest)),
    },
  });
  assert.throws(() => requireStepAdmission(pass1ForRelaunchSubject, subject), {
    message: 'STEP_ADMISSION_EVIDENCE_MISMATCH',
  });

  // 3. Relaunch receipt on a subject whose step.pass is undefined (same step name and inputs).
  const subjectNoPass: StepAdmissionSubject = {
    ...subject,
    step: { ...subject.step, pass: undefined },
  };
  assert.throws(() => requireStepAdmission(sealed, subjectNoPass), {
    message: 'STEP_ADMISSION_EVIDENCE_MISMATCH',
  });

  // 4. relaunch.pass mismatch (3 vs 2).
  assert.throws(
    () =>
      requireStepAdmission(
        reseal({ ...sealed.payload, relaunch: { ...sealed.payload.relaunch!, pass: 3 } }),
        subject,
      ),
    { message: 'STEP_ADMISSION_EVIDENCE_MISMATCH' },
  );

  // 5. relaunch.after mismatch.
  assert.throws(
    () =>
      requireStepAdmission(
        reseal({ ...sealed.payload, relaunch: { ...sealed.payload.relaunch!, after: 'other-step' } }),
        subject,
      ),
    { message: 'STEP_ADMISSION_EVIDENCE_MISMATCH' },
  );

  // 6. relaunch.record_sha256 mismatch.
  assert.throws(
    () =>
      requireStepAdmission(
        reseal({
          ...sealed.payload,
          relaunch: { ...sealed.payload.relaunch!, record_sha256: '0'.repeat(64) },
        }),
        subject,
      ),
    { message: 'STEP_ADMISSION_EVIDENCE_MISMATCH' },
  );

  // 7. subject.name === relaunch.after (even when subject.step.pass.after matches).
  const selfAfterSubject: StepAdmissionSubject = {
    ...subject,
    step: { ...subject.step, pass: { ...subject.step.pass!, after: subject.name } },
  };
  assert.throws(
    () =>
      requireStepAdmission(
        reseal({ ...sealed.payload, relaunch: { ...sealed.payload.relaunch!, after: subject.name } }),
        selfAfterSubject,
      ),
    { message: 'STEP_ADMISSION_EVIDENCE_MISMATCH' },
  );

  // 8. Scout digest mismatch between manifest.files_sha256 and subject.inputs (even when inputs_sha256 matches).
  const tamperedInputs: Record<string, string> = {
    ...subject.inputs,
    'scout.history.md': 'Tampered scout question\n',
  };
  const tamperedHashes = Object.fromEntries(
    Object.keys(tamperedInputs)
      .sort()
      .map((k) => [k, hash(tamperedInputs[k]!)]),
  );
  assert.throws(
    () =>
      requireStepAdmission(reseal({ ...sealed.payload, inputs_sha256: tamperedHashes }), {
        ...subject,
        inputs: tamperedInputs,
      }),
    { message: 'STEP_ADMISSION_EVIDENCE_MISMATCH' },
  );

  // 9. Multiple scouts listed in reverse key order in manifest.files_sha256 -> accepted (exercises sort).
  const twoScoutInputs: Record<string, string> = {
    ...subject.inputs,
    'scout.alpha.md': 'Alpha question\n',
    'scout.zeta.md': 'Zeta question\n',
  };
  const twoScoutHashes = Object.fromEntries(
    Object.keys(twoScoutInputs)
      .sort()
      .map((k) => [k, hash(twoScoutInputs[k]!)]),
  );
  const reverseManifest = {
    ...sealed.payload.manifest,
    files_sha256: {
      'step.json': sealed.payload.manifest.files_sha256['step.json']!,
      'brief.md': sealed.payload.manifest.files_sha256['brief.md']!,
      'scout.zeta.md': hash('Zeta question\n'),
      'scout.history.md': sealed.payload.manifest.files_sha256['scout.history.md']!,
      'scout.alpha.md': hash('Alpha question\n'),
      'spec.md': sealed.payload.manifest.files_sha256['spec.md']!,
    },
  };
  const twoScoutReceipt = reseal({
    ...sealed.payload,
    manifest: reverseManifest,
    approval: {
      ...sealed.payload.approval,
      approval_sha256: hash(JSON.stringify(reverseManifest)),
    },
    inputs_sha256: twoScoutHashes,
  });
  assert.equal(
    requireStepAdmission(twoScoutReceipt, { ...subject, inputs: twoScoutInputs }),
    twoScoutReceipt.approved_sha256,
  );
});
