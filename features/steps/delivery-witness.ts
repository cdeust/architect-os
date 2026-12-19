import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';

const base = 'c'.repeat(40);
const head = 'b'.repeat(40);
const calls = [
  'git/ref/heads/main',
  'git/commits/' + base,
  'git/trees',
  'git/commits',
  'compare/' + base + '...' + head,
  'git/ref/heads/main',
  'git/refs',
  'pulls',
  'pulls/8',
];

Then(
  'the witness publisher with {string} stops after {string} with result {string}',
  function (trial: string, last: string, result: string) {
    const workflow = parse(readFileSync(join(ROOT, '.github/workflows/delivery-witness.yml'), 'utf8'));
    const stub = readFileSync(join(ROOT, 'features/fixtures/delivery-witness.sh'), 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'delivery-witness-'));
    const read = (file: string): string =>
      existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : '';
    try {
      // Only jq is on PATH. The shell can never fall back to an installed gh or inherited credentials.
      const jq = spawnSync('/bin/sh', ['-c', 'command -v jq'], { encoding: 'utf8' });
      assert.equal(jq.status, 0);
      symlinkSync(jq.stdout.trim(), join(dir, 'jq'));
      const run = spawnSync('/bin/bash', ['-ec', stub + '\n' + workflow.jobs.publish.steps[1].run], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: dir,
          CASE: trial,
          BASE: base,
          HEAD_SHA: head,
          GITHUB_REPOSITORY: 'cdeust/architect-os',
          GITHUB_SHA: 'a'.repeat(40),
          GITHUB_SERVER_URL: 'https://github.com',
          GITHUB_RUN_ID: '42',
          GITHUB_STEP_SUMMARY: 'summary',
          TARGET: 'cdeust/aos-witness',
          GH_TOKEN: trial === 'no-token' ? '' : 'fixture',
          APP_SLUG: trial === 'app' ? 'other' : 'aos-livraison-cdeust',
        },
      });
      assert.ifError(run.error);
      assert.notEqual(run.status, null);
      const success = result === 'success';
      assert.equal(run.status === 0, success, run.stderr + run.stdout);
      const end = last === 'compare' ? calls[4]! : last;
      assert.ok(last === 'none' || calls.includes(end));
      assert.deepEqual(read('calls').split('\n').filter(Boolean), calls.slice(0, calls.lastIndexOf(end) + 1));
      assert.equal(read('summary').includes('https://github.com/cdeust/aos-witness/pull/8'), success);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
