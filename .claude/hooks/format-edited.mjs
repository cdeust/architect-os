// PostToolUse hook of Edit and Write: format the file just edited, the way the lint of the repository checks it.
// Prettier reads .prettierignore from the root of the checkout, so a file that the lint leaves alone is left alone here.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const file = relative(root, JSON.parse(readFileSync(0, 'utf8')).tool_input.file_path);
// Another checkout, under .claude/worktrees or outside, has a list of its own.
const elsewhere = isAbsolute(file) || /^(?:\.\.|\.claude\/worktrees)\//.test(file);

// What Prettier answers is not reported: between two edits, a file is often no valid text.
if (!elsewhere) {
  const prettier = join(root, 'node_modules/prettier/bin/prettier.cjs');
  spawnSync(process.execPath, [prettier, '--write', '--ignore-unknown', file], {
    cwd: root,
    stdio: 'ignore',
  });
}
