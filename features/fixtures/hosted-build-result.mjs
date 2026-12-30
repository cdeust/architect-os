import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { mock } from 'node:test';
import { codexModels } from '@architect-os/contracts';
import { parseStepFile } from '@architect-os/sandbox';
import { machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import * as admissions from '@architect-os/sandbox/step-admission';
import { buildRecord, sha256 } from '@architect-os/sandbox/step-record';
import { admittedFixture } from '../../packages/sandbox/features/steps/admission-fixture.ts';
import { example, withCheck } from '../../packages/sandbox/features/steps/step-file-example.ts';

// Only the location of the private authority changes. No real admission is read or issued.
const root = process.argv[2];
mock.module('@architect-os/sandbox/step-admission', {
  exports: {
    ...admissions,
    readStepAdmission: (path, worktree) => {
      assert.equal(path, join(root, basename(worktree) + '.json'));
      return JSON.parse(readFileSync(path, 'utf8'));
    },
  },
});
const { verifyHostedCommit } = await import('../../scripts/hosted-build-result.mjs');
const { directClient } = await import('../../scripts/openai-agent.mjs');
function directSession(config, role) {
  const { model, effort, name } = config;
  const usage = { inputTokens: 25, outputTokens: 11 };
  return {
    role,
    ...(name && { name }),
    model,
    effort,
    provider: 'openai',
    backend: 'responses',
    billing: 'api-grant',
    client: directClient(),
    sessionId: 'resp_' + role,
    usage,
    responses: [{ model, request: 1, terminal: 'completed', ...usage }],
    completed: true,
    stopped: false,
    exitCode: 0,
    durationSeconds: 1,
    costUsd: null,
    costByModel: {},
  };
}
async function trial(change) {
  // A later pass has its own name; the branch keeps the one of the first.
  const later = change === 'a later pass' || change === 'branch of its own pass';
  const base = 'change';
  const step = later ? 'change-p2' : base;
  const worktree = mkdtempSync(join(root, 'repo-'));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: worktree, encoding: 'utf8', env: machineIndependentGitEnvironment() },
    ).trim();
  git('init', '-q', '-b', 'step/' + (change === 'branch of its own pass' ? step : base));
  git('commit', '--allow-empty', '-qm', 'Reviewed Plan');
  const parent = git('rev-parse', 'HEAD');
  const tree = { commit: parent, tree: git('rev-parse', 'HEAD^{tree}'), clean: true };
  const policy = example();
  const direct = change.startsWith('OpenAI ');
  if (direct) {
    const [ASTRA, SOL] = codexModels;
    Object.assign(policy.build, { provider: 'openai', model: ASTRA });
    Object.assign(policy.reviews[0], { provider: 'openai', model: SOL });
  }
  withCheck(policy);
  policy.acceptance = ['AC-1'];
  const inputs = {
    'step.json': JSON.stringify(policy),
    'brief.md': 'Build this.',
    'plan.md': 'Approved Plan',
  };
  const launcher = { 'prompts/build.md': 'Build', 'prompts/review.md': 'Review' };
  const receipt = admittedFixture({
    name: step,
    worktree: change === 'other worktree' ? root : worktree,
    tree,
    inputs,
    launcher,
    step: parseStepFile(policy),
  });
  const path = join(root, basename(worktree) + '.json');
  if (direct && change !== 'OpenAI SBX admission') {
    const client = directClient();
    for (const proof of receipt.payload.specimens) {
      proof.native_backend = 'responses';
      delete proof.host_policy_sha256;
      proof.native_client_sha256 = change === 'OpenAI stale admission' ? 'c'.repeat(64) : client.sha256;
    }
    receipt.approved_sha256 = sha256(JSON.stringify(admissions.parseStepAdmissionPayload(receipt.payload)));
  }
  if (change === 'changed receipt') receipt.payload.target.destination = 'elsewhere';
  writeFileSync(path, JSON.stringify(receipt));
  const approved_sha256 = receipt.approved_sha256;
  const report = 'Reviewed and accepted.\n';
  const record = buildRecord({
    step,
    startedAt: new Date(0),
    tree,
    inputs,
    launcher,
    sessions: [],
    checks: [{ name: policy.checks[0].name, passed: true, stopped: false, durationSeconds: 1 }],
    admission_sha256: approved_sha256,
    report,
    outcome: 'passed',
    reviews: [
      {
        name: policy.reviews[0].name,
        verdict: 'accept',
        findings: 0,
        criteria: [{ id: 'AC-1', status: 'met' }],
      },
    ],
  });
  if (change === 'other step') record.step = 'another';
  if (direct) {
    const build = directSession(policy.build, 'build');
    const review = directSession(policy.reviews[0], 'review');
    record.sessions = [build, review];
    if (change === 'OpenAI missing reviewer') record.sessions.pop();
    if (change === 'OpenAI wrong order') record.sessions.reverse();
    if (change === 'OpenAI reused response') review.sessionId = build.sessionId;
    if (change === 'OpenAI wrong client') review.client.sha256 = 'f'.repeat(64);
    if (change === 'OpenAI wrong model') review.model = review.responses[0].model = build.model;
    if (change === 'OpenAI wrong effort') build.effort = 'low';
    if (change === 'OpenAI wrong review name') review.name = 'other';
    if (change === 'OpenAI interrupted build') build.stopped = true;
    if (change === 'OpenAI failed reviewer') review.exitCode = 1;
    if (change.startsWith('OpenAI bad edit')) {
      build.exitCode = 1;
      record.sessions = [build];
      record.reviews = [];
      if (change !== 'OpenAI bad edit checked') record.checks = [];
    }
    if (change.startsWith('OpenAI bad verdict')) {
      review.exitCode = 1;
      if (change === 'OpenAI bad verdict no test') record.checks = [];
      if (change !== 'OpenAI bad verdict accepts')
        record.reviews = [{ name: review.name, verdict: 'invalid', findings: 0 }];
    }
    if (change === 'OpenAI SBX reviewer') {
      delete review.billing;
      delete review.backend;
    }
    if (change === 'OpenAI missing grant') delete build.billing;
    if (change === 'OpenAI empty receipt') review.responses = [];
    if (change === 'OpenAI no billable input') review.usage.inputTokens = review.responses[0].inputTokens = 0;
  }
  if (change === 'other initial tree') record.tree.tree = '2'.repeat(40);
  if (change === 'other recorded receipt') record.admission_sha256 = sha256('another receipt');
  if (change === 'other recorded inputs') record.inputs['brief.md'] = sha256('another brief');
  const refusal =
    ['a refused pass', 'a pass its check refused'].includes(change) || change.startsWith('OpenAI bad ');
  if (change === 'refused record' || refusal) record.outcome = 'refused';
  // What refused it is all it owes: the reviews after a red check never play.
  if (change === 'a pass its check refused') {
    record.checks[0].passed = false;
    record.reviews = [];
  }
  if (change === 'missing criterion') delete record.reviews[0].criteria;
  if (change === 'other criterion') record.reviews[0].criteria[0].id = 'AC-2';
  if (change === 'missing check') record.checks = [];
  if (change === 'missing review') record.reviews = [];
  if (change === 'other reviewer') record.reviews[0].name = 'another';
  if (change === 'changes requested') record.reviews[0].verdict = 'request_changes';
  if (change === 'changed policy') inputs['step.json'] = JSON.stringify({ ...policy, reviews: [] });
  if (change === 'changed brief') inputs['brief.md'] = 'Build something else.';
  const folder = join(worktree, 'steps', step);
  mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries(inputs)) writeFileSync(join(folder, file), text);
  if (change !== 'missing record') writeFileSync(join(folder, 'record.json'), JSON.stringify(record));
  if (change !== 'missing report')
    writeFileSync(join(folder, 'report.md'), change === 'changed report' ? 'other' : report);
  if (change === 'extra commit') git('commit', '--allow-empty', '-qm', 'Intervening commit');
  const source = 'packages/example.ts';
  if (
    direct &&
    !['OpenAI no edit', 'OpenAI bad edit', 'OpenAI bad edit checked', 'OpenAI bad verdict no edit'].includes(
      change,
    )
  ) {
    mkdirSync(join(worktree, 'packages'));
    writeFileSync(join(worktree, source), 'export {};\n');
    git('add', source);
    if (change === 'OpenAI executable') git('update-index', '--chmod=+x', source);
    if (change === 'OpenAI unrelated Step') {
      mkdirSync(join(worktree, 'steps/unrelated'));
      writeFileSync(join(worktree, 'steps/unrelated/record.json'), '{}');
    }
  }
  git('add', 'steps');
  git('commit', '-qm', 'Step');
  if (change === 'second parent') {
    const other = git('commit-tree', tree.tree, '-m', 'Second parent');
    const merge = git('commit-tree', 'HEAD^{tree}', '-p', parent, '-p', other, '-m', 'Merge');
    git('update-ref', 'HEAD', merge);
  }
  const commit = git('rev-parse', 'HEAD');
  if (change === 'wrong branch') git('branch', '-m', 'step/another');
  if (change === 'detached head') git('switch', '--detach', '-q');
  if (change === 'untracked file' || change === 'staged change')
    writeFileSync(join(worktree, 'extra'), 'dirty');
  if (change === 'staged change') git('add', 'extra');
  const start = change === 'other execution' ? commit : parent;
  const admitted = { step, base, pass: later ? 2 : 1, parent: start, worktree, path, approved_sha256 };
  if ((direct && change !== 'OpenAI on Claude') || change === 'Claude on OpenAI')
    admitted.provider = 'openai';
  if (direct && change !== 'OpenAI no scope')
    admitted.approvedPaths = [change === 'OpenAI outside scope' ? 'packages/approved.ts' : source];
  if (change === 'a base that is no name') admitted.base = '../change';
  if (change === 'a step that is no name') admitted.step = '../change';
  if (change === 'other admission') admitted.approved_sha256 = sha256('different');
  const outcome = refusal || change === 'an accepted pass' ? 'refused' : 'passed';
  try {
    const candidate = verifyHostedCommit(admitted, outcome);
    assert.deepEqual(candidate, {
      step,
      parent,
      commit,
      kept: undefined,
      record: JSON.parse(JSON.stringify(record)),
    });
    if (change === 'reviewed child') await receive(admitted, candidate, git);
    return 'selected';
  } catch (error) {
    if (error.message !== 'BUILD_RESULT_INVALID') throw error;
    return error.message;
  }
}
// On a fresh checkout the receiver starts at the accepted Plan. Only the producer's public
// commit travels. The receiving launcher must perform its own admission before importing it.
async function receive(admission, candidate, git) {
  const { packBuild } = await import('../../scripts/build-bundle.mjs');
  const { sha256 } = await packBuild(admission.worktree, join(root, 'candidate'), candidate);
  git('branch', '-m', 'saved');
  git('switch', '-q', '-c', 'step/' + admission.step, candidate.parent);
  let issued = 0;
  mock.module('../../scripts/hosted-build.mjs', {
    exports: {
      admitHostedBuild: async (...given) => {
        // The delivery names the commit it delivers; its own pull request is recognised by it.
        assert.deepEqual(given, [candidate.commit]);
        assert.equal(git('rev-parse', 'HEAD'), candidate.parent);
        issued++;
        return admission;
      },
    },
  });
  const { restoreHostedBuild } = await import('../../scripts/restore-hosted-build.mjs');
  const outputs = {
    RUNNER_TEMP: root,
    STEP: candidate.step,
    BUILD_RESULT: 'success',
    BUILD_SHA: candidate.commit,
    BUNDLE_SHA256: sha256,
    EXECUTION_SHA: candidate.parent,
  };
  for (const invalid of [
    { BUILD_RESULT: 'failure' },
    { STEP: '' },
    { BUILD_SHA: 'main' },
    { BUNDLE_SHA256: 'bad' },
    { EXECUTION_SHA: '' },
  ]) {
    Object.assign(process.env, outputs, invalid);
    await assert.rejects(restoreHostedBuild(), { message: 'BUILD_ARTIFACT_INVALID' });
  }
  assert.equal(issued, 0);
  Object.assign(process.env, outputs, { STEP: 'another' });
  await assert.rejects(restoreHostedBuild(), { message: 'BUILD_ARTIFACT_INVALID' });
  assert.equal(issued, 1);
  assert.equal(git('rev-parse', 'HEAD'), candidate.parent);
  Object.assign(process.env, outputs);
  const build = { step: admission.base, start: candidate.parent };
  assert.deepEqual(await restoreHostedBuild(), { build, admission, result: candidate });
  assert.equal(issued, 2);
  assert.equal(git('rev-parse', 'HEAD'), candidate.commit);
}
const cases = JSON.parse(readFileSync(0, 'utf8'));
const results = [];
for (const name of cases) results.push({ case: name, result: await trial(name) });
process.stdout.write(JSON.stringify(results));
