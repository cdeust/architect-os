// The gate of the Plan at the terminal (journal §172, §333): the operator types each line once the Plan and its
// prompt are shown; what was typed before is dropped and an empty line asks again. And the work branches the gate
// refuses before it shows the Plan.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { Given, Then, When } from '@cucumber/cucumber';
import { typist, type Typing } from '../../../../packages/sandbox/features/typist.js';
import { approvedWorktree, defectiveWorkBranch, fixtureGit } from './gated-worktree.js';
import { getFixture, invokePlan, type World } from './human-plan.js';

const PROMPT = '\nType approve to approve this displayed Plan: ';
const decoded = (raw: string) => raw.replace(/\\n/g, '\n');

/** `plan approve` of the fixture at a terminal at which the operator types as `typing` says. */
async function approveTyping(world: World, typing: Typing, stdoutTTY = true): Promise<void> {
  const item = getFixture(world);
  const typed = typist(typing);
  item.result = await invokePlan(
    ['approve', item.define, item.proposal, item.policy],
    undefined,
    typed,
    stdoutTTY,
  );
  world.state['typist'] = typed;
}

When(
  'I run plan approve using the terminal input stream with {string}',
  async function (this: World, raw: string) {
    await approveTyping(this, { entries: [decoded(raw)] });
  },
);

/** The lines of `raw`, each typed at its own prompt. */
When('I run plan approve typing {string}, a line at each prompt', async function (this: World, raw: string) {
  await approveTyping(this, { entries: decoded(raw).match(/[^\n]*\n/g) ?? [] });
});

When(
  'I run plan approve with {string} typed {string}',
  async function (this: World, raw: string, when: string) {
    const typing: Record<string, Typing> = {
      'before the command reads the terminal': { entries: [], ahead: decoded(raw) },
      'while the terminal held it unread': { entries: [], held: decoded(raw) },
    };
    assert.ok(typing[when], when);
    await approveTyping(this, typing[when]);
  },
);

When(
  'I run plan approve with {string} held by the terminal, then {string} typed',
  async function (this: World, raw: string, word: string) {
    await approveTyping(this, { entries: [`${word}\n`], held: decoded(raw) });
  },
);

When(
  'I run plan approve and the terminal fails with {string} while what it held is dropped',
  async function (this: World, message: string) {
    await approveTyping(this, { entries: ['approve\n'], held: 'approve\n', heldFails: message });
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
      return approveTyping(this, { entries: ['approve\n'], redirected: true });
    case 'redirected output':
      return approveTyping(this, { entries: ['approve\n'] }, false);
    case 'read failure':
      item.result = await invokePlan(args, () => {
        throw new Error('test input unavailable');
      });
      return;
    case 'line too long':
      return approveTyping(this, { entries: ['approve' + ' '.repeat(58) + '\n'] });
    case 'unfinished command':
      return approveTyping(this, { entries: ['approve'], closeAfter: true });
    default:
      assert.fail(source);
  }
});

When(
  'I approve with exactly 64 bytes before Enter using separate terminal chunks',
  async function (this: World) {
    await approveTyping(this, { entries: [['app', 'rove' + ' '.repeat(57), '\nignored']] });
  },
);

When('the terminal stays open after Enter', async function (this: World) {
  await approveTyping(this, { entries: ['approve\n'] });
  const typed = this.state['typist'] as ReturnType<typeof typist>;
  assert.equal(typed.stdin.destroyed, false);
  assert.equal(typed.stdin.readableEnded, false);
  typed.stdin.destroy();
});

Given('its work branch has {string}', function (this: World, defect: string) {
  const item = getFixture(this);
  defectiveWorkBranch([item.define, item.proposal, item.policy], defect);
});

Then('its work branch holds no Plan', function (this: World) {
  const item = getFixture(this);
  const worktree = approvedWorktree(item.define, item.proposal, item.policy);
  // No ref of the repository reaches a commit of the Plan, the branch of the step included when Git can still read it.
  assert.doesNotMatch(fixtureGit(worktree, ['log', '--all', '--format=%s']), /^Approve the plan/m);
});

/** The Plan shown once, then the prompt `asked` times, each empty line asking again, and the outcome after them. */
Then('plan approve asked {int} times, then {string}', function (this: World, asked: number, outcome: string) {
  const item = getFixture(this);
  const after: Record<string, [number, string]> = {
    approved: [
      0,
      'Approved: the Plan committed on its work branch, the decision recorded in the host authority directory.\n',
    ],
    declined: [2, 'architect-os plan: PLAN_APPROVAL_DECLINED\n'],
    unavailable: [2, 'architect-os plan: PLAN_APPROVAL_INPUT_UNAVAILABLE\n'],
  };
  assert.ok(after[outcome], outcome);
  const [code, last] = after[outcome];
  assert.equal(item.result?.code, code, item.result!.err);
  assert.equal(item.result?.err, PROMPT.repeat(asked) + last);
  // The Plan is shown once, when the gate asked at all.
  assert.equal(item.result?.out.split('# Plan: `delivery`').length, asked > 0 ? 2 : 1);
  assert.equal(existsSync(item.decision), outcome === 'approved');
});

When('I run plan approve followed by {string}', async function (this: World, extra: string) {
  const item = getFixture(this);
  item.result = await invokePlan(
    ['approve', item.define, item.proposal, item.policy, ...extra.split(' ')],
    () => 'approve',
  );
});

Then('plan approve prints its usage, before it reads anything', function (this: World) {
  const { result } = getFixture(this);
  assert.equal(result?.code, 2);
  assert.equal(result.out, '');
  assert.match(
    result.err,
    /^architect-os plan: usage: .* \| plan approve <define> <proposal> <policy> --worktree <absolute-worktree> \|/,
  );
});
