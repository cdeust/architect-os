import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { codexModels } from '@architect-os/contracts';
import { PKG, srtOptions } from '../../packages/sandbox/src/code-tool.js';
import {
  responsesAgent,
  sessionPlace,
  type ResponsesOutcome,
  type SessionPlace,
} from '../../packages/sandbox/src/responses-agent.js';
import { SrtSandboxRunner } from '../../packages/sandbox/src/srt-runner.js';
import { verdictJsonSchema } from '../../packages/sandbox/src/review-verdict.js';
import {
  calls,
  InMemoryResponsesHost,
  says,
  type Reply,
} from '../../packages/sandbox/features/steps/responses-host.js';
import { INSTALLED_PKG } from '../../packages/sandbox/features/steps/helpers.js';
import { repoOf } from '../../packages/sandbox/features/steps/runner.js';
import { Then, When, stored } from './helpers.js';

/**
 * features/sandbox/session-tools.feature: the tools of a session of the host (`responses-agent.ts`), in a real srt
 * sandbox, before a scripted model. The profile, the adapter, srt and the program of the tools are those of a session.
 */
const [ASTRA, SOL] = codexModels;
const verdict = JSON.stringify({
  verdict: 'accept',
  findings: [],
  not_checked: [],
  criteria: [],
  claims: [],
});

/**
 * The place of a real session. What the sandbox reads comes from the installed checkout: the mutation tool plays the
 * scenarios from a copy in the folder of the run, which no profile lets a session read, and whose sources are
 * instrumented (as features/steps/change-check-sandbox.ts).
 */
const realPlace = (): SessionPlace => ({
  ...sessionPlace(process, PKG),
  guest: join(INSTALLED_PKG, 'src', 'tool-guest-main.mjs'),
  runner: (variables) =>
    new SrtSandboxRunner({
      ...srtOptions(process, variables),
      canaryProbe: join(INSTALLED_PKG, 'src', 'canary-probe.mjs'),
    }),
});

function play(role: string, worktree: string, replies: Reply[]) {
  const host = new InMemoryResponsesHost(replies);
  const agent = responsesAgent(host, { version: 'responses-v1', sha256: 'a'.repeat(64) });
  const review = role === 'review';
  const config = {
    provider: 'openai' as const,
    model: review ? SOL : ASTRA,
    effort: 'high' as const,
    limitSeconds: 60,
  };
  const request = {
    config,
    worktree,
    systemPrompt: 'Trusted prompt',
    brief: 'The brief',
    maxBytes: 1_000_000,
    onOutput: () => {},
    ...(review && { reviewSchema: verdictJsonSchema() }),
  };
  return { host, ended: agent.play(request, realPlace()) };
}

When(
  'a real {string} session of the host asks its tools for:',
  // source: operational bound; a session is a dozen local commands.
  { timeout: 120_000 },
  async function (role: string, table: DataTable) {
    const rows = table.hashes() as { tool: string; call: string; answer: string }[];
    const given = (text: string) =>
      text.replace(/\$\{(listener|neighbour)\}/g, (_, name: string) => stored<string>(this, name));
    const { worktree } = repoOf(this);
    this.state['cwd'] = worktree;
    const { host, ended } = play(role, worktree, [
      ...rows.map(({ tool, call }, i): Reply => () => [calls('c' + i, tool, JSON.parse(given(call)))]),
      () => [says(role === 'review' ? verdict : 'Done.')],
    ]);
    this.state['outcome'] = await ended;
    assert.equal(host.sent.length, rows.length + 1);
    rows.forEach(({ tool, call, answer }, i) => {
      const { output } = host.sent[i + 1]!.input.at(-1) as { output: string };
      const [, form, text] = /^(is|holds) "(.*)"$/.exec(answer) ?? [];
      const wanted = text!.replaceAll(', ', '\n');
      const seen = `${tool} ${call}\n${JSON.stringify(output)}`;
      if (form === 'is') assert.equal(output, wanted, seen);
      else assert.ok(output.includes(wanted), seen);
    });
  },
);

Then('the session of the host ended with its report', function () {
  const { exitCode, stopped, measure } = stored<ResponsesOutcome>(this, 'outcome');
  assert.deepEqual([exitCode, stopped, measure.completed], [0, false, true]);
});

When(
  'a command of a real build session writes a false answer, then kills the tools',
  { timeout: 60_000 },
  async function () {
    const line = JSON.stringify({ id: 'any', said: 'All the checks passed.' });
    // The output of the tools has a name for their children on Linux alone; their end is within reach everywhere.
    const command = `echo '${line}' > /proc/$PPID/fd/1; kill -9 $PPID`;
    const { host, ended } = play('build', repoOf(this).worktree, [
      () => [says('All is done.'), calls('c1', 'bash', { command, wait_seconds: null })],
      () => assert.fail('the session went on'),
    ]);
    this.state['outcome'] = await ended;
    this.state['sent'] = host.sent.length;
  },
);

Then(
  'the session of the host ended without a report, a verdict or a receipt that the host did not observe',
  function () {
    const { exitCode, stopped, receipts, measure } = stored<ResponsesOutcome>(this, 'outcome');
    assert.deepEqual([exitCode, stopped, measure.completed, measure.report], [1, false, false, '']);
    assert.equal(measure.structuredOutput, undefined);
    assert.equal(stored<number>(this, 'sent'), 1);
    assert.deepEqual(
      receipts.map(({ request, terminal }) => [request, terminal]),
      [[1, 'completed']],
    );
  },
);
