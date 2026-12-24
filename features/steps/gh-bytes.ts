/**
 * Steps of gh-bytes.feature: the programs of the reviews, each run with a `gh` that writes the bytes of the
 * scenario and ends with its code. Nothing here reaches GitHub.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then, When, stored } from './helpers.js';
import { answersOf } from './model-answer.js';

/** No text in UTF-8 holds this byte. */
const NO_TEXT = Buffer.from([0xff]);
const HEAD = 'a'.repeat(40);

interface Gh {
  out?: Buffer;
  err?: Buffer;
  code?: number;
}
interface Ran {
  code: number | null;
  out: string;
  err: string;
  output: string;
  summary: string;
}

/** Runs python with a `gh` of the scenario first on its PATH, and the files of a job of GitHub. */
function python(
  world: ArchitectWorld,
  { out = Buffer.alloc(0), err = Buffer.alloc(0), code = 0 }: Gh,
  args: string[],
  env: Record<string, string>,
): Ran {
  const root = mkdtempSync(join(tmpdir(), 'aos-gh-bytes-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const file = (name: string): string => join(root, name);
  writeFileSync(file('out'), out);
  writeFileSync(file('err'), err);
  writeFileSync(file('gh'), `#!/bin/sh\ncat "${file('out')}"\ncat "${file('err')}" >&2\nexit ${code}\n`);
  chmodSync(file('gh'), 0o755);
  for (const name of ['output', 'summary']) writeFileSync(file(name), '');
  const run = spawnSync('python3', args, {
    encoding: 'utf8',
    env: {
      PATH: `${root}:${process.env['PATH'] ?? ''}`,
      PYTHONDONTWRITEBYTECODE: '1',
      GH_TOKEN: 'a-token-of-nobody',
      GITHUB_REPOSITORY: 'o/r',
      PR: '7',
      RUNNER_TEMP: root,
      GITHUB_OUTPUT: file('output'),
      GITHUB_STEP_SUMMARY: file('summary'),
      ...env,
    },
  });
  const read = (name: string): string => readFileSync(file(name), 'utf8');
  return {
    code: run.status,
    out: run.stdout,
    err: run.stderr,
    output: read('output'),
    summary: read('summary'),
  };
}

When(
  'the budget of a review asks a gh that fails with a byte that is no text in its message',
  function () {
    const gh = { err: Buffer.concat([Buffer.from('HTTP 502 '), NO_TEXT]), code: 4 };
    // What review-budget.ts reads of a budget that stopped.
    this.state['failed-budget'] = python(this, gh, ['-I', join(ROOT, 'scripts/ci_review_budget.py')], {
      REVIEW_FILE: 'claude-review.yml',
      GH_REPO: 'o/r',
      HEAD_SHA: HEAD,
      RUN_ID: '99',
    });
  },
);

/** The one call of `gh` that the budget and the retry of the reviews share, its answer written as JSON. */
const READER = [
  'import json, os, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_review_runs',
  'print(json.dumps(ci_review_runs.gh_api(["repos/o/r"])))',
].join('\n');
When(
  'the reader of the review runs asks a gh that answers {string}, a byte that is no text and {string}',
  function (before: string, after: string) {
    const out = Buffer.concat([Buffer.from(before), NO_TEXT, Buffer.from(after)]);
    this.state['bytes of gh'] = python(this, { out }, ['-c', READER], { SCRIPTS: join(ROOT, 'scripts') });
  },
);
Then('it reads {string}, the replacement character and {string}', function (before: string, after: string) {
  const { code, out, err } = stored<Ran>(this, 'bytes of gh');
  assert.equal(code, 0, err);
  assert.equal(JSON.parse(out), `${before}\uFFFD${after}`);
});

When(
  'the publisher of the security review posts with a gh that writes a byte that is no text and ends with {int}',
  function (code: number) {
    const publisher = join(ROOT, '.github/claude-security-review/publish.py');
    const gh = { out: NO_TEXT, err: NO_TEXT, code };
    this.state['bytes of gh'] = python(this, gh, ['-I', publisher, 'post'], {
      RUN_URL: '',
      ...answersOf(this, JSON.stringify({ findings: [] })),
    });
  },
);
Then('the publisher ends with {int}, and the job summary says {string}', function (end: number, said: string) {
  const { code, err, summary } = stored<Ran>(this, 'bytes of gh');
  assert.deepEqual({ code, err, summary }, { code: end, err: '', summary: said === '' ? '' : `${said}\n` });
});

const CODEX = { login: 'chatgpt-codex-connector[bot]', type: 'Bot', id: 199175422 };
When(
  'the receipt of a review asks a gh that gives one review of Codex and a warning with a byte that is no text',
  function () {
    const gh = { out: Buffer.from(JSON.stringify([[{ user: CODEX, commit_id: HEAD }]])), err: NO_TEXT };
    const approval = { verdict: 'approve', summary: 'Read.', blockers: [], notes: [] };
    const receipt = join(ROOT, '.github/claude-review/receipt.py');
    this.state['bytes of gh'] = python(this, gh, ['-I', receipt, 'fields'], {
      ...answersOf(this, JSON.stringify(approval)),
      INPUT_COMPLETE: 'true',
      INPUT_CUT: '',
      VERDICT: 'approve',
      HEAD_SHA: HEAD,
    });
  },
);
Then('the receipt counts {string} review of Codex', function (count: string) {
  const { code, err, output } = stored<Ran>(this, 'bytes of gh');
  const counted = `blockers=0\nnotes=0\ncodex=${count}\n`;
  assert.deepEqual({ code, err, output }, { code: 0, err: '', output: counted });
});
