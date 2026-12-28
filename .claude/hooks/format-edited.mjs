#!/usr/bin/env node
// PostToolUse hook for Edit|Write: run Prettier on supported edited files inside the repository.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SUPPORTED_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml']);
const SKIP_PREFIXES = [
  'dist/',
  'reports/',
  'node_modules/',
  '.git/',
  '.claude/worktrees/',
  '.claude/skills/ub-mode/',
  'tasks/',
  'docs/design/',
  'docs/communication/deck/',
  '.stryker-tmp/',
  'steps/',
  'bench/',
  'baseline/results/',
  'packages/sandbox/specimens/',
  'packages/sandbox/fixtures/report/',
  'tools/plan/features/fixtures/readable/',
  'tools/plan/features/fixtures/clsx-set/',
  'tools/watch/indexes/',
  'features/fixtures/define-delivery-command/',
];
const SKIP_EXACT = new Set([
  'docs/design/journal.md',
  'package-lock.json',
  'tools/watch/watch.json',
  'reflection/errors.json',
  '.github/workflows/claude.yml',
  '.github/workflows/claude-review.yml',
  '.github/workflows/pipeline-after-merge.yml',
]);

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

// Derive the trusted repository root from the hook script location, never from process.cwd().
const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const prettier = join(root, 'node_modules', '.bin', 'prettier');
if (!existsSync(prettier)) process.exit(0);

let realTarget;
let info;
try {
  const candidate = resolve(process.cwd(), target);
  realTarget = realpathSync(candidate);
  info = statSync(realTarget);
  if (!info.isFile() || info.nlink !== 1) process.exit(0);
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
