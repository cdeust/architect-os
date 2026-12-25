import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { type ProgramDependencies, runProgram } from '../../src/main.js';
import { RestForge } from '../../src/infrastructure/rest-forge.js';
import { decide } from './fixtures.js';
import { BOT, type Issue, IssuesGitHub, REPOSITORY, at, issueOf } from './issues-github.js';
import { Given, Then, When, cell, kept, type ProgramsWorld } from './support.js';

/** What a job after the merge did: its end, its lines, and what it wrote as its outputs. */
export interface AfterMerge {
  code: number;
  stdout: string[];
  stderr: string[];
  outputs: string;
}

/** Runs one of the two programs over a GitHub that holds issues and runs, through the client of its API. */
export async function runAfterMerge(
  program: 'test' | 'close',
  gitHub: IssuesGitHub,
  environment: ProgramDependencies['environment'],
): Promise<AfterMerge> {
  const ran: AfterMerge = { code: -1, stdout: [], stderr: [], outputs: '' };
  gitHub.start();
  const nothing = (what: string) => (): never => assert.fail(`a job after the merge ${what}`);
  ran.code = await runProgram({
    operands: [program],
    environment: {
      GH_TOKEN: 'job-token',
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_OUTPUT: '/runner/output',
      ...environment,
    },
    forge: (token) => {
      assert.equal(token, 'job-token');
      return new RestForge(token, gitHub.fetch, decide);
    },
    verifier: { verify: nothing('verifies nothing') },
    decide,
    read: nothing('reads no file'),
    append: (path, text) => {
      assert.equal(path, '/runner/output');
      ran.outputs += text;
    },
    stdout: (line) => ran.stdout.push(line),
    stderr: (line) => ran.stderr.push(line),
    clock: nothing('does not read the time'),
    wait: nothing('does not wait'),
  });
  assert.deepEqual(gitHub.unknown, [], 'GitHub does not know this call');
  return ran;
}

const gitHubOf = (world: ProgramsWorld): IssuesGitHub => kept<IssuesGitHub>(world, 'github');
const ranOf = (world: ProgramsWorld): AfterMerge => kept<AfterMerge>(world, 'ran');

const by = (login: string | null, body: string, seconds: number): Issue['comments'][number] => ({
  login,
  body,
  created_at: at(seconds),
});
const reopened = (seconds: number): Issue['events'][number] => ({
  event: 'reopened',
  created_at: at(seconds),
});
const others = (count: number): string[] =>
  Array.from({ length: count }, (_, rank) => `area-${String(rank).padStart(3, '0')}`);
const CLOSED_BY_BOT = { state: 'closed', closed_at: at(30), closed_by: BOT } as const;

/** What an issue is when the job reads it, by the words of a scenario. */
const ISSUES: Readonly<Record<string, Partial<Issue>>> = {
  open: {},
  'open, with a hundred labels': { labels: others(100) },
  'open, with a hundred and one labels': { labels: others(101) },
  'an incident': { labels: ['gate', 'incident'] },
  'an incident under a hundred other labels': { labels: [...others(100), 'incident'] },
  'that of another repository': { repository: 'o/another' },
  'closed by a person': { state: 'closed', closed_at: at(30), closed_by: 'o' },
  'closed by an account that is gone': { state: 'closed', closed_at: at(30), closed_by: null },
  'closed by this account, which said why': {
    ...CLOSED_BY_BOT,
    comments: [by(BOT, 'Closed by #6, merged by the resolver.', 30)],
  },
  'closed by this account, which said why under a hundred comments': {
    ...CLOSED_BY_BOT,
    comments: [
      ...Array.from({ length: 100 }, () => by('o', 'Thanks.', 31)),
      by(BOT, 'Closed by #6, merged by the resolver.', 32),
    ],
  },
  'closed by this account, which said nothing': CLOSED_BY_BOT,
  'closed by this account, which said another thing': {
    ...CLOSED_BY_BOT,
    comments: [by(BOT, 'Not Closed by #6.', 31)],
  },
  'closed by this account, whose words somebody else wrote': {
    ...CLOSED_BY_BOT,
    comments: [by('o', 'Closed by #7, merged by the resolver.', 31), by(null, 'Closed by #7,', 32)],
  },
  'closed by this account, which said why of an earlier time alone': {
    ...CLOSED_BY_BOT,
    comments: [by(BOT, 'Closed by #6, merged by the resolver.', 29)],
  },
  'opened again before the merge': { events: [reopened(-1)] },
  'opened again at the second of the merge': { events: [reopened(0)] },
  'opened again after the merge': { events: [reopened(40)] },
  'opened again after the merge and a hundred events': {
    events: [...Array.from({ length: 100 }, () => ({ event: 'labeled', created_at: at(20) })), reopened(40)],
  },
  'labeled after the merge': { events: [{ event: 'labeled', created_at: at(40) }] },
};

Given(
  /^the resolver merged #7, which names the issue 12, (.+)$/,
  function (this: ProgramsWorld, what: string) {
    const issue = ISSUES[what];
    assert.ok(issue !== undefined, `no issue is ${what}`);
    const gitHub = new IssuesGitHub();
    gitHub.merge(7, [issueOf(12, structuredClone(issue))]);
    this.state['github'] = gitHub;
  },
);
Given(
  'the resolver merged #7, which names the issues 12 and 13, and #8, which names 14',
  function (this: ProgramsWorld) {
    const gitHub = new IssuesGitHub();
    gitHub.merge(7, [issueOf(12), issueOf(13)]);
    gitHub.merge(8, [issueOf(14)]);
    this.state['github'] = gitHub;
  },
);
Given('{string} merged #7, which names the issue 12', function (this: ProgramsWorld, login: string) {
  const gitHub = new IssuesGitHub();
  gitHub.merge(7, [issueOf(12)], { mergedBy: login });
  this.state['github'] = gitHub;
});
Given('GitHub does not say yet that #7 is merged', function (this: ProgramsWorld) {
  const { pulls } = gitHubOf(this);
  pulls.get(7)!.merged = false;
  // An answer that is whole: only what it says is of before.
  gitHubOf(this).spoil = ({ pull }) =>
    Object.assign(pull, { mergedAt: 'none', mergedBy: { login: 'nobody' } });
});
Given('GitHub leaves out who merged #7', function (this: ProgramsWorld) {
  gitHubOf(this).spoil = ({ pull }) => (pull['mergedBy'] = null);
});
Given('GitHub does not know #7', function (this: ProgramsWorld) {
  gitHubOf(this).pulls.delete(7);
});
Given(
  /^GitHub answers "(.+)" with (\d+)( once, though it does it| once|)$/,
  function (this: ProgramsWorld, call: string, status: string, how: string) {
    gitHubOf(this).failing.set(call, {
      status: Number(status),
      once: how !== '',
      done: how.endsWith('does it'),
    });
  },
);

When('the job that closes the issues runs for {string}', async function (this: ProgramsWorld, given: string) {
  this.state['ran'] = await runAfterMerge('close', gitHubOf(this), { PR_NUMBERS: cell(given) });
});
When('the job that tests the merges runs for {string}', async function (this: ProgramsWorld, given: string) {
  this.state['ran'] = await runAfterMerge('test', gitHubOf(this), { TESTED_SHAS: shas(cell(given)) });
});
When('it runs again for {string}', async function (this: ProgramsWorld, given: string) {
  this.state['ran'] = await runAfterMerge('close', gitHubOf(this), { PR_NUMBERS: given });
});

Then('the job ends well, saying:', function (this: ProgramsWorld, lines: DataTable) {
  const wanted = lines.raw().map(([line]) => shas(line!));
  assert.deepEqual(ranOf(this), { code: 0, stdout: wanted, stderr: [], outputs: '' });
});
Then('the job is lost with {string}', function (this: ProgramsWorld, error: string) {
  const { code, stderr, outputs } = ranOf(this);
  assert.deepEqual([code, stderr, outputs], [1, [shas(error)], '']);
});
Then('the job refuses with {string}', function (this: ProgramsWorld, error: string) {
  const { code, stderr, outputs } = ranOf(this);
  assert.deepEqual([code, stderr, outputs], [1, [shas(error)], 'settled=true\n']);
});
Then('GitHub was asked, in this order:', function (this: ProgramsWorld, table: DataTable) {
  assert.deepEqual(
    gitHubOf(this).calls,
    table.raw().map(([line]) => line),
  );
});
Then('GitHub was asked to write nothing', function (this: ProgramsWorld) {
  assert.deepEqual(gitHubOf(this).writes, []);
});
Then('GitHub was asked to write, in this order:', function (this: ProgramsWorld, table: DataTable) {
  assert.deepEqual(
    gitHubOf(this).writes,
    table.raw().map(([line]) => shas(line!)),
  );
});
Then(
  'the issue 12 is closed, and said once to be, by {string}',
  function (this: ProgramsWorld, words: string) {
    const { state, comments } = gitHubOf(this).issues.get(12)!;
    assert.equal(state, 'closed');
    assert.deepEqual(
      comments.map(({ login, body }) => [login, body]),
      [[BOT, words]],
    );
  },
);

/** The commits of a scenario, each by its letter: `<a>` is forty of them. */
const shas = (text: string): string =>
  text.replaceAll(/<([a-f])>/g, (_, letter: string) => letter.repeat(40));
/** The title of a gate that was asked for a commit of main that is in no scenario. */
const OF_ANOTHER = `gate of ${'9'.repeat(40)}`;
Given(
  'the push entry of the gate {string} on the commit {string}',
  function (this: ProgramsWorld, how: string, commit: string) {
    const gitHub = (this.state['github'] ??= new IssuesGitHub()) as IssuesGitHub;
    const RUNS: Record<string, object[]> = {
      'has no run': [],
      runs: [{ status: 'in_progress', conclusion: null }],
      'succeeded, under a hundred runs of nothing': [
        ...Array.from({ length: 100 }, () => ({ event: 'schedule' })),
        { status: 'completed', conclusion: 'success' },
      ],
      failed: [{ status: 'completed', conclusion: 'failure' }],
      'was asked for another commit, and refused it': [
        { status: 'completed', conclusion: 'failure', display_title: OF_ANOTHER },
      ],
      'was asked for another commit, and runs': [
        { status: 'in_progress', conclusion: null, display_title: OF_ANOTHER },
      ],
      'succeeded on another branch': [{ status: 'completed', conclusion: 'success', head_branch: 'x' }],
    };
    const runs = RUNS[how];
    assert.ok(runs !== undefined, `no run of the gate that ${how}`);
    for (const run of runs)
      gitHub.runs.push({
        event: 'workflow_dispatch',
        display_title: `gate of ${shas(commit)}`,
        path: '.github/workflows/gate-push.yml',
        head_branch: 'main',
        head_sha: shas(commit),
        ...run,
      });
  },
);
