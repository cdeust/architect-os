// PostToolUse hook of Edit and Write: format the file just edited, the way the lint of the repository checks it.
// Prettier is called here and not started as a command: no process is opened outside SandboxRunner (CLAUDE.md).
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, getFileInfo, resolveConfig } from 'prettier';

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
// The place of the file on the disk: a linked directory can lead out of the checkout.
const path = realpathSync(JSON.parse(readFileSync(0, 'utf8')).tool_input.file_path);
const file = relative(root, path);
// Another checkout, under .claude/worktrees or outside, has a list of its own.
const elsewhere = isAbsolute(file) || /^(?:\.\.|\.claude\/worktrees)\//.test(file);

if (!elsewhere) {
  // The two lists the command line reads by itself, so a file that the lint leaves alone is left alone here.
  const ignorePath = ['.gitignore', '.prettierignore'].map((list) => join(root, list));
  // No other settings than those of the root: Prettier would run a prettier.config.mjs written beside the file, here too
  // if it looked for the parser in the settings.
  const { ignored, inferredParser } = await getFileInfo(path, { ignorePath, resolveConfig: false });
  if (!ignored && inferredParser !== null) {
    const settings = await resolveConfig(path, {
      config: join(root, '.prettierrc.json'),
      editorconfig: false,
    });
    const text = readFileSync(path, 'utf8');
    // Between two edits, a file is often no valid text: it is left as it is, and nothing is reported.
    const formatted = await format(text, { ...settings, filepath: path }).catch(() => text);
    if (formatted !== text) writeFileSync(path, formatted);
  }
}
