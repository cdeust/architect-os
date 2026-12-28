#!/usr/bin/env node
// PostToolUse hook for Edit|Write: run Prettier on supported edited files inside the repository.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const SUPPORTED_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml']);
const SKIP_PREFIXES = ['dist/', 'reports/', 'node_modules/', '.git/', '.claude/worktrees/', 'tasks/'];
const SKIP_EXACT = new Set(['docs/design/journal.md', 'package-lock.json', 'tools/watch/watch.json']);

function readFilePath() {
  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) return '';
  try {
    const payload = JSON.parse(raw);
    return typeof payload?.tool_input?.file_path === 'string' ? payload.tool_input.file_path : '';
  } catch {
    return '';
  }
}

const target = readFilePath();
if (!target) process.exit(0);

const root = realpathSync(process.cwd());
const prettier = join(root, 'node_modules', '.bin', 'prettier');
if (!existsSync(prettier)) process.exit(0);

let realTarget;
try {
  realTarget = realpathSync(target);
  if (!statSync(realTarget).isFile()) process.exit(0);
} catch {
  process.exit(0);
}

const rel = relative(root, realTarget);
if (!rel || rel.startsWith('..') || rel.startsWith(sep)) process.exit(0);
const posixRel = rel.split(sep).join('/');

if (SKIP_EXACT.has(posixRel) || SKIP_PREFIXES.some((prefix) => posixRel.startsWith(prefix))) {
  process.exit(0);
}
if (!SUPPORTED_EXTENSIONS.has(extname(posixRel))) process.exit(0);

try {
  execFileSync(prettier, ['--write', '--log-level', 'warn', realTarget], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'ignore'],
    timeout: 10000,
  });
} catch {
  // Never block edits if Prettier fails on a work-in-progress file.
}

process.exit(0);
