// features/descriptive/no-answer.feature: the scripts of the hosted loop that only ask GitHub, each run as its job runs
// it, against a network that is replaced.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admittedEnvironment } from '../support/admitted-environment.js';
import { ROOT, Then } from './helpers.js';

const SHA = 'a'.repeat(40);
const OF_THE_JOB: Readonly<Record<string, string>> = {
  ARTIFACT_ID: '123',
  BUILD_ATTEMPT: '1',
  EXECUTION_SHA: SHA,
  GITHUB_REPOSITORY: 'cdeust/architect-os',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_RUN_ID: '45',
  GITHUB_SHA: SHA,
  GITHUB_TOKEN: 'fixture',
  INTENT_FEATURE_SHA256: 'b'.repeat(64),
  INTENT_SOURCE_SHA256: 'c'.repeat(64),
  STAGE: 'plan',
  STEP: 'example',
};

Then(
  /^the script (\S+), whose question GitHub answers with (.+), says "(.+)" and its job (starts again|waits for a person)$/,
  (script: string, gives: string, refusal: string, then: string) => {
    const folder = mkdtempSync(join(tmpdir(), 'unanswered-job-'));
    try {
      const output = join(folder, 'output');
      writeFileSync(output, '');
      const loads = [import.meta.resolve('tsx'), join(ROOT, 'features/fixtures/github-left.mjs')];
      const ended = spawnSync(
        process.execPath,
        [...loads.flatMap((path) => ['--import', path]), join(ROOT, 'scripts', script)],
        {
          cwd: folder,
          encoding: 'utf8',
          env: { ...admittedEnvironment(), ...OF_THE_JOB, GITHUB_GIVES: gives, GITHUB_OUTPUT: output },
        },
      );
      assert.ifError(ended.error);
      const { status, stdout, stderr } = ended;
      const word = then === 'starts again' ? '::notice title=No answer::GITHUB\n' : '';
      assert.deepEqual({ status, stdout, stderr }, { status: 1, stdout: word, stderr: `${refusal}\n` });
      assert.deepEqual([readdirSync(folder), readFileSync(output, 'utf8')], [['output'], '']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
