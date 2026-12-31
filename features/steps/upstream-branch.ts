// Steps of features/integration/upstream-branch.feature: the commands of the three jobs of upstream-branch.yml, with the
// values the workflow passes from one to the next.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { build, runCommand, scene, TOKEN } from '../../tools/deliver/features/steps/upstream-command.js';
import type { DeliverWorld } from '../../tools/deliver/features/steps/support.js';
import { real } from '../../tools/deliver/features/steps/upstream-history.js';
import { InMemoryForge, InMemoryPublisher } from '../../tools/loop/src/infrastructure/in-memory-forge.js';
import { runLoop } from '../../tools/loop/src/main.js';
import { Given, ROOT, stored, Then, When } from './helpers.js';

const [OPERATOR, STRANGER, HEAD] = [1, 2, 'e'.repeat(40)];

interface Job {
  outputs?: Record<string, string>;
  steps: { env?: Record<string, string>; run?: string }[];
}
type Outputs = Record<string, string>;

interface Played {
  jobs: string[];
  decision: Record<string, unknown>;
}

/** The forge as the merge left it: the default branch of the target is at the merge of the pull request 7. */
function forge(world: DeliverWorld): InMemoryForge {
  const { hashOf } = build(world);
  const [before, after] = [hashOf('before'), hashOf('after')];
  const path = '.aos/target.json';
  const files = { [path]: Buffer.from(JSON.stringify(scene(world).description)) };
  const actor = world.state['mergedBy'] as number;
  const pull = { number: 7, headRef: 'deliver/step', headRepository: 'operator/project', headSha: HEAD };
  return new InMemoryForge({
    refs: { aos: after },
    commits: {
      [before]: { parents: [], paths: [path], tree: [path], files },
      [after]: { parents: [before], paths: ['src/fix.ts'], tree: [path, 'src/fix.ts'], files },
    },
    pulls: [{ ...pull, open: false, mergeCommit: after, baseRef: 'aos', mergedBy: actor }],
    reviews: { 7: [{ reviewer: OPERATOR, state: 'APPROVED', commit: HEAD }] },
    pullFiles: { 7: ['src/fix.ts'] },
    activity: { aos: [{ at: 1, type: 'pr_merge', before, after, actor }] },
  });
}

/** What a step wrote in `GITHUB_OUTPUT`, under the names its job gives to the others. */
function outputsOf(job: Job, written: string): Outputs {
  const lines = written
    .trimEnd()
    .split('\n')
    .map((line) => line.split('=') as [string, string]);
  const step = Object.fromEntries(lines);
  const given = Object.entries(job.outputs!);
  return Object.fromEntries(given.map(([name, from]) => [name, step[from.split(/[. }]+/).at(-2)!] ?? '']));
}

/** The words the last step of a job gives to the command, with the outputs of the jobs before it. */
function wordsOf(job: Job, before: Readonly<Record<string, Outputs>>): string {
  const { env, run } = job.steps.at(-1)!;
  const words = /deliver -- --upstream (.+)\n/.exec(run!)![1]!;
  return words.replace(/"\$(\w+)"/g, (_, name: string) => {
    const [, from, output] = /^\$\{\{ needs\.(\w+)\.outputs\.(\w+) \}\}$/.exec(env![name]!)!;
    return before[from!]![output!]!;
  });
}

Given(
  /^(a declared operator approved and|an undeclared account) merged the pull request 7 of that Build(?:, approved by an operator)?$/,
  function (who: string) {
    this.state['mergedBy'] = who.startsWith('a declared') ? OPERATOR : STRANGER;
  },
);

When('the jobs of upstream-branch.yml run on this push', async function () {
  const text = readFileSync(join(ROOT, '.github/workflows/upstream-branch.yml'), 'utf8');
  const { jobs } = parse(text) as { jobs: Record<'decide' | 'check' | 'push', Job> };
  const played: Played = { jobs: ['decide'], decision: {} };
  this.state['played'] = played;
  const s = scene(this);
  const reader = forge(this);
  let written = '';
  const code = await runLoop({
    argv: ['merged-build'],
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/aos',
      GITHUB_SHA: build(this).hashOf('after'),
      GITHUB_REPOSITORY: 'operator/project',
      GITHUB_TOKEN: TOKEN,
      GITHUB_API_URL: 'https://api.invalid',
      GITHUB_OUTPUT: '/run/outputs',
    },
    readText: (path) => assert.fail(`${path} is read`),
    appendText: (_path, line) => void (written += line),
    stdout: { write: (line) => (played.decision = JSON.parse(line) as Played['decision']) },
    stderr: { write: (line) => assert.fail(line) },
    forge: () => ({ reader, publisher: new InMemoryPublisher() }),
  });
  assert.equal(code, 0);
  const decide = outputsOf(jobs.decide, written);
  if (decide['step_name'] === '') return;
  played.jobs.push('check');
  await runCommand(this, wordsOf(jobs.check, { decide }), undefined);
  if (s.code !== 0) return;
  const check = outputsOf(jobs.check, s.outputs);
  played.jobs.push('push');
  await runCommand(this, wordsOf(jobs.push, { decide, check }), 'GH_TOKEN');
  assert.equal(s.code, 0, s.stderr);
});

Then('the jobs {string} ran, and the decision named the Build', function (jobs: string) {
  const { hashOf } = real(this);
  const decision = { step: 'step', before: hashOf('before'), after: hashOf('after'), pull: 7 };
  assert.deepEqual(this.state['played'], { jobs: jobs.split(', '), decision });
});

Then('the jobs {string} ran, and the decision was {string}', function (jobs: string, nothing: string) {
  assert.deepEqual(this.state['played'], { jobs: jobs.split(', '), decision: { nothing } });
  assert.deepEqual(scene(this).played, []);
});

Then(
  'the jobs {string} ran, and the last one refused with {string}',
  function (jobs: string, refusal: string) {
    assert.deepEqual(stored<Played>(this, 'played').jobs, jobs.split(', '));
    const { code, stderr } = scene(this);
    assert.equal(code, 1);
    assert.ok(stderr.endsWith(`\nstopped: ${refusal}\n`), stderr);
  },
);
