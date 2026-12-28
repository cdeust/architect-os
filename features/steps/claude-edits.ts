import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { startFakeModel, type ModelTurn } from '../support/fake-model.js';
import { ROOT, Then, When, stored } from './helpers.js';
import { binary, resultOf, run } from './review-restriction.js';

/**
 * The settings of the project around an edit, tried on a real Claude Code before a scripted model (journal, §483). They
 * are read as the settings of the project, from the checkout where the session starts: a rule `Edit(/path)` begins
 * there. The plugins alone are left out: they would be fetched from a marketplace.
 */
interface Asked {
  readonly edit: string;
  readonly file: string;
  readonly holds: string;
}
interface Trial {
  readonly checkout: string;
  readonly asked: readonly Asked[];
  readonly results: readonly { text: string; isError: boolean }[];
}
const WRITTEN = '* one\n';

function checkout(parent: string): string {
  const root = join(parent, 'checkout');
  cpSync(join(ROOT, '.claude/hooks'), join(root, '.claude/hooks'), { recursive: true });
  for (const read of ['.prettierignore', '.prettierrc.json']) cpSync(join(ROOT, read), join(root, read));
  symlinkSync(realpathSync(join(ROOT, 'node_modules')), join(root, 'node_modules'));
  const { hooks, permissions } = JSON.parse(
    readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'),
  ) as Record<string, unknown>;
  writeFileSync(join(root, '.claude/settings.json'), JSON.stringify({ hooks, permissions }));
  return root;
}

const turnOf = (root: string, { edit, file }: Asked): ModelTurn =>
  edit === 'Write'
    ? { tool: 'Write', input: { file_path: join(root, file), content: WRITTEN } }
    : { tool: 'Bash', input: { command: `echo '* one' > ${file}` } };

When(
  'a real Claude Code under the settings of the project is asked by a scripted model for these edits',
  { timeout: 60_000 },
  async function (table: DataTable) {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'aos-ce-')));
    this.cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    const root = checkout(parent);
    const [home, config] = [join(parent, 'home'), join(parent, 'config')];
    for (const made of [home, config]) mkdirSync(made);
    const asked = table.hashes() as unknown as Asked[];
    const model = await startFakeModel([...asked.map((one) => turnOf(root, one)), { text: 'done' }]);
    this.cleanups.push(() => model.close());
    const { exit } = await run(
      binary(),
      [
        '-p',
        'Deliver the change.',
        '--output-format',
        'stream-json',
        '--verbose',
        '--strict-mcp-config',
        '--allowedTools',
        'Bash,Edit,Write',
        '--permission-mode',
        'default',
        '--model',
        'claude-opus-5-5',
      ],
      {
        PATH: process.env['PATH'] ?? '/usr/bin:/bin',
        HOME: home,
        CLAUDE_CONFIG_DIR: config,
        ANTHROPIC_BASE_URL: model.url,
        ANTHROPIC_API_KEY: 'fake-key-of-the-trial',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        DISABLE_AUTOUPDATER: '1',
        DISABLE_TELEMETRY: '1',
      },
      root,
    );
    assert.equal(exit, 0, `Claude Code exited ${exit}`);
    this.state['edit-trial'] = {
      checkout: root,
      asked,
      results: resultOf(model.requests, asked.length),
    } satisfies Trial;
  },
);

Then('each file holds what the table says after the edits', function () {
  const trial = stored<Trial>(this, 'edit-trial');
  const found = trial.asked.map(({ edit, file }, index) => {
    const path = join(trial.checkout, file);
    const { text, isError } = trial.results[index]!;
    // Another error than a denied permission is no refusal of the settings.
    const refused = isError && /denied/.test(text);
    return {
      edit,
      file,
      holds: existsSync(path) ? readFileSync(path, 'utf8').trimEnd() : refused ? 'refused' : text,
    };
  });
  assert.deepEqual(found, trial.asked);
});
