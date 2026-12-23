import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When } from './helpers.js';

/**
 * scripts/ci_claude_retry.py against a GitHub in memory: it lists the runs by branch, conclusion and period, at most
 * 1,000 for one search as GitHub does, and a job run again is one more attempt that starts at the time of the sweep.
 */
const DRIVER = `
import json, os, re, sys
from datetime import datetime, timedelta
from urllib.parse import parse_qs
sys.path.insert(0, os.environ["SCRIPTS"])
import ci_claude_retry as retry

with open(os.environ["HUB"], encoding="utf-8") as held:
    hub = json.load(held)
calls, reran, waits = [], [], []

def gh(args):
    calls.append(args[0])
    path, _, asked = args[0].partition("?")
    query = {name: values[0] for name, values in parse_qs(asked).items()}
    path = path.removeprefix("repos/o/r/")
    if path.endswith("rerun-failed-jobs"):
        run = int(path.split("/")[2])
        if run in hub["refused"]:
            raise retry.subprocess.CalledProcessError(1, "gh")
        reran.append(run)
        return ""
    if path.startswith("statuses/"):
        fields = dict(part.split("=", 1) for part in args if "=" in part)
        waits.append([path.split("/")[1], fields["state"], fields["description"]])
        return ""
    if path.endswith("/status"):
        return "".join(json.dumps({"state": state}) for state in hub["waits"].get(path.split("/")[1], []))
    if path.endswith("claude-retry.yml/runs"):
        return json.dumps({"created_at": hub["last"]}) if hub["last"] else ""
    if path.endswith("/runs"):
        file = path.split("/")[2] if "workflows" in path else None
        since, until = query["created"].split("..")
        found = [
            run for run in hub["runs"]
            if run["conclusion"] == query["status"] and since <= run["created_at"] <= until
            and (file is None or run["path"].endswith("/" + file))
        ]
        if args[-1] == ".total_count":
            return str(len(found))
        return "\\n".join(json.dumps(run) for run in found[:1000])
    if path.endswith("/jobs"):
        run = int(path.split("/")[2])
        return "\\n".join(json.dumps({"id": run * 10 + place}) for place in range(len(hub["words"][str(run)])))
    if path.endswith("/annotations"):
        job = int(path.split("/")[1])
        title, word = hub["words"][str(job // 10)][job % 10]
        return json.dumps({"title": title, "message": word})
    if path.endswith("/pulls"):
        return "\\n".join(json.dumps(pull) for pull in hub["pulls"].get(path.split("/")[1], []))
    raise SystemExit("no answer for " + args[0])

def swept():
    calls.clear(), reran.clear(), waits.clear()
    return list(retry.sweep(gh, "o/r", datetime.fromisoformat(hub["now"])))

def hourly(limit):
    """The hours of the sweeps that run the first run again: a try before the limit ends finds it in two minutes."""
    run, hours = hub["runs"][0], []
    start = datetime.fromisoformat(run["created_at"])
    for hour in range(24 * 30):
        now = start + timedelta(hours=hour, minutes=17)
        hub["now"], hub["last"] = retry.written(now), retry.written(now - timedelta(hours=1))
        swept()
        if reran:
            hours.append(hour)
            run["run_attempt"] += 1
            run["updated_at"] = retry.written(now + timedelta(minutes=2))
            if hour >= limit:
                break
    return hours

if "limit" in hub:
    print(json.dumps(hourly(hub["limit"])))
else:
    lines = swept()
    print(json.dumps({"lines": lines, "calls": calls, "reran": reran, "waits": waits}))
`;

interface Run {
  id: number;
  path: string;
  event: string;
  head_repository: string;
  head_branch: string;
  conclusion: string;
  run_attempt: number;
  created_at: string;
  updated_at: string;
  display_title: string;
}
interface Hub {
  now: string;
  last: string;
  runs: Run[];
  /** By run: the title and the message of the annotation of each failed job. */
  words: Record<string, [string, string][]>;
  pulls: Record<string, object[]>;
  waits: Record<string, string[]>;
  refused: number[];
}
interface Swept {
  lines: [boolean, string][];
  calls: string[];
  reran: number[];
  waits: [string, string, string][];
}

const DAY = '2026-12-20T';
const HEAD = 'a'.repeat(40);
const FAILURE = 'Claude session failure';
const hubOf = (world: ArchitectWorld) => world.state['hub'] as Hub;
const sweptOf = (world: ArchitectWorld) => world.state['swept'] as Swept;

const runOf = (id: number, changed: Partial<Run> = {}): Run => ({
  id,
  path: '.github/workflows/oncall.yml',
  event: 'workflow_run',
  head_repository: 'o/r',
  head_branch: 'main',
  conclusion: 'failure',
  run_attempt: 1,
  created_at: DAY + '00:00:00Z',
  updated_at: DAY + '01:00:00Z',
  display_title: 'Claude on call',
  ...changed,
});
const pullOf = (changed: object = {}) => ({
  number: 7,
  state: 'open',
  draft: false,
  created_at: DAY + '00:00:00Z',
  head: HEAD,
  branch: 'feature',
  repo: 'o/r',
  base: 'main',
  base_repo: 'o/r',
  author: 'owner',
  author_id: 1,
  author_type: 'User',
  association: 'OWNER',
  ...changed,
});

/** What the driver prints: one sweep, or the hours of the sweeps that ran it again when the hub has a limit. */
function drive(hub: Hub & { limit?: number }): unknown {
  // A file: the runs of a month are longer than a variable of the environment may be.
  const folder = mkdtempSync(join(tmpdir(), 'aos-claude-retry-'));
  try {
    writeFileSync(join(folder, 'hub.json'), JSON.stringify(hub));
    const run = spawnSync('python3', ['-c', DRIVER], {
      encoding: 'utf8',
      maxBuffer: Infinity,
      env: {
        PATH: process.env['PATH'] ?? '',
        SCRIPTS: join(ROOT, 'scripts'),
        HUB: join(folder, 'hub.json'),
        PYTHONDONTWRITEBYTECODE: '1',
      },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

Given(
  'a run of {string} created at {string} whose attempt {int} failed at {string}, saying {string}',
  function (
    this: ArchitectWorld,
    file: string,
    created: string,
    attempt: number,
    ended: string,
    word: string,
  ) {
    const run = runOf(41, {
      path: `.github/workflows/${file}`,
      run_attempt: attempt,
      created_at: created,
      updated_at: ended,
      display_title: file === 'claude-review.yml' ? `PR Review feature ${HEAD}` : 'a title',
    });
    this.state['hub'] = {
      now: '',
      last: '',
      runs: [run],
      words: { 41: [[FAILURE, word]] },
      pulls: { [HEAD]: [pullOf()] },
      waits: {},
      refused: [],
    } satisfies Hub;
  },
);

const CHANGES: Record<string, (hub: Hub) => void> = {
  'the note has another title': ({ words }) => (words['41'] = [['Another note', 'RATE_LIMIT']]),
  'another failed job says it': ({ words }) => (words['41'] = [['Another note', 'x'], ...words['41']!]),
  'the run is of the main branch of a fork': ({ runs }) =>
    Object.assign(runs[0]!, { head_repository: 'fork/r', event: 'pull_request' }),
  'the run is of another branch': ({ runs }) => (runs[0]!.head_branch = 'feature'),
  'its pull request is a draft': ({ pulls }) => (pulls[HEAD] = [pullOf({ draft: true })]),
  'its pull request is closed': ({ pulls }) => (pulls[HEAD] = [pullOf({ state: 'closed' })]),
  'its pull request has another head': ({ pulls }) => (pulls[HEAD] = []),
  'its pull request comes from a fork': ({ pulls }) => (pulls[HEAD] = [pullOf({ repo: 'fork/r' })]),
  'it succeeded, its wait written': (hub) => {
    hub.runs[0]!.conclusion = 'success';
    hub.waits[HEAD] = ['pending'];
  },
  'it succeeded, no wait written': ({ runs }) => (runs[0]!.conclusion = 'success'),
};
Given(/^(.*), for that run$/, function (this: ArchitectWorld, change: string) {
  CHANGES[change]!(hubOf(this));
});

When(
  'the retry sweeps at {string}, the last sweep having run at {string}',
  function (this: ArchitectWorld, now: string, last: string) {
    const hub = hubOf(this);
    Object.assign(hub, { now, last });
    this.state['swept'] = drive(hub);
  },
);
Then(
  'it runs {string} again, and the pull request reads {string}',
  function (this: ArchitectWorld, runs: string, wait: string) {
    const { reran, waits } = sweptOf(this);
    assert.equal(reran.join(' '), runs);
    assert.deepEqual(
      waits.map(([head, state, text]) => [head, `${state}: ${text}`]),
      wait === '' ? [] : [[HEAD, wait]],
    );
  },
);

Then(
  'swept every hour, a limit that lasts {int} hours is met by the attempts that start at the hours {string}',
  function (this: ArchitectWorld, limit: number, hours: string) {
    assert.equal((drive({ ...hubOf(this), limit }) as number[]).join(' '), hours);
  },
);

Given(
  '{int} runs of the month that failed for another reason',
  function (this: ArchitectWorld, count: number) {
    const step = Math.floor((25 * 24 * 3600) / count);
    const runs = Array.from({ length: count }, (_, index) => {
      const created_at = new Date(Date.parse('2026-11-25T00:00:00Z') + index * step * 1000);
      const updated_at = new Date(created_at.getTime() + 60_000);
      const [created, updated] = [created_at, updated_at].map(
        (time) => time.toISOString().slice(0, 19) + 'Z',
      );
      return runOf(1000 + index, { created_at: created!, updated_at: updated! });
    });
    const hub = hubOf(this);
    hub.runs.unshift(...runs);
    for (const { id } of runs) hub.words[id] = [[FAILURE, 'AUTH']];
  },
);
Then(
  'it looked into {int} runs, in fewer than {int} calls',
  function (this: ArchitectWorld, runs: number, calls: number) {
    const swept = sweptOf(this);
    assert.equal(swept.calls.filter((call) => /runs\/[0-9]+\/jobs/.test(call)).length, runs);
    assert.ok(swept.calls.length < calls, `${swept.calls.length} calls`);
  },
);

Given(
  '{int} other runs like it, the first of which GitHub refuses',
  function (this: ArchitectWorld, count: number) {
    const hub = hubOf(this);
    for (let id = 42; id < 42 + count; id++) {
      // GitHub gives a time to the second, and a repository does not start 1,000 runs in one.
      const created = new Date(Date.parse(hub.runs[0]!.created_at) + (id - 41) * 1000);
      hub.runs.push({ ...hub.runs[0]!, id, created_at: created.toISOString().slice(0, 19) + 'Z' });
      hub.words[id] = hub.words['41']!;
    }
    hub.refused = [41];
  },
);
Then('it runs {int} again and names the one it could not', function (this: ArchitectWorld, count: number) {
  const { reran, lines } = sweptOf(this);
  assert.equal(reran.length, count);
  assert.deepEqual(
    lines.filter(([done]) => !done),
    [[false, '::error title=Claude retry::run 41: CalledProcessError']],
  );
});

Then('every job that calls the model says why it failed, by the one program that names it', function () {
  const directory = join(ROOT, '.github/workflows');
  const jobs = readdirSync(directory).flatMap((file) => {
    const workflow = parse(readFileSync(join(directory, file), 'utf8')) as {
      jobs: Record<string, { steps?: { id?: string; uses?: string; if?: string; run?: string }[] }>;
    };
    return Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) => {
      const session = steps.findIndex(({ uses }) => uses?.startsWith('anthropics/claude-code-action@'));
      return session === -1
        ? []
        : [{ name: `${file} ${job}`, id: steps[session]!.id, next: steps[session + 1] }];
    });
  });
  assert.ok(jobs.length > 0);
  for (const { name, id, next } of jobs)
    assert.deepEqual(
      next,
      {
        name: 'Say why the session failed',
        if: `failure() && steps.${id}.outcome == 'failure'`,
        run: 'python3 -I .github/claude/failure.py',
      },
      name,
    );
});

/** The workflow of the retry: a schedule alone, from main, the permissions it names and no secret. */
function assertRetryWorkflow(text: string): void {
  const doc = parse(text) as {
    on: Record<string, unknown>;
    permissions: unknown;
    jobs: Record<
      string,
      { permissions?: unknown; steps: { run?: string; with?: Record<string, unknown> }[] }
    >;
  };
  assert.deepEqual(Object.keys(doc.on), ['schedule'], 'the retry runs on another event than its schedule');
  assert.deepEqual(doc.permissions, {}, 'the retry grants permissions at the level of the workflow');
  assert.deepEqual(Object.keys(doc.jobs), ['retry'], 'the retry has another job');
  assert.deepEqual(
    doc.jobs['retry']?.permissions,
    { contents: 'read', actions: 'write', checks: 'read', 'pull-requests': 'read', statuses: 'write' },
    'the retry has other permissions',
  );
  assert.ok(!text.includes('secrets.'), 'the retry uses a secret');
  const steps = doc.jobs['retry']?.steps ?? [];
  // A schedule runs from the default branch, whose last commit is the commit of the run (journal §201).
  assert.equal(
    steps[0]?.with?.['ref'],
    '${{ github.sha }}',
    'the retry runs a script that is not the one of the commit of its run',
  );
  assert.equal(steps.at(-1)?.run, 'python3 -I scripts/ci_claude_retry.py', 'the retry runs another command');
}

Then('the retry workflow runs on its schedule alone, with the permissions it names', function () {
  assertRetryWorkflow(readFileSync(join(ROOT, '.github/workflows/claude-retry.yml'), 'utf8'));
});

const RETRY_BREAKS: Record<string, (yaml: string) => string> = {
  'triggered by a pull request too': (yaml) => yaml.replace('on:\n', 'on:\n  pull_request_target:\n'),
  'with a write permission on the contents': (yaml) =>
    yaml.replace('      contents: read\n', '      contents: write\n'),
  'with a secret': (yaml) => yaml.replace('${{ github.token }}', '${{ secrets.PAT }}'),
  'running the script of the pull request': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: refs/pull/7/head\n'),
  'running the script of a branch by its name': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: main\n'),
};

Then('a copy of the retry workflow {} is rejected', function (kind: string) {
  const breakIt = RETRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken retry named "${kind}"`);
  const committed = readFileSync(join(ROOT, '.github/workflows/claude-retry.yml'), 'utf8');
  const broken = breakIt(committed);
  assert.notEqual(broken, committed);
  assert.throws(() => assertRetryWorkflow(broken));
});
