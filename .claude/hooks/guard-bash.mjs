#!/usr/bin/env node
// PreToolUse hook for Bash: steer sessions toward `./aos -- npm ...` and targeted `test:files`.
import { readFileSync } from 'node:fs';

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

const command = readCommand();
if (!command) process.exit(0);

// Split simple chained commands while keeping quoted arguments untouched enough for a local nudge.
const segments = command
  .split(/(?:&&|\|\||;|\n)/)
  .map((part) => part.trim())
  .filter(Boolean);

for (const segment of segments) {
  const usesAos = /^(?:["']?\$?\{?LAUNCHER\}?["']?\/|\.\/)aos\s+--\s+/.test(segment);
  if (usesAos) continue;

  const isBareNpm = /^npm\s+(?:test\b|run(?:\s|$))/.test(segment);
  const isBareCucumber = /^npx\s+cucumber-js\b/.test(segment);
  const isReplayCucumber = /^npx\s+cucumber-js\s+--profile\s+replay\b/.test(segment);

  if (isBareNpm) {
    process.stderr.write(
      'Use `./aos -- npm test` or `./aos -- npm run <script>` (all repository scripts require the ./aos runtime launcher).\n',
    );
    process.exit(2);
  }
  if (isBareCucumber && !isReplayCucumber) {
    process.stderr.write(
      'Use `./aos -- npm run test:files -- <file.feature>[:line]` instead of bare `npx cucumber-js` (which adds the full suite). Inside an srt build sandbox, `npx cucumber-js --profile replay <file>` is allowed.\n',
    );
    process.exit(2);
  }
}

process.exit(0);
