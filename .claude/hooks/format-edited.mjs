// PostToolUse hook of Edit and Write: format the file just edited, the way the lint of the repository checks it.
// Prettier reads .prettierignore and .gitignore from the root of the checkout, so a file that the lint leaves alone is left alone here.
// It takes no other settings than those of the root: it would run a prettier.config.mjs written beside the file. After
// `--`, a file whose name looks like an option is still a file.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
// The place of the file on the disk: a linked directory can lead out of the checkout.
const file = relative(root, realpathSync(JSON.parse(readFileSync(0, 'utf8')).tool_input.file_path));
// Another checkout, under .claude/worktrees or outside, has a list of its own.
const elsewhere = isAbsolute(file) || /^(?:\.\.|\.claude\/worktrees)\//.test(file);

// What Prettier answers is not reported: between two edits, a file is often no valid text.
if (!elsewhere) {
  const prettier = join(root, 'node_modules/prettier/bin/prettier.cjs');
  const options = ['--config', '.prettierrc.json', '--no-editorconfig', '--write', '--ignore-unknown'];
  spawnSync(process.execPath, [prettier, ...options, '--', file], { cwd: root, stdio: 'ignore' });
}
