import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { withInput } from '@architect-os/sandbox/child-input';
import { ROOT, Then, When, stored } from './helpers.js';

/** scripts/ci_job_retry.py, with `gh` replaced by a table: a call the table does not hold fails the run. */
const DRIVER = [
  'import json, os, sys',
  'sys.path.insert(0, os.environ["SCRIPTS"])',
  'import ci_job_retry',
  'answers = json.load(sys.stdin)',
  'def gh(args):',
  '    print("call " + " ".join(args), file=sys.stderr)',
  '    if "POST" in args:',
  '        if os.environ["REFUSED"] == "yes":',
  '            raise RuntimeError("HTTP 403")',
  '        return "{}"',
  '    return json.dumps(answers[" ".join(args)])',
  'print(ci_job_retry.retry(gh, "o/r", "41", os.environ["ATTEMPT"]))',
].join('\n');

interface Ran {
  code: number | null;
  out: string;
  posts: string[];
}

interface Job {
  id: number;
  name: string;
  conclusion: string;
  runner_name: string | null;
  steps: object[];
}

const NOTE = 'The job was not acquired by Runner of type hosted even after multiple attempts';
const step = { name: 'Checkout', conclusion: 'success' };
const linux: Job = { id: 1, name: 'gate-linux', conclusion: 'success', runner_name: 'r', steps: [step] };
const macos: Job = { id: 7, name: 'gate-macos', conclusion: 'cancelled', runner_name: '', steps: [] };
const lane: Job = { id: 9, name: 'gate-lane', conclusion: 'cancelled', runner_name: null, steps: [] };

interface Situation {
  pages: Job[][];
  /** What GitHub wrote on the macOS job, by page. */
  notes?: string[][];
  attempt?: number;
  /** The last attempt of the run, when it is not the one that ended. */
  last?: number;
  event?: 'push';
  /** The heads of the open pull requests of the run now; the commit of the run when absent. */
  heads?: string[];
  refused?: true;
}

const SITUATIONS: Record<string, Situation> = {
  'macOS had no machine': { pages: [[linux, macos]] },
  'macOS had no machine, on the second page of the jobs': {
    pages: [[linux], [macos]],
    notes: [['x'], [NOTE]],
  },
  'macOS had no machine, for the fortieth time': { pages: [[macos]], attempt: 40 },
  'macOS had no machine and a test failed on Linux': {
    pages: [[{ ...linux, conclusion: 'failure' }, macos]],
  },
  'macOS and a lane had no machine': { pages: [[macos, lane]] },
  'macOS and a lane had no machine and a test failed': {
    pages: [[{ ...linux, conclusion: 'failure' }, macos, lane]],
  },
  'macOS had no machine and the pull request has a newer commit': { pages: [[macos]], heads: ['b'] },
  'macOS had no machine and the pull request is closed': { pages: [[macos]], heads: [] },
  'macOS had no machine on a trial branch': { pages: [[macos]], heads: [], event: 'push' },
  'GitHub refuses a new attempt': { pages: [[macos]], refused: true },
  'macOS had no machine and somebody started it again': { pages: [[macos]], last: 2 },
  'a test failed on macOS': { pages: [[{ ...macos, conclusion: 'failure' }]] },
  'somebody cancelled macOS while it waited': { pages: [[macos]], notes: [['The run was canceled by @o.']] },
  'macOS was cancelled on its machine, with the words of GitHub': {
    pages: [[{ ...macos, runner_name: 'r' }]],
  },
  'macOS was cancelled after a step, with the words of GitHub': { pages: [[{ ...macos, steps: [step] }]] },
};

function run(situation: Situation, answered: boolean): Ran {
  const { pages, notes = [[NOTE]], attempt = 1, last = attempt, heads = ['a'] } = situation;
  const list = (path: string) => `--paginate --slurp repos/o/r/${path}?per_page=30`;
  const noted = notes.map((page) => page.map((message) => ({ message })));
  const answers = {
    [list(`actions/runs/41/attempts/${attempt}/jobs`)]: pages.map((jobs) => ({ jobs })),
    [list('check-runs/7/annotations')]: noted,
    [list('check-runs/9/annotations')]: noted,
    'repos/o/r/actions/runs/41': {
      run_attempt: last,
      event: situation.event ?? 'pull_request',
      head_sha: 'a',
      pull_requests: heads.map((sha) => ({ head: { sha } })),
    },
  };
  const ended = withInput(JSON.stringify(answered ? answers : {}), (stdin) =>
    spawnSync('python3', ['-c', DRIVER], {
      encoding: 'utf8',
      stdio: [stdin],
      env: {
        PATH: process.env['PATH'] ?? '',
        SCRIPTS: join(ROOT, 'scripts'),
        ATTEMPT: String(attempt),
        REFUSED: situation.refused ? 'yes' : 'no',
        PYTHONDONTWRITEBYTECODE: '1',
      },
    }),
  );
  const posts = [...ended.stderr.matchAll(/^call (\S+) --method POST$/gm)].map((call) => call[1] ?? '');
  return { code: ended.status, out: ended.stdout.trim(), posts };
}

When('the job retry reads the end of a gate where {string}', function (name: string) {
  const answered = name !== 'GitHub does not answer';
  const situation = answered ? SITUATIONS[name] : { pages: [[macos]] };
  assert.ok(situation !== undefined, `no situation named "${name}"`);
  this.state['job retry'] = run(situation, answered);
});

Then('the job retry asks GitHub for {string} and says {string}', function (request: string, said: string) {
  assert.deepEqual(stored<Ran>(this, 'job retry'), {
    code: 0,
    out: said,
    posts: request === '' ? [] : [request],
  });
});

Then('the job retry fails and has asked GitHub for nothing', function () {
  assert.deepEqual(stored<Ran>(this, 'job retry'), { code: 1, out: '', posts: [] });
});

Then('the job retry fails after its request {string}', function (request: string) {
  assert.deepEqual(stored<Ran>(this, 'job retry'), { code: 1, out: '', posts: [request] });
});

const WORKFLOWS = join(ROOT, '.github/workflows');
interface Workflow {
  name: string;
  on: Record<string, unknown>;
  permissions: unknown;
  jobs: Record<
    string,
    {
      if?: string;
      uses?: string;
      'runs-on'?: string;
      strategy?: unknown;
      permissions?: unknown;
      steps?: { run?: string; with?: Record<string, unknown>; env?: Record<string, string> }[];
    }
  >;
}

/** The names of the workflows an event starts that ask for a macOS machine, themselves or through a file they call. */
function needMacos(): string[] {
  const files = new Map(
    readdirSync(WORKFLOWS).map((file) => [
      file,
      parse(readFileSync(join(WORKFLOWS, file), 'utf8')) as Workflow,
    ]),
  );
  const needs = (workflow: Workflow | undefined): boolean =>
    Object.values(workflow?.jobs ?? {}).some(
      (job) =>
        JSON.stringify([job['runs-on'], job.strategy]).includes('macos') ||
        (job.uses !== undefined && needs(files.get(/([^/@]+\.yml)(@|$)/.exec(job.uses)?.[1] ?? ''))),
    );
  return [...files.values()]
    .filter((workflow) => ('pull_request' in workflow.on || 'push' in workflow.on) && needs(workflow))
    .map((workflow) => workflow.name)
    .sort();
}

function assertJobRetry(text: string): void {
  const doc = parse(text) as Workflow;
  assert.deepEqual(doc.on, { workflow_run: { workflows: needMacos(), types: ['completed'] } });
  assert.deepEqual(doc.permissions, {});
  assert.deepEqual(Object.keys(doc.jobs), ['retry']);
  const job = doc.jobs['retry'];
  assert.deepEqual(job?.permissions, { contents: 'read', actions: 'write', checks: 'read' });
  assert.equal(
    job?.if,
    "github.event.workflow_run.conclusion != 'success' && (github.event.workflow_run.event != 'pull_request' " +
      '|| github.event.workflow_run.pull_requests[0].head.sha == github.event.workflow_run.head_sha)',
  );
  assert.ok(!text.includes('secrets.'));
  assert.equal(job?.steps?.length, 2);
  assert.equal(job?.steps?.[0]?.with?.['ref'], '${{ job.workflow_sha }}');
  assert.equal(job?.steps?.[1]?.run, 'python3 -I scripts/ci_job_retry.py');
  assert.deepEqual(job?.steps?.[1]?.env, {
    GH_TOKEN: '${{ github.token }}',
    GH_REPO: '${{ github.repository }}',
    RUN_ID: '${{ github.event.workflow_run.id }}',
    RUN_ATTEMPT: '${{ github.event.workflow_run.run_attempt }}',
  });
}

const committed = () => readFileSync(join(WORKFLOWS, 'job-retry.yml'), 'utf8');

Then('the job retry workflow satisfies its rules', function () {
  assertJobRetry(committed());
});

const FAULTS: Record<string, (yaml: string) => string> = {
  'that forgets a workflow which needs macOS': (yaml) => yaml.replace('[MCP pair, ', '['),
  'started by a pull request too': (yaml) => yaml.replace('on:\n', 'on:\n  pull_request_target:\n'),
  'with a write permission on the contents': (yaml) => yaml.replace('contents: read', 'contents: write'),
  'with a secret': (yaml) => yaml.replace('github.token', 'secrets.PAT'),
  'that names its own attempt': (yaml) =>
    yaml.replace('github.event.workflow_run.run_attempt', 'github.run_attempt'),
  'that names its own run': (yaml) => yaml.replace('github.event.workflow_run.id', 'github.run_id'),
  'running the script of the commit of the run': (yaml) =>
    yaml.replace('ref: ${{ job.workflow_sha }}', () => 'ref: ${{ github.event.workflow_run.head_sha }}'),
  'starting again what a pull request left behind': (yaml) =>
    yaml.replace(/\n {6}&& \(github[^\n]*\n[^\n]*head_sha\)/, ''),
};

Then('a copy of the job retry workflow {string} is refused', function (fault: string) {
  const breakIt = FAULTS[fault];
  assert.ok(breakIt !== undefined, `no fault named "${fault}"`);
  const broken = breakIt(committed());
  assert.notEqual(broken, committed());
  assert.throws(() => {
    assertJobRetry(broken);
  }, assert.AssertionError);
});
