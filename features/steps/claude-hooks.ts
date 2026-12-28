import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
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
import { dirname, join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { withInput } from '@architect-os/sandbox/child-input';
import { z } from 'zod';
import { ROOT, Then } from './helpers.js';

const HOOK = '.claude/hooks/format-edited.mjs';
const SettingsSchema = z.object({
  hooks: z.strictObject({
    PostToolUse: z.tuple([
      z.strictObject({
        matcher: z.literal('Edit|Write'),
        hooks: z.tuple([
          z.strictObject({
            type: z.literal('command'),
            // From the root of the session, so that it is found from any directory below it.
            command: z.literal(`node "$CLAUDE_PROJECT_DIR/${HOOK}"`),
            timeout: z.number().int().positive(),
          }),
        ]),
      }),
    ]),
  }),
  permissions: z.object({ deny: z.array(z.string()) }),
});
const committed = () =>
  SettingsSchema.parse(JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8')));

// "Read and Edit" in "Configure permissions" (code.claude.com/docs/en/permissions.md, read on 28 December 2026): a rule
// `Edit(/path)` of the project settings starts at the root of the session and covers every built-in tool that edits.
const EDIT = /^Edit\(\/(.+)\)$/;
const edits = (deny: readonly string[]) => deny.flatMap((rule) => EDIT.exec(rule)?.[1] ?? []);

Then('the files that the settings of the project close to edits are exactly:', (table: DataTable) => {
  const expected = table.hashes().map((row) => row['files']);
  assert.deepEqual(edits(committed().permissions.deny), expected);
  for (const path of expected) {
    const first = path!.replace(/\/\*.*$/, '');
    assert.ok(existsSync(join(ROOT, first)), `${first} is not in the repository`);
  }
});

Then('the settings of the project run the formatter after each edit, and no other hook', () => {
  committed();
  assert.ok(existsSync(join(ROOT, HOOK)));
});

// The architecture check does not read .claude: the boundary of CLAUDE.md on node:child_process is held here.
Then('the formatter opens no process', () => {
  assert.doesNotMatch(readFileSync(join(ROOT, HOOK), 'utf8'), /child_process/);
});

const DEFECTS: Record<string, (hooks: Record<string, any>) => void> = {
  'one more event': (hooks) => (hooks['Stop'] = []),
  'a script that is not the formatter': (hooks) =>
    (hooks['PostToolUse'][0].hooks[0].command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/other.mjs"'),
  'a path that depends on the directory': (hooks) =>
    (hooks['PostToolUse'][0].hooks[0].command = `node ${HOOK}`),
  'another tool': (hooks) => (hooks['PostToolUse'][0].matcher = 'Read'),
  'no time limit': (hooks) => delete hooks['PostToolUse'][0].hooks[0].timeout,
};

Then('settings whose hooks have {} are refused', (defect: string) => {
  const change = DEFECTS[defect];
  assert.ok(change, `no defect named ${defect}`);
  const copy = structuredClone(committed()) as { hooks: Record<string, unknown> };
  change(copy.hooks);
  assert.equal(SettingsSchema.safeParse(copy).success, false);
});

/** A checkout of its own, with the committed hook, the settings of the formatter and the real Prettier. */
function checkout(use: (root: string) => void): void {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'aos-format-')));
  try {
    const root = join(temp, 'my checkout');
    mkdirSync(join(root, dirname(HOOK)), { recursive: true });
    copyFileSync(join(ROOT, HOOK), join(root, HOOK));
    for (const read of ['.gitignore', '.prettierignore', '.prettierrc.json'])
      copyFileSync(join(ROOT, read), join(root, read));
    symlinkSync(realpathSync(join(ROOT, 'node_modules')), join(root, 'node_modules'));
    use(root);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The hook, started by the command of the settings after an edit of this file. */
function edited(root: string, file: string): void {
  const { command } = committed().hooks.PostToolUse[0].hooks[0];
  const { status, stderr } = withInput(JSON.stringify({ tool_input: { file_path: file } }), (stdin) =>
    spawnSync('/bin/sh', ['-c', command], {
      cwd: dirname(file),
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      encoding: 'utf8',
      stdio: [stdin, 'pipe', 'pipe'],
    }),
  );
  assert.equal(status, 0, stderr);
}

Then(
  'a {string} beside the edited file is not run, and the file is formatted by the settings of the root',
  (settings: string) => {
    checkout((root) => {
      const [folder, ran] = [join(root, 'folder'), join(root, 'ran')];
      mkdirSync(folder);
      const code = `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(ran)}, '');\n`;
      writeFileSync(join(folder, settings), `${code}export default { singleQuote: false };\n`);
      const file = join(folder, 'a.ts');
      writeFileSync(file, 'f("a")');
      edited(root, file);
      assert.equal(existsSync(ran), false, `the formatter ran ${settings}`);
      assert.equal(readFileSync(file, 'utf8'), "f('a');\n");
    });
  },
);

Then(
  'after an edit of {string} through a linked directory to {string}, the file holds {string}',
  (name: string, target: string, held: string) => {
    checkout((root) => {
      mkdirSync(join(root, target));
      symlinkSync(join(root, target), join(root, 'linked'));
      writeFileSync(join(root, target, name), '[1,2]');
      edited(root, join(root, 'linked', name));
      assert.equal(readFileSync(join(root, target, name), 'utf8').trimEnd(), held);
    });
  },
);

Then(
  'after an edit of {string} that leaves {string}, the file holds {string}',
  (path: string, left: string, held: string) => {
    checkout((root) => {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, left);
      edited(root, file);
      assert.equal(readFileSync(file, 'utf8').trimEnd(), held);
    });
  },
);
