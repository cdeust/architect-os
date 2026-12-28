#!/usr/bin/env node
// PreToolUse hook for Bash: steer sessions toward `./aos -- npm ...` and targeted `test:files`.
import { readFileSync } from 'node:fs';

const NPM_VALUE_FLAGS = new Set([
  '--prefix',
  '-C',
  '--workspace',
  '-w',
  '--loglevel',
  '--userconfig',
  '--globalconfig',
  '--cache',
  '--logs-dir',
  '--script-shell',
  '--shell',
  '--fetch-retries',
  '--fetch-timeout',
  '--registry',
]);
const NPX_VALUE_FLAGS = new Set(['-p', '--package', '-c', '--call', '--cache', '--prefix', '--shell']);
const ENV_VALUE_FLAGS = new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string', '-P']);

function readCommand() {
  const raw = readFileSync(0, 'utf8').trim();
  if (!raw) return '';
  try {
    const payload = JSON.parse(raw);
    return typeof payload?.tool_input?.command === 'string' ? payload.tool_input.command : '';
  } catch {
    return '';
  }
}

// Split a shell string on unquoted control separators while preserving quoted arguments.
function splitSegments(command) {
  const segments = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1];
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = '';
      continue;
    }
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && next !== undefined) {
        current += next;
        i += 1;
      } else if (ch === '"') {
        quote = '';
      }
      continue;
    }
    if (ch === '\\' && next !== undefined) {
      current += ch + next;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      segments.push(current);
      current = '';
      i += 1;
      continue;
    }
    if (
      ch === ';' ||
      ch === '|' ||
      ch === '&' ||
      ch === '\n' ||
      ch === '(' ||
      ch === ')' ||
      ch === '{' ||
      ch === '}'
    ) {
      segments.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments.map((part) => part.trim()).filter(Boolean);
}

// Tokenize one shell segment into dequoted argv tokens.
function tokenize(segment) {
  const tokens = [];
  let current = '';
  let inToken = false;
  let quote = '';
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    const next = segment[i + 1];
    if (quote === "'") {
      if (ch === "'") {
        quote = '';
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && (next === '"' || next === '\\' || next === '$' || next === '`' || next === '\n')) {
        if (next !== '\n') current += next;
        i += 1;
      } else if (ch === '"') {
        quote = '';
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (ch === '\\' && next !== undefined) {
      if (next !== '\n') current += next;
      inToken = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (inToken) tokens.push(current);
  return tokens;
}

function unwrapCommand(tokens) {
  let i = 0;
  while (i < tokens.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) {
      i += 1;
      continue;
    }
    if (tokens[i] === 'env' || tokens[i] === '/usr/bin/env') {
      i += 1;
      while (i < tokens.length) {
        const arg = tokens[i];
        if (arg === '--') {
          i += 1;
          break;
        }
        if (ENV_VALUE_FLAGS.has(arg)) {
          i += 2;
          continue;
        }
        if (arg.startsWith('-')) {
          i += 1;
          continue;
        }
        break;
      }
      continue;
    }
    break;
  }
  return tokens.slice(i);
}

function firstPositional(args, valueFlags) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') return { index: i + 1, token: args[i + 1] };
    if (valueFlags.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) continue;
    return { index: i, token: arg };
  }
  return { index: -1, token: undefined };
}

function isReplayProfile(args) {
  const profiles = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') break;
    if (arg === '--profile' || arg === '-p') {
      profiles.push(args[i + 1]);
      i += 1;
    } else if (arg.startsWith('--profile=')) {
      profiles.push(arg.slice('--profile='.length));
    } else if (arg.startsWith('-p=')) {
      profiles.push(arg.slice('-p='.length));
    }
  }
  return profiles.length === 1 && profiles[0] === 'replay';
}

const command = readCommand();
if (!command) process.exit(0);

for (const segment of splitSegments(command)) {
  const tokens = unwrapCommand(tokenize(segment));
  if (tokens.length === 0) continue;

  const [program, ...rest] = tokens;
  if (program.endsWith('/aos') && rest[0] === '--') continue;

  if (program === 'npm') {
    const { token: subcommand } = firstPositional(rest, NPM_VALUE_FLAGS);
    if (subcommand === 'test' || subcommand === 'run' || subcommand === 'run-script') {
      process.stderr.write(
        'Use `./aos -- npm test` or `./aos -- npm run <script>` (all repository scripts require the ./aos runtime launcher).\n',
      );
      process.exit(2);
    }
    continue;
  }

  if (program === 'npx') {
    const { index, token: executable } = firstPositional(rest, NPX_VALUE_FLAGS);
    if (executable === 'cucumber-js' || (executable && executable.endsWith('/cucumber-js'))) {
      if (!isReplayProfile(rest.slice(index + 1))) {
        process.stderr.write(
          'Use `./aos -- npm run test:files -- <file.feature>[:line]` instead of bare `npx cucumber-js` (which adds the full suite). Inside an srt build sandbox, `npx cucumber-js --profile replay <file>` is allowed.\n',
        );
        process.exit(2);
      }
    }
    continue;
  }

  if (program === 'cucumber-js' || program.endsWith('/cucumber-js')) {
    if (!isReplayProfile(rest)) {
      process.stderr.write(
        'Use `./aos -- npm run test:files -- <file.feature>[:line]` instead of bare `cucumber-js` (which adds the full suite). Inside an srt build sandbox, `npx cucumber-js --profile replay <file>` is allowed.\n',
      );
      process.exit(2);
    }
  }
}

process.exit(0);
