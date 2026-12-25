// The script of pull-request-delivery.yml, run with a substitute for gh (docs/design/journal/404.md). Its permissions
// and the exact shape of the file are read by features/steps/review-from-main.ts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { deliveryPrograms, SILENCE } from '../support/gh-program.js';
import { ROOT, Then } from './helpers.js';

const HEAD = 'b'.repeat(40);
/** What a shell would run, and what `gh -F` would read as a file, reach GitHub as the text the session wrote. */
const TITLE = 'Say "why" $(touch ran) `touch ran`';
const BODY = '@notes.md\n\nA body; touch ran\n';

/** A case that is an input of the session; every other case is an answer of GitHub, in the substitute. */
const INPUTS: Record<string, Record<string, string>> = {
  app: { APP_SLUG: 'other' },
  'no-token': { GH_TOKEN: '' },
  'branch-main': { BRANCH: 'main' },
  'branch-query': { BRANCH: 'feat/demo&base=other' },
  'branch-parent': { BRANCH: 'feat/../main' },
  'branch-option': { BRANCH: '-demo' },
  'branch-empty': { BRANCH: '' },
  'short-sha': { HEAD_SHA: 'b'.repeat(7) },
  'blank-title': { TITLE: ' ' },
  'two-line-title': { TITLE: 'one\ntwo' },
  'blank-body': { BODY: '\n' },
  'draft-value': { DRAFT: 'yes' },
  draft: { DRAFT: 'true' },
  'retry-ready': { DRAFT: 'true' },
};

/** The calls a run makes, in their order; a refusal stops after one of them. */
const NEW = ['branch', 'list', 'post', 'verify', 'branch'];
const REUSED = ['branch', 'list', 'verify', 'branch'];

function deliver(trial: string): { status: number | null; output: string; calls: string[]; summary: string } {
  const workflow = parse(readFileSync(join(ROOT, '.github/workflows/pull-request-delivery.yml'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'pull-request-delivery-'));
  const read = (name: string): string =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
  try {
    const run = spawnSync('/bin/bash', ['-ec', workflow.jobs.publish.steps[2].run], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...deliveryPrograms(dir, 'pull-request-delivery.sh'),
        CASE: trial,
        GITHUB_REPOSITORY: 'cdeust/architect-os',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_STEP_SUMMARY: 'summary',
        GH_TOKEN: 'fixture',
        APP_SLUG: 'aos-livraison-cdeust',
        BRANCH: 'feat/demo',
        HEAD_SHA: HEAD,
        TITLE,
        BODY,
        DRAFT: 'false',
        ...INPUTS[trial],
      },
    });
    assert.ifError(run.error);
    assert.ok(!existsSync(join(dir, 'ran')), 'the shell ran the text of the pull request');
    return {
      status: run.status,
      output: run.stdout + run.stderr,
      calls: read('calls').split('\n').filter(Boolean),
      summary: read('summary'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

Then(
  'the pull request publisher with {string} calls {string} and links a {string} pull request',
  (trial: string, calls: string, state: string) => {
    const run = deliver(trial);
    assert.equal(run.status, 0, run.output);
    assert.deepEqual(run.calls, calls === 'new' ? NEW : REUSED);
    assert.equal(
      run.summary,
      `[Pull request #8](https://github.com/cdeust/architect-os/pull/8) at ${HEAD}, ${state}.\n`,
    );
  },
);

Then(
  'the pull request publisher with {string} is refused with {string} after {string}',
  (trial: string, refusal: string, last: string) => {
    const run = deliver(trial);
    assert.equal(run.status, 1, run.output);
    assert.ok(run.output.includes(`::error title=Pull request delivery::${refusal}\n`), run.output);
    const made = last === 'none' ? [] : last.split(', ');
    assert.deepEqual(run.calls, made);
    assert.equal(run.summary, '');
  },
);

Then(
  'the pull request publisher without an answer at {string} says so, and not when GitHub refuses',
  (call: string) => {
    const said = ['HTTP 502', 'HTTP 404'].map((status) => {
      const run = deliver(`${status} at ${call}`);
      assert.deepEqual([run.status, run.calls.at(-1), run.summary], [1, call, ''], run.output);
      return run.output.includes(`${SILENCE}\n`);
    });
    assert.deepEqual(said, [true, false]);
  },
);
