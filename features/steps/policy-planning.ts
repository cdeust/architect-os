import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Then } from '@cucumber/cucumber';
import type { ArchitectWorld } from '../support/world.js';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { boundTargetSkills } from '../../packages/sandbox/src/git-destination-tree.js';
import { readPlanningPolicy } from '../../packages/sandbox/src/planning-target.js';
import { runFeatureRequest } from '../../tools/plan/src/feature-request.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const original = '\ufeffUse ISO 8601 for every date.\r\n';
function data(kind: string) {
  if (kind === 'none') return [];
  if (kind === 'mixed blank')
    return [
      { name: 'first', text: original },
      { name: 'second', text: '  ' },
    ];
  const count = kind === 'eight full skills' ? 8 : kind.endsWith('limit') ? 4 : 1;
  const skills = Array.from({ length: count }, (_, i) => ({
    name: 'dates-' + i,
    text: count === 1 ? (kind === 'blank' ? ' \r\n' : original) : 'x'.repeat(16384),
  }));
  if (count === 4) {
    // Size of the minimum double-encoded prompt, before Spec adds its own instructions.
    const policy_skills = { target_sha256: 'a'.repeat(64), commit: 'b'.repeat(40), skills };
    const size = JSON.stringify({ prompt: JSON.stringify({ policy_skills }) }).length;
    skills[3]!.text = 'x'.repeat(16384 + (kind === 'over limit' ? 50001 : 50000) - size);
  }
  return skills;
}
type Skill = { name: string; text: string };
type Intake = {
  root: string;
  target: string;
  worktree: string;
  contents: string;
  base: Record<string, any>;
  skills: Skill[];
  commit: string;
};

function targetRepository(kind: string): Intake {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-target-')));
  const target = join(root, 'target.json');
  const worktree = join(root, 'checkout');
  mkdirSync(worktree);
  const skills = data(kind);
  const base = JSON.parse(
    readFileSync(new URL('../../tools/deliver/examples/third-party-target.json', import.meta.url), 'utf8'),
  );
  const contents = JSON.stringify({ ...base, skills: skills.length ? skills.map((s) => s.name) : 'none' });
  writeFileSync(target, contents);
  gitInFixture(worktree, ['init', '-q', '-b', 'main']);
  writeFileSync(join(worktree, 'doc'), 'Read me.');
  for (const { name, text } of skills) {
    const dir = join(worktree, '.claude', 'skills', name);
    mkdirSync(dir, { recursive: true });
    if (kind !== 'missing') writeFileSync(join(dir, 'SKILL.md'), text);
  }
  commitAllInFixture(worktree, 'target practices');
  const commit = gitInFixture(worktree, ['rev-parse', 'HEAD']).trim();
  gitInFixture(worktree, ['update-ref', 'refs/remotes/origin/main', commit]);
  for (const { name } of skills)
    writeFileSync(join(worktree, '.claude', 'skills', name, 'SKILL.md'), 'LOCAL');
  return { root, target, worktree, contents, base, skills, commit };
}

function runIntake(kind: string, intake: Intake) {
  const { root, target, worktree } = intake;
  const account = { account: 'fixture', quota: 20 };
  const input = {
    bundle_sha256: hash('bundle'),
    feature_description: 'Display dates',
    plan_step: 'format-dates',
    request_size: 'tiny',
    verdict_cap: 5,
    session_limit_seconds: 30,
    drafter: account,
    reviewer: account,
  };
  const descriptor = {
    input,
    buildLimit: 31,
    reviewLimit: 32,
    target,
    worktree: kind === 'relative checkout' ? 'checkout' : worktree,
  };
  const request = join(root, 'request.json');
  const policy = join(root, 'policy.json');
  let out = '',
    err = '',
    preflight = 0;
  const code = runFeatureRequest(
    {
      argv: ['node', 'plan', 'feature-request', 'normal', request, policy, '', JSON.stringify(descriptor)],
      env: {},
      stdout: { write: (s: string) => (out += s) },
      stderr: { write: (s: string) => (err += s) },
    },
    () => preflight++,
  );
  return { code, out, err, preflight: () => preflight, request, policy };
}

type Run = ReturnType<typeof runIntake>;

function assertRefused(kind: string, result: string, run: Run, intake: Intake): void {
  assert.equal(run.code, 2, run.err);
  assert.equal(run.err, 'architect-os plan feature-request: ' + result + '\n');
  assert.equal(run.out, '');
  assert.equal(run.preflight(), 0);
  if (kind === 'blank')
    assert.throws(() => readPlanningPolicy(intake.target, intake.worktree), {
      message: 'SPEC_POLICY_SOURCE_INVALID',
    });
}

function assertEmpty(source: unknown, intake: Intake): void {
  const { target, worktree, contents, base } = intake;
  const target_sha256 = hash(contents);
  const proof = { target_sha256, skills: 'none' };
  assert.deepEqual(source, { path: target, worktree, proof });
  assert.deepEqual(readPlanningPolicy(target, worktree), { proof });
  const { repository, destination } = base;
  assert.equal(
    boundTargetSkills(
      () => worktree,
      { path: target, sha256: target_sha256, repository, destination },
      undefined,
    ),
    'none',
  );
  assert.throws(() => readPlanningPolicy(target, '.'), { message: 'SPEC_POLICY_SOURCE_INVALID' });
}

function assertBound(source: unknown, intake: Intake): void {
  const { target, worktree, contents, skills, commit } = intake;
  const target_sha256 = hash(contents);
  const proof = {
    target_sha256,
    commit,
    skills: skills.map(({ name, text }) => ({ name, sha256: hash(text) })),
  };
  assert.deepEqual(source, { path: target, worktree, proof });
  assert.deepEqual(readPlanningPolicy(target, worktree), {
    proof,
    snapshot: { target_sha256, commit, skills },
  });
}

Then(
  'the target policy intake for {string} yields {string} before dispatch',
  function (this: ArchitectWorld, kind: string, result: string) {
    const intake = targetRepository(kind);
    this.cleanups.push(() => rmSync(intake.root, { recursive: true, force: true }));
    const run = runIntake(kind, intake);
    if (result !== 'bound' && result !== 'empty') return assertRefused(kind, result, run, intake);
    assert.equal(run.code, 0, run.err);
    assert.equal(run.preflight(), 1);
    const body = readFileSync(run.request, 'utf8');
    assert.ok(![run.out, body, readFileSync(run.policy, 'utf8')].join('').includes('Use ISO 8601'));
    const source = JSON.parse(body).policy_source;
    if (result === 'empty') assertEmpty(source, intake);
    else assertBound(source, intake);
  },
);

Then('invalid planning sources return a stable refusal', () => {
  for (const [path, worktree] of [
    ['relative', '/tmp'],
    ['/tmp', 'relative'],
  ] as const)
    assert.throws(() => readPlanningPolicy(path, worktree), { message: 'SPEC_POLICY_SOURCE_INVALID' });
});
