// The operator's side of a planning run, in the gate (journal §333): the specification is committed on the work branch
// when, and only when, the operator typed `accept` after it was shown, and a gate that refuses the commit stops the run
// by name. The run with the real Spec bundle is the owner's replay (`npm run plan:pinned`); here the work branch is in
// memory and the operator a terminal that types once asked.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, Then, When, type IWorld } from '@cucumber/cucumber';
import { specPlanningConfig } from '@architect-os/contracts';
import {
  commitStage,
  InMemoryStageReceipts,
  InMemoryStageRepository,
  stageMarks,
  stagePath,
  StageRefusal,
  type StageGate,
} from '@architect-os/sandbox';
import { operatorHost } from '../../src/infrastructure/operator-host.js';
import { planningStageGate } from '../../src/infrastructure/stage-gates.js';
import { gitInFixture } from '../../../../packages/sandbox/features/git-fixture.js';
import { typist } from '../../../../packages/sandbox/features/typist.js';

type World = IWorld & { state: Record<string, unknown> };

interface Scene {
  readonly branch: InMemoryStageRepository;
  readonly stages: () => StageGate;
  before?: string;
  accepted?: boolean;
  refusal?: string;
}

const DOCUMENT = '# Specification: delivery\n\nRender the heading in bold.\n';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const scene = (world: World) => world.state['spec gate'] as Scene;

const config = specPlanningConfig.parse({
  bundle_sha256: sha256('bundle'),
  feature_description: 'Render the heading in bold.',
  plan_step: 'delivery',
  session_limit_seconds: 600,
  verdict_cap: 30,
  drafter: { route: { provider: 'openai', model: 'a' }, account: 'a', quota: 1, billing: 'subscription' },
  reviewer: { route: { provider: 'google', model: 'b' }, account: 'b', quota: 1, billing: 'subscription' },
});

/** What the work branch of the run holds before the gate of the specification. */
const BRANCHES: Record<string, (gate: StageGate) => void> = {
  'the accepted intent': (gate) =>
    void commitStage(gate, {
      series: 'delivery',
      stage: 'intent',
      bytes: Buffer.from('intent\n'),
      seconds: 1,
    }),
  'no gate': () => undefined,
};

Given('a run whose work branch holds {string}', function (this: World, held: string) {
  const branch = new InMemoryStageRepository('step/delivery', { 'README.md': 'target\n' });
  const gate = { repository: branch, receipts: new InMemoryStageReceipts() };
  assert.ok(BRANCHES[held], held);
  BRANCHES[held](gate);
  this.state['spec gate'] = { branch, stages: () => gate, before: branch.head().commit } satisfies Scene;
});

Given('a run whose work branch cannot be read', function (this: World) {
  const branch = new InMemoryStageRepository('step/delivery', { 'README.md': 'target\n' });
  const stages = () => {
    throw Error('git: fatal: not a git repository: /private/path/of/the/operator');
  };
  this.state['spec gate'] = { branch, stages, before: branch.head().commit } satisfies Scene;
});

When(
  'the operator types {string} once the specification is shown',
  async function (this: World, word: string) {
    const current = scene(this);
    const terminal = typist({ entries: [`${word}\n`] });
    const host = operatorHost({ terminal, stages: current.stages }, config, false);
    try {
      current.accepted = await host.acceptSpecification(DOCUMENT);
    } catch (error) {
      current.refusal = (error as Error).message;
    }
  },
);

Then('the specification is committed above the intent, with its receipt', function (this: World) {
  const current = scene(this);
  assert.equal(current.accepted, true);
  assert.equal(current.branch.fileText(stagePath('delivery', 'spec')), DOCUMENT);
  const marks = stageMarks(current.stages(), current.branch.head().commit, 'delivery');
  assert.equal(marks.spec?.sha256, sha256(DOCUMENT));
});

Then('Spec is answered stop and nothing is committed', function (this: World) {
  const current = scene(this);
  assert.equal(current.refusal, undefined);
  assert.equal(current.accepted, false);
  assert.equal(current.branch.head().commit, current.before);
});

Then('the run stops with {string} and nothing is committed', function (this: World, code: string) {
  const current = scene(this);
  assert.equal(current.refusal, code);
  assert.equal(current.accepted, undefined);
  assert.equal(current.branch.head().commit, current.before);
});

/** A repository with a linked worktree on `step/<name>` under `.claude/worktrees/<name>`, for each name. */
function linkedWorktrees(world: World, names: readonly string[]): Record<string, string> {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'aos-spec-gate-')));
  world.state['spec gate parent'] = parent;
  const repo = join(parent, 'repo');
  mkdirSync(repo);
  const git = (cwd: string, args: string[]) =>
    gitInFixture(cwd, [
      '-c',
      'user.name=f',
      '-c',
      'user.email=f@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ]);
  git(repo, ['init', '-q', '-b', 'main']);
  writeFileSync(join(repo, 'README.md'), 'target\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'first']);
  return Object.fromEntries(
    names.map((name) => {
      const worktree = join(repo, '.claude', 'worktrees', name);
      git(repo, ['worktree', 'add', '-q', '-b', `step/${name}`, worktree]);
      return [name, worktree];
    }),
  );
}

When(
  'plan:spec opens its gates with INIT_CWD {string} from the folder {string}',
  function (this: World, initial: string, folder: string) {
    const worktrees = linkedWorktrees(this, ['started', 'launcher']);
    const place = (name: string) => {
      if (worktrees[name] !== undefined) return worktrees[name];
      // A folder inside the worktree, not its root: no work branch is opened from it.
      const inside = join(worktrees['launcher']!, 'src');
      mkdirSync(inside);
      return inside;
    };
    try {
      const gate = planningStageGate(initial === 'unset' ? {} : { INIT_CWD: place(initial) }, place(folder));
      this.state['opened'] = gate.repository.head().branch;
    } catch (error) {
      this.state['opened'] = error instanceof StageRefusal ? error.message : String(error);
    } finally {
      rmSync(this.state['spec gate parent'] as string, { recursive: true, force: true });
    }
  },
);

Then('the gates are those of {string}', function (this: World, opened: string) {
  assert.equal(this.state['opened'], opened);
});
