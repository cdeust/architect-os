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
const ENV_VALUE_FLAGS = new Set(['-u', '--unset', '-C', '--chdir', '-P']);
const MAX_ENV_SPLIT_EXPANSIONS = 8;
const MAX_RECURSION_DEPTH = 8;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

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

function isStandaloneOpenBrace(prev, next) {
  return (prev === undefined || /[\s;|&({]/.test(prev)) && (next === undefined || /\s/.test(next));
}

function isStandaloneCloseBrace(prev, next) {
  return (prev === undefined || /[\s;\n}]/.test(prev)) && (next === undefined || /[\s;|&)}\n]/.test(next));
}

function appendToActiveSubstitution(stack, text) {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].kind === 'cmdsub' || stack[i].kind === 'backtick') {
      stack[i].buf += text;
      return;
    }
  }
}

// Parse top-level shell segments and extract command substitutions ($(...) and `...`)
// using a unified delimiter stack so nested ${...}, $(...), and quotes stay balanced.
function parseSegmentsAndSubstitutions(command) {
  const segments = [];
  const embedded = [];
  const stack = [];
  let current = '';

  const pushText = (text, includeInTop = true) => {
    if (includeInTop) current += text;
    appendToActiveSubstitution(stack, text);
  };

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const prev = command[i - 1];
    const next = command[i + 1];
    const top = stack[stack.length - 1];

    if (top?.kind === 'single') {
      pushText(ch);
      if (ch === "'") stack.pop();
      continue;
    }

    if (top?.kind === 'backtick') {
      if (ch === '\\' && next !== undefined) {
        current += ch + next;
        top.raw += ch + next;
        if (next === '$' || next === '`' || next === '\\' || (top.inDouble && next === '"')) {
          top.buf += next;
        } else if (next !== '\n') {
          top.buf += ch + next;
        }
        i += 1;
      } else if (ch === '`') {
        const { buf, raw } = top;
        stack.pop();
        current += '`';
        appendToActiveSubstitution(stack, `\`${raw}\``);
        embedded.push(buf);
      } else {
        current += ch;
        top.raw += ch;
        top.buf += ch;
      }
      continue;
    }

    if (ch === '\\' && next !== undefined) {
      pushText(ch + next);
      i += 1;
      continue;
    }

    if (top?.kind === 'double') {
      if (ch === '"') {
        pushText(ch);
        stack.pop();
      } else if (ch === '$' && next === '(') {
        current += '$(';
        stack.push({ kind: 'cmdsub', buf: '' });
        i += 1;
      } else if (ch === '$' && next === '{') {
        pushText('${');
        stack.push({ kind: 'param' });
        i += 1;
      } else if (ch === '`') {
        current += '`';
        stack.push({ kind: 'backtick', buf: '', raw: '', inDouble: true });
      } else {
        pushText(ch);
      }
      continue;
    }

    if (ch === "'") {
      pushText(ch);
      stack.push({ kind: 'single' });
      continue;
    }
    if (ch === '"') {
      pushText(ch);
      stack.push({ kind: 'double' });
      continue;
    }
    if (ch === '$' && next === '{') {
      pushText('${');
      stack.push({ kind: 'param' });
      i += 1;
      continue;
    }
    if (ch === '$' && next === '(') {
      current += '$(';
      stack.push({ kind: 'cmdsub', buf: '' });
      i += 1;
      continue;
    }
    if (ch === '`') {
      current += '`';
      stack.push({ kind: 'backtick', buf: '', raw: '', inDouble: false });
      continue;
    }

    if (top?.kind === 'param') {
      if (ch === '}') {
        stack.pop();
        pushText('}');
      } else {
        pushText(ch);
      }
      continue;
    }

    if (top?.kind === 'cmdsub') {
      if (ch === ')') {
        const body = top.buf;
        stack.pop();
        current += ')';
        appendToActiveSubstitution(stack, `$(${body})`);
        embedded.push(body);
      } else if (ch === '(') {
        stack.push({ kind: 'paren' });
        pushText('(');
      } else {
        pushText(ch);
      }
      continue;
    }

    if (top?.kind === 'paren') {
      if (ch === ')') {
        stack.pop();
      } else if (ch === '(') {
        stack.push({ kind: 'paren' });
      }
      pushText(ch);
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
      (ch === '{' && isStandaloneOpenBrace(prev, next)) ||
      (ch === '}' && isStandaloneCloseBrace(prev, next))
    ) {
      segments.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return {
    segments: segments.map((part) => part.trim()).filter(Boolean),
    embedded: embedded.map((part) => part.trim()).filter(Boolean),
  };
}

// Tokenize one shell segment into dequoted argv tokens while keeping
// whitespace inside ${...}, $(...), and `...` within a single token.
function tokenize(segment) {
  const tokens = [];
  const stack = [];
  let current = '';
  let inToken = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    const next = segment[i + 1];
    const top = stack[stack.length - 1];
    if (top === 'single') {
      if (ch === "'") {
        stack.pop();
        if (stack.length > 0) current += ch;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (top === 'double') {
      if (ch === '\\' && (next === '"' || next === '\\' || next === '$' || next === '`' || next === '\n')) {
        if (next !== '\n') current += next;
        i += 1;
      } else if (ch === '$' && next === '(') {
        current += '$(';
        stack.push('cmdsub');
        i += 1;
      } else if (ch === '$' && next === '{') {
        current += '${';
        stack.push('param');
        i += 1;
      } else if (ch === '`') {
        current += '`';
        stack.push('backtick');
      } else if (ch === '"') {
        stack.pop();
        if (stack.length > 0) current += ch;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (top === 'backtick') {
      if (ch === '\\' && next !== undefined) {
        current += ch + next;
        i += 1;
      } else if (ch === '`') {
        current += ch;
        stack.pop();
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (ch === '\\' && next !== undefined) {
      if (stack.length > 0) current += ch + next;
      else if (next !== '\n') current += next;
      inToken = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (stack.length > 0) current += ch;
      stack.push(ch === "'" ? 'single' : 'double');
      inToken = true;
      continue;
    }
    if (ch === '$' && next === '{') {
      current += '${';
      stack.push('param');
      inToken = true;
      i += 1;
      continue;
    }
    if (ch === '$' && next === '(') {
      current += '$(';
      stack.push('cmdsub');
      inToken = true;
      i += 1;
      continue;
    }
    if (ch === '`') {
      current += '`';
      stack.push('backtick');
      inToken = true;
      continue;
    }
    if (top === 'param') {
      if (ch === '}') stack.pop();
      current += ch;
      inToken = true;
      continue;
    }
    if (top === 'cmdsub' || top === 'paren') {
      if (ch === ')') stack.pop();
      else if (ch === '(') stack.push('paren');
      current += ch;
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

// Tokenize `env -S` strings per BSD/macOS `env -S` semantics: only unquoted `\_` splits words,
// `\t`/`\n`/`\r`/`\f`/`\v` yield literal control characters, `\c` stops processing, and
// unquoted `#` at token start begins a comment.
function tokenizeEnvSplit(str) {
  const tokens = [];
  let current = '';
  let inToken = false;
  let quote = '';
  const flush = () => {
    if (inToken) {
      tokens.push(current);
      current = '';
      inToken = false;
    }
  };
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    const next = str[i + 1];
    if (quote === "'") {
      if (ch === "'") quote = '';
      else if (ch === '\\' && (next === "'" || next === '\\')) {
        current += next;
        i += 1;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && next !== undefined) {
        if (next === 'n') current += '\n';
        else if (next === 't') current += '\t';
        else if (next === 'r') current += '\r';
        else if (next === 'f') current += '\f';
        else if (next === 'v') current += '\v';
        else if (next === '_') current += ' ';
        else current += next;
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
      if (next === '_') {
        flush();
      } else if (next === 'c') {
        flush();
        break;
      } else if (next === 't') {
        current += '\t';
        inToken = true;
      } else if (next === 'n') {
        current += '\n';
        inToken = true;
      } else if (next === 'r') {
        current += '\r';
        inToken = true;
      } else if (next === 'f') {
        current += '\f';
        inToken = true;
      } else if (next === 'v') {
        current += '\v';
        inToken = true;
      } else {
        current += next;
        inToken = true;
      }
      i += 1;
      continue;
    }
    if (ch === '#' && !inToken) {
      break;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    current += ch;
    inToken = true;
  }
  flush();
  return tokens;
}

function splitEnvArg(working, index) {
  const arg = working[index];
  if (arg === '-S' || arg === '--split-string') {
    const raw = working[index + 1];
    return { consumed: 2, expanded: typeof raw === 'string' ? tokenizeEnvSplit(raw) : [] };
  }
  if (arg.startsWith('--split-string=')) {
    return { consumed: 1, expanded: tokenizeEnvSplit(arg.slice('--split-string='.length)) };
  }
  if (arg.startsWith('-S') && arg.length > 2) {
    return { consumed: 1, expanded: tokenizeEnvSplit(arg.slice(2)) };
  }
  const bundled = /^-[iv0]+S(.*)$/s.exec(arg);
  if (bundled) {
    if (bundled[1]) {
      return { consumed: 1, expanded: tokenizeEnvSplit(bundled[1]) };
    }
    const raw = working[index + 1];
    return { consumed: 2, expanded: typeof raw === 'string' ? tokenizeEnvSplit(raw) : [] };
  }
  return undefined;
}

function unwrapCommand(tokens) {
  const working = [...tokens];
  let i = 0;
  let expansions = 0;
  while (i < working.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(working[i])) {
      i += 1;
      continue;
    }
    if (working[i] === 'env' || working[i] === '/usr/bin/env') {
      i += 1;
      while (i < working.length) {
        const arg = working[i];
        if (arg === '--') {
          i += 1;
          break;
        }
        const split = splitEnvArg(working, i);
        if (split) {
          if (expansions >= MAX_ENV_SPLIT_EXPANSIONS) {
            fail('Command uses too many nested `env -S` expansions; run `./aos -- ...` directly.');
          }
          expansions += 1;
          working.splice(i, split.consumed, ...split.expanded);
          continue;
        }
        if (ENV_VALUE_FLAGS.has(arg) || /^-[iv0]*[uCP]$/.test(arg)) {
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
  return working.slice(i);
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
    } else if (arg.startsWith('-p') && arg.length > 2) {
      // Match Cucumber's CLI parser: `-p=replay` parses as profile name `=replay`, not `replay`.
      profiles.push(arg.slice(2));
    }
  }
  return profiles.length === 1 && profiles[0] === 'replay';
}

function checkSegment(segment) {
  const tokens = unwrapCommand(tokenize(segment));
  if (tokens.length === 0) return;

  const [program, ...rest] = tokens;
  if (program.endsWith('/aos') && rest[0] === '--') return;

  if (program === 'npm') {
    const { token: subcommand } = firstPositional(rest, NPM_VALUE_FLAGS);
    if (subcommand === 'test' || subcommand === 'run' || subcommand === 'run-script') {
      fail(
        'Use `./aos -- npm test` or `./aos -- npm run <script>` (all repository scripts require the ./aos runtime launcher).',
      );
    }
    return;
  }

  if (program === 'npx') {
    const { index, token: executable } = firstPositional(rest, NPX_VALUE_FLAGS);
    if (executable === 'cucumber-js' || (executable && executable.endsWith('/cucumber-js'))) {
      if (!isReplayProfile(rest.slice(index + 1))) {
        fail(
          'Use `./aos -- npm run test:files -- <file.feature>[:line]` instead of bare `npx cucumber-js` (which adds the full suite). Inside an srt build sandbox, `npx cucumber-js --profile replay <file>` is allowed.',
        );
      }
    }
    return;
  }

  if (program === 'cucumber-js' || program.endsWith('/cucumber-js')) {
    if (!isReplayProfile(rest)) {
      fail(
        'Use `./aos -- npm run test:files -- <file.feature>[:line]` instead of bare `cucumber-js` (which adds the full suite). Inside an srt build sandbox, `npx cucumber-js --profile replay <file>` is allowed.',
      );
    }
  }
}

function inspectCommand(command, depth) {
  if (depth > MAX_RECURSION_DEPTH) {
    fail('Command nesting depth exceeded; run `./aos -- ...` directly.');
  }
  const { segments, embedded } = parseSegmentsAndSubstitutions(command);
  for (const segment of segments) checkSegment(segment);
  for (const inner of embedded) inspectCommand(inner, depth + 1);
}

const command = readCommand();
if (!command) process.exit(0);

inspectCommand(command, 0);
process.exit(0);
