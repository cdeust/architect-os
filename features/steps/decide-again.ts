import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { atPath, jobsOf } from '../support/merge-chain.js';
import { Then, stored } from './helpers.js';
import { put } from './rattle-proof.js';

/**
 * The new run that a merge asks for when what decides changed while it waited (docs/design/journal/430.md): the step of
 * the job decide-again in bash, as the runner starts it, before a gh that writes what it is asked.
 */
const EITHER = /^\$\{\{ github\.([a-z_.]+) \|\| github\.([a-z_.]+) \}\}$/;

Then('its job decide-again starts the file of main with the number {string}', function (expected: string) {
  const step = jobsOf(stored<{ text: string }>(this, 'workflow').text)['decide-again']?.steps?.[0];
  const [, first, second] = EITHER.exec(step?.env?.['SOURCE_RUN'] ?? '') ?? [];
  assert.ok(first !== undefined && second !== undefined, 'the number of the run is not of one of two events');
  const github = stored<unknown>(this, 'github');
  const number = atPath(github, first.split('.')) || atPath(github, second.split('.'));
  const folder = mkdtempSync(join(tmpdir(), 'aos-again-'));
  this.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  put(folder, 'bin/gh', '#!/usr/bin/env bash\nprintf \'%s\\n\' "$@" > "$ASKED"\n');
  chmodSync(join(folder, 'bin/gh'), 0o755);
  const { status, stderr } = spawnSync('bash', ['-e', '-c', step?.run ?? 'false'], {
    encoding: 'utf8',
    env: {
      PATH: [join(folder, 'bin'), process.env['PATH']].join(delimiter),
      ASKED: join(folder, 'asked'),
      GITHUB_REPOSITORY: 'o/r',
      GH_TOKEN: 'token',
      SOURCE_RUN: String(number),
    },
  });
  assert.equal(status, 0, stderr);
  assert.deepEqual(readFileSync(join(folder, 'asked'), 'utf8').split('\n').filter(Boolean), [
    'api',
    '--method',
    'POST',
    'repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches',
    '-f',
    'ref=main',
    '-f',
    `inputs[run]=${expected}`,
  ]);
});
