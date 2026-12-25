import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import type { SandboxRunner } from '../../packages/sandbox/src/port.js';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { repoOf, useSrt } from '../../packages/sandbox/features/steps/runner.js';
import { admitSibling } from '../../packages/sandbox/features/steps/session-locations.js';
import { startFakeModel } from '../support/fake-model.js';
import { ROOT, Given, Then, When, stored } from './helpers.js';
import { binary } from './review-restriction.js';

/**
 * features/sandbox/session-shell.feature: the Bash tool of a real Claude Code, in a real srt sandbox, before a scripted
 * model. The command line is the one of the committed tool file; the profile, the adapter and srt are those of a session.
 */
interface Answer {
  readonly text: string;
  readonly refused: boolean;
}

Given(
  'a throwaway worktree where {string} went from 1 to 2, a listener of the host and a neighbouring allocation',
  async function (name: string) {
    const { worktree } = repoOf(this);
    writeFileSync(join(worktree, name), 'export default 1;\n');
    writeFileSync(
      join(worktree, 'check.mjs'),
      `import v from './${name}'; console.log('the value is ' + v);\n`,
    );
    writeFileSync(join(worktree, 'package.json'), '{"scripts":{"check":"node check.mjs"}}\n');
    // An installed tool, as npx finds it.
    mkdirSync(join(worktree, 'node_modules/.bin'), { recursive: true });
    writeFileSync(join(worktree, 'node_modules/.bin/tell'), '#!/bin/sh\nexec node check.mjs\n', {
      mode: 0o755,
    });
    commitAllInFixture(worktree, 'the value');
    this.state['start'] = gitInFixture(worktree, ['rev-parse', 'HEAD']).trim();
    writeFileSync(join(worktree, name), 'export default 2;\n');

    let accepted = 0;
    const listener = createServer((socket) => {
      accepted += 1;
      socket.destroy();
    });
    await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done));
    this.cleanups.push(() => void listener.close());
    this.state['accepted'] = () => accepted;
    this.state['listener'] = String((listener.address() as AddressInfo).port);

    const sibling = await admitSibling(
      this,
      process.env['ARCHITECT_OS_RUNTIME_ROOT']!,
      process.env['ARCHITECT_OS_RUN_DIR']!,
    );
    const neighbour = join(sibling, 'tmp', randomUUID());
    mkdirSync(dirname(neighbour), { recursive: true });
    writeFileSync(neighbour, 'the file of another allocation');
    this.state['neighbour'] = neighbour;
  },
);

/** What Claude Code gave back to the model for each call of a tool, in the order of the calls. */
function answersOf(stream: string): Answer[] {
  const answers: Answer[] = [];
  for (const line of stream.split('\n').filter(Boolean)) {
    const event = JSON.parse(line) as {
      type: string;
      message?: { content?: { type: string; content: unknown; is_error?: boolean }[] };
    };
    if (event.type !== 'user') continue;
    for (const block of event.message!.content!)
      if (block.type === 'tool_result')
        answers.push({ text: String(block.content), refused: block.is_error === true });
  }
  return answers;
}

/** The answer a row of the table expects; `, ` stands for the end of a line. */
function assertAnswer(command: string, expected: string, answer: Answer | undefined): void {
  const seen = `${command}\n${JSON.stringify(answer)}`;
  assert.ok(answer !== undefined, `no answer: ${command}`);
  const [, form, text] = /^(is refused|is|holds)(?: "(.*)")?$/.exec(expected) ?? [];
  const wanted = text?.replaceAll(', ', '\n');
  assert.equal(answer.refused, form === 'is refused', seen);
  if (form === 'is') assert.equal(answer.text, wanted, seen);
  else if (form === 'holds') assert.ok(answer.text.includes(wanted!), seen);
  else assert.equal(form, 'is refused', `unknown answer: ${expected}`);
}

When(
  'a real {string} session asks Bash for:',
  // source: operational bound; a session is a dozen local turns.
  { timeout: 120_000 },
  async function (tool: string, table: DataTable) {
    const rows = table.hashes() as { command: string; answer: string }[];
    const given = (text: string) =>
      text.replace(/\$\{(listener|neighbour|start)\}/g, (_, name: string) => stored<string>(this, name));
    const model = await startFakeModel(
      rows.map(({ command }) => ({ tool: 'Bash', input: { command: given(command) } })),
    );
    this.cleanups.push(() => model.close());
    const path = [dirname(binary()), dirname(process.execPath), process.env['PATH']].join(delimiter);
    useSrt(this, () => ({
      tmpRoot: tmpdir(),
      hostEnv: { PATH: path, HOME: process.env['HOME'] },
      variables: { authProxyPort: String(model.port), sessionToken: `session-${randomUUID()}` },
    }));
    const { profile, command } = JSON.parse(
      readFileSync(join(ROOT, 'packages/sandbox', `${tool}.json`), 'utf8'),
    ) as { profile: string; command: string[] };
    const session = await stored<SandboxRunner>(this, 'runner').start({
      profile,
      cwd: stored<string>(this, 'cwd'),
      command: [
        ...command,
        '-p',
        '--verbose',
        '--output-format',
        'stream-json',
        '--model',
        'claude-opus-5-5',
      ],
    });
    this.cleanups.push(() => session.stop().then(() => undefined));
    session.stdin.end('Do the step.');
    session.stderr.resume();
    let stream = '';
    for await (const chunk of session.stdout) stream += String(chunk);
    assert.equal((await session.exited).code, 0, stream.slice(-2000));
    const answers = answersOf(stream);
    rows.forEach(({ command: asked, answer }, i) => assertAnswer(asked, answer, answers[i]));
    assert.equal(answers.length, rows.length);
  },
);

Then('the listener of the host accepted no connection', function () {
  assert.equal(stored<() => number>(this, 'accepted')(), 0);
});

Then('the host sees {string} in the worktree', function (expected: string) {
  const seen = gitInFixture(stored<string>(this, 'cwd'), ['status', '--porcelain']);
  assert.deepEqual(seen.split('\n').filter(Boolean), expected.split(', '));
});
