import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { jobsOf, runs } from '../support/merge-chain.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When } from './helpers.js';

/**
 * scripts/ci_job_retry.py against a GitHub in memory: it lists the runs by branch, conclusion and period, at most
 * 1,000 for one search as GitHub does, and a job run again is one more attempt that starts at the time of the sweep.
 */
const DRIVER = `
import json, os, re, subprocess, sys
from datetime import datetime, timedelta
from urllib.parse import parse_qs
sys.path.insert(0, os.environ["SCRIPTS"])
import ci_job_retry as retry

with open(os.environ["HUB"], encoding="utf-8") as held:
    hub = json.load(held)
calls, reran, waits = [], [], []
RAN = {"conclusion": "failure", "runner_id": 7, "steps": ["Work"], "completed_at": "2026-12-20T00:59:00Z"}

def as_given(job):
    """A job as GitHub gives it: its steps ended as it did, one stays open when its machine is lost, and one that no
    machine ran has none."""
    ended = [{"name": name, "conclusion": job["conclusion"]} for name in job.pop("steps")]
    ended += [{"name": name, "conclusion": None} for name in job.pop("open", [])]
    if ended:
        first = [] if ended[0]["name"] == "Set up job" else [{"name": "Set up job", "conclusion": "success"}]
        job["steps"] = first + ended
    return job

def gh(args):
    calls.append(args[0])
    path, _, asked = args[0].partition("?")
    query = {name: values[0] for name, values in parse_qs(asked).items()}
    path = path.removeprefix("repos/o/r/")
    if path.endswith("rerun-failed-jobs"):
        run = int(path.split("/")[2])
        if run in hub["refused"]:
            raise subprocess.CalledProcessError(1, "gh")
        reran.append(run)
        return ""
    if path.endswith("/rerun"):
        job = int(path.split("/")[2])
        if job // 10 in hub["refused"]:
            raise subprocess.CalledProcessError(1, "gh")
        reran.append(f"job {job}")
        return ""
    if path.startswith("statuses/"):
        fields = dict(part.split("=", 1) for part in args if "=" in part)
        waits.append([path.split("/")[1], fields["state"], fields["description"]])
        return ""
    if path.endswith("/status"):
        return "".join(json.dumps({"state": state}) for state in hub["waits"].get(path.split("/")[1], []))
    if path.endswith("job-retry.yml/runs"):
        return json.dumps({"created_at": hub["last"]}) if hub["last"] else ""
    if path.endswith("/runs"):
        file = path.split("/")[2] if "workflows" in path else None
        since, until = query["created"].split("..")
        found = [
            run for run in hub["runs"]
            if hub.get("deaf") or run["conclusion"] == query["status"]
            if since <= run["created_at"] <= until
            and query.get("branch", run["head_branch"]) == run["head_branch"]
            and query.get("event", run["event"]) == run["event"]
            and (file is None or run["path"].endswith("/" + file))
        ]
        if args[-1] == ".total_count":
            return str(len(found))
        return "\\n".join(json.dumps(run) for run in found[:1000])
    if path.endswith("/jobs"):
        run = int(path.split("/")[2])
        # An earlier attempt is read with filter=all alone, and gives another id to the job of the same name.
        attempts = [(run * 10, hub["words"][str(run)])] + [(0, hub["before"])] * (query["filter"] == "all")
        body = {"jobs": [
            as_given({"id": first + place, "name": f"job {place}", **RAN, **hub["ended"].get(title, {})})
            for first, jobs in attempts for place, (title, _) in enumerate(jobs)]}
        asked = ["jq", "-c", args[args.index("--jq") + 1]]
        return subprocess.run(asked, input=json.dumps(body), capture_output=True, text=True, check=True).stdout
    if path.endswith("/annotations"):
        job = int(path.split("/")[1])
        title, word = (hub["words"][str(job // 10)] if job > 9 else hub["before"])[job % 10]
        return json.dumps({"title": title, "message": word}) if word else ""
    if "/matching-refs/" in path:
        begins = "refs/" + path.split("/matching-refs/")[1]
        found = [{"ref": ref, "object": {"sha": sha}} for ref, sha in hub["refs"].items() if ref.startswith(begins)]
        asked = ["jq", "-c", args[args.index("--jq") + 1]]
        return subprocess.run(asked, input=json.dumps(found), capture_output=True, text=True, check=True).stdout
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
  head_repository: string | null;
  head_branch: string;
  conclusion: string;
  run_attempt: number;
  created_at: string;
  updated_at: string;
  display_title: string;
  head_sha: string;
}
/** How a job ended: `steps` names those that ended as it did, after the first one, which passed. */
interface Ended {
  name?: string;
  conclusion?: string;
  runner_id?: number;
  steps?: string[];
  /** Those that had not ended when GitHub lost the machine. */
  open?: string[];
  completed_at?: string;
}
interface Hub {
  now: string;
  last: string;
  runs: Run[];
  /** By run: the title and the message of the annotation of each job. */
  words: Record<string, [string, string][]>;
  /** The same, for the jobs of the attempt before the last. */
  before: [string, string][];
  /** By that title: how the job ended, when it is not a failure on a machine. */
  ended: Record<string, Ended>;
  pulls: Record<string, object[]>;
  waits: Record<string, string[]>;
  /** The commit of each branch. */
  refs: Record<string, string>;
  refused: number[];
  /** GitHub leaves aside a filter it does not know: it then gives the runs of every end. */
  deaf?: boolean;
}
interface Swept {
  lines: [boolean, string][];
  calls: string[];
  reran: (number | string)[];
  waits: [string, string, string][];
}

const DAY = '2026-12-20T';
const HEAD = 'a'.repeat(40);
const FAILURE = 'Claude session failure';
/** The annotation GitHub writes on a job it found no machine for (run 51252698831, 23 December 2026). */
const NO_MACHINE = 'The job was not acquired by Runner of type hosted even after multiple attempts';
/** The one it writes on a job whose machine it lost (run 51539066578, 24 December 2026). */
const LOST =
  'The hosted runner lost communication with the server. Anything in your workflow that terminates the runner process, ' +
  'starves it for CPU/Memory, or blocks its network access can cause this error.';
const NEVER_RAN = { conclusion: 'cancelled', runner_id: 0, steps: [] };
/** How a job ended, by the title its annotation has here. GitHub gives the first two an empty title. */
const ENDED: Hub['ended'] = {
  'in the queue': { ...NEVER_RAN, completed_at: DAY + '00:50:00Z' },
  'in the queue too': { ...NEVER_RAN, completed_at: DAY + '00:40:00Z' },
  'on a machine': { conclusion: 'cancelled' },
  'with no step': { conclusion: 'cancelled', steps: [] },
  'in success': { conclusion: 'success' },
  'for the others': { name: 'gate-macos', steps: ['Repeat the macOS verdict of the called gate'] },
  'for the others and by itself': {
    name: 'gate-macos',
    steps: ['Repeat the macOS verdict of the called gate', 'Work'],
  },
  'under the name of one that waits': { name: 'gate-macos' },
  'without its machine': { steps: [], open: ['Work'], completed_at: DAY + '00:50:00Z' },
  'without its machine too': { steps: [], open: ['Work'], completed_at: DAY + '00:40:00Z' },
  'at its checkout': { steps: ['Checkout'] },
  'at a step without a name': {
    steps: ['Run actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1'],
  },
  'at the end of its checkout': { steps: ['Post Checkout'] },
  'before its first step': { steps: ['Set up job'] },
  'at the image of an action': { steps: ['Pull ghcr.io/ossf/scorecard-action:v2.6.0'] },
  'at a step named like the one of an image': { steps: ['Pull the images'] },
  'at its checkout, then at a step': { steps: ['Checkout', 'Work'] },
  'at a step, then at its upload': { steps: ['Work', 'Upload reports'] },
  'at a step named like one': { steps: ['Checkout of another kind'] },
  'decide-again': { name: 'decide-again' },
  'decide-again without its machine': { name: 'decide-again', steps: [], open: ['Work'] },
  'decide-again in the queue': { ...NEVER_RAN, name: 'decide-again', completed_at: DAY + '00:50:00Z' },
  'decide-again in success': { name: 'decide-again', conclusion: 'success' },
  'decide-again on a machine': { name: 'decide-again', conclusion: 'cancelled' },
};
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
  head_sha: HEAD,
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
  const folder = mkdtempSync(join(tmpdir(), 'aos-job-retry-'));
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
      before: [],
      ended: ENDED,
      pulls: { [HEAD]: [pullOf()] },
      waits: {},
      refs: { 'refs/heads/main': 'c'.repeat(40) },
      refused: [],
    } satisfies Hub;
  },
);

/** The runs whose jobs met no machine, or look like it. */
function machines(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: [string, string][]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const queued: [string, string] = ['in the queue', NO_MACHINE];
  const longer: [string, string] = ['in the queue too', NO_MACHINE];
  /** The second attempt lists a job it did not run, without what is written on the original. */
  const again =
    (last: [string, string][], ...before: [string, string][]) =>
    (hub: Hub) => {
      jobs(...last)(hub);
      hub.runs[0]!.run_attempt = 2;
      hub.before = before;
    };
  const pulled =
    (pull: object, run: Partial<Run> = {}) =>
    (hub: Hub) => {
      jobs(queued)(hub);
      Object.assign(hub.runs[0]!, { event: 'pull_request', head_branch: 'feature', ...run });
      hub.pulls[HEAD] = [pullOf(pull)];
    };
  return {
    'a job met no machine': jobs(queued),
    'a job met no machine and another failed': jobs([FAILURE, 'AUTH'], queued),
    'two jobs met no machine': jobs(queued, longer),
    'two jobs met no machine and another failed': jobs(queued, longer, [FAILURE, 'AUTH']),
    'two jobs met no machine and a person cancelled another': jobs(longer, queued, ['on a machine', 'x']),
    'two jobs met no machine and another waited for them': jobs(queued, longer, ['for the others', '']),
    'two jobs met no machine and one that waited failed by itself': jobs(queued, longer, [
      'for the others and by itself',
      '',
    ]),
    'two jobs met no machine and one that waits failed before': jobs(queued, longer, [
      'under the name of one that waits',
      '',
    ]),
    'the job that met no machine is a copy of the attempt before': again([['in the queue', '']], queued),
    'one of the two that met no machine is a copy': again([queued, ['in the queue too', '']], queued, longer),
    'a person cancelled the job that met no machine before': again([['in the queue', '']], longer),
    'a job of another name met no machine before': again([['in the queue', '']], ['in success', 'x'], queued),
    'a person cancelled a job in the queue': jobs(['in the queue', 'The run was canceled by @owner.']),
    'a job cancelled on its machine wrote those words': jobs(['on a machine', NO_MACHINE]),
    'a job cancelled on its machine before its first step': jobs(['with no step', NO_MACHINE]),
    'a job that failed wrote those words': jobs(['another title', NO_MACHINE]),
    'a job that succeeded wrote those words': jobs(['in success', NO_MACHINE]),
    'a job of a pull request met no machine': pulled({}),
    'a job of a draft met no machine': pulled({ draft: true }),
    'a job of a pull request into a stage met no machine': pulled({ base: 'step/one' }),
    'a job of a pull request from a fork met no machine': pulled(
      { repo: 'fork/r', association: 'NONE' },
      { head_repository: 'fork/r', head_branch: 'main' },
    ),
    'a job of a closed pull request met no machine': pulled({ state: 'closed' }),
    'a job of a pull request met no machine, under a newer head': pulled({ head: 'b'.repeat(40) }),
  };
}

/** The runs that lost a job, or look like it. */
function losses(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: [string, string][]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const lost: [string, string] = ['without its machine', LOST];
  const at = (title: string, word = 'Process completed with exit code 128.') => jobs([title, word]);
  const of = (run: Partial<Run>, change = jobs(lost)) => {
    return (hub: Hub) => {
      change(hub);
      Object.assign(hub.runs[0]!, run);
    };
  };
  const pushed = (refs: Record<string, string>, change = jobs(lost)) => {
    const run = of({ event: 'push', head_branch: 'step/one' }, change);
    return (hub: Hub) => {
      run(hub);
      hub.pulls = {};
      hub.refs = refs;
    };
  };
  const pulled = { event: 'pull_request', head_branch: 'feature' };
  /** A run of the files of a fork, whose pull request is open on this head; null when that fork is gone. */
  const forked = (change: (hub: Hub) => void, run: Partial<Run> = {}) => {
    return (hub: Hub) => {
      of({ ...pulled, head_repository: 'fork/r', head_branch: 'main', ...run }, change)(hub);
      hub.pulls[HEAD] = [pullOf({ repo: 'fork/r', association: 'NONE' })];
    };
  };
  return {
    'a job lost its machine': jobs(lost),
    'a job lost its machine and another failed': jobs([FAILURE, 'AUTH'], lost),
    'two jobs lost their machine': jobs(lost, ['without its machine too', LOST]),
    'two jobs lost their machine and another failed': jobs(
      lost,
      ['without its machine too', LOST],
      [FAILURE, 'AUTH'],
    ),
    'a job lost its machine and another waited for it': jobs(lost, ['for the others', '']),
    'a job lost its machine and another met none': jobs(lost, ['in the queue', NO_MACHINE]),
    'a job failed at its checkout': at('at its checkout'),
    'a job failed at an action without a name': at('at a step without a name'),
    'a job failed at the end of its checkout': at('at the end of its checkout'),
    'a job failed before its first step': at('before its first step'),
    'a job failed at its checkout and at what came after': at('at its checkout, then at a step'),
    'a job of a pull request lost its machine': of(pulled),
    'a job failed at the image of an action': at('at the image of an action'),
    'a job failed at a step named almost like the one of an image': at(
      'at a step named like the one of an image',
    ),
    'a job of a pull request failed at its checkout': of(pulled, at('at its checkout')),
    'a job of a pull request failed at the image of an action': of(pulled, at('at the image of an action')),
    'a job of a pull request failed before its first step': of(pulled, at('before its first step')),
    'a job of a pull request from the main branch of a fork lost its machine': forked(jobs(lost)),
    'a job of the approval of a pull request from a fork lost its machine': forked(jobs(lost), {
      event: 'pull_request_review',
    }),
    'a job of a pull request from a fork failed at its checkout': forked(at('at its checkout')),
    'a job of a pull request from a fork failed at the image of an action': forked(
      at('at the image of an action'),
    ),
    'a job of a pull request from a fork failed before its first step': forked(at('before its first step')),
    'a job of a pull request from a fork failed at its checkout and wrote that it lost its machine': forked(
      at('at its checkout', LOST),
    ),
    'a job of the approval of a pull request from a fork failed at its checkout': forked(
      at('at its checkout'),
      { event: 'pull_request_review' },
    ),
    'a job of a pull request from a fork that is gone failed at its checkout': forked(at('at its checkout'), {
      head_repository: null,
    }),
    'a job of the approval of a pull request lost its machine': of({
      ...pulled,
      event: 'pull_request_review',
    }),
    'a job of a push to a branch lost its machine': pushed({
      'refs/heads/step/one': HEAD,
      'refs/heads/step/one/more': 'b'.repeat(40),
    }),
    'a job failed at a step and at its upload': at('at a step, then at its upload'),
    'a job failed at a step named almost like a checkout': at('at a step named like one'),
    'a job that failed at a step wrote that it lost its machine': at('of another job', LOST),
    'a job stopped without a step that failed or a word': at('without its machine', 'something else'),
    'a job of a closed pull request lost its machine': (hub) => {
      of(pulled)(hub);
      hub.pulls[HEAD] = [pullOf({ state: 'closed' })];
    },
    'a job of a push to a branch lost its machine, under a newer head': pushed({
      'refs/heads/step/one': 'b'.repeat(40),
      'refs/heads/step/one/more': HEAD,
    }),
    'a job of a push to a branch lost its machine, and the branch is gone': pushed({}),
    'it was dispatched on the default branch': of({ event: 'workflow_dispatch' }, () => {}),
    'it was pushed to another branch': pushed({ 'refs/heads/step/one': HEAD }, () => {}),
    'it is of a pull request': of(pulled, () => {}),
    'it is of a pull request from the default branch': of({ event: 'pull_request' }, () => {}),
    'it is of the approval of one from the default branch': of({ event: 'pull_request_review' }, () => {}),
  };
}

/** The runs of the merge chain: which of its jobs ended how. */
function chains(): Record<string, (hub: Hub) => void> {
  const jobs =
    (...words: [string, string][]) =>
    (hub: Hub) =>
      void (hub.words['41'] = words);
  const failed: [string, string] = ['decide-again', ''];
  const queued: [string, string] = ['in the queue', NO_MACHINE];
  const asked: [string, string] = ['decide-again in success', ''];
  const other: [string, string] = ['of another job', ''];
  return {
    'its job decide-again failed': jobs(failed),
    'its jobs resolve and decide-again failed': jobs(other, failed),
    'its job decide-again failed, and merge met no machine': jobs(queued, failed),
    'its job decide-again met no machine': jobs(['decide-again in the queue', NO_MACHINE]),
    'its jobs resolve and decide-again met no machine': jobs(queued, [
      'decide-again in the queue',
      NO_MACHINE,
    ]),
    'its job decide-again lost its machine': jobs(['decide-again without its machine', LOST]),
    'its job merge lost its machine and decide-again succeeded': jobs(['without its machine', LOST], asked),
    'its job resolve failed at its checkout and decide-again succeeded': jobs(['at its checkout', ''], asked),
    'its job resolve failed and decide-again succeeded': jobs(other, asked),
    'its job merge met no machine and decide-again succeeded': jobs(queued, asked),
    'its job resolve says the model did not answer': jobs([FAILURE, 'RATE_LIMIT'], asked),
    'a person cancelled its job decide-again': jobs(['decide-again on a machine', 'The run was canceled']),
  };
}

const CHANGES: Record<string, (hub: Hub) => void> = {
  'its note is on the attempt before': (hub) => {
    hub.before = hub.words['41']!;
    hub.words['41'] = [[FAILURE, '']];
  },
  'two failed jobs say it': ({ words }) => (words['41'] = [...words['41']!, [FAILURE, 'PROVIDER']]),
  'two failed jobs say it beside another': ({ words }) =>
    (words['41'] = [['Another note', 'x'], ...words['41']!, [FAILURE, 'PROVIDER']]),
  'two failed jobs say it and another waited for them': ({ words }) =>
    (words['41'] = [...words['41']!, [FAILURE, 'PROVIDER'], ['for the others', '']]),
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
  'it says to wait, and GitHub gives the runs of every end': (hub) => {
    hub.deaf = true;
    hub.waits[HEAD] = ['pending'];
  },
  'its title names no commit': ({ runs }) => (runs[0]!.display_title = 'PR Review feature'),
  'the review is the one of security': ({ runs }) =>
    Object.assign(runs[0]!, {
      path: '.github/workflows/claude-security-review.yml',
      display_title: `Claude security review feature ${HEAD}`,
    }),
  'it succeeded, no wait written': ({ runs }) => (runs[0]!.conclusion = 'success'),
  ...machines(),
  ...losses(),
  ...chains(),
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

Then('it says {string}', function (this: ArchitectWorld, line: string) {
  assert.deepEqual(sweptOf(this).lines, [[true, line]]);
});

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

const addRunsLikeTheFirst = (hub: Hub, count: number) => {
  for (let id = 42; id < 42 + count; id++) {
    // GitHub gives a time to the second, and a repository does not start 1,000 runs in one.
    const created = new Date(Date.parse(hub.runs[0]!.created_at) + (id - 41) * 1000);
    hub.runs.push({ ...hub.runs[0]!, id, created_at: created.toISOString().slice(0, 19) + 'Z' });
    hub.words[id] = hub.words['41']!;
  }
};
Given(
  '{int} other runs like it, the first of which GitHub refuses',
  function (this: ArchitectWorld, count: number) {
    const hub = hubOf(this);
    addRunsLikeTheFirst(hub, count);
    hub.refused = [41];
  },
);
Given(
  /^(\d+) other runs like it, the first of which ended at (null|".+")$/,
  function (this: ArchitectWorld, count: number, ended: string) {
    const hub = hubOf(this);
    addRunsLikeTheFirst(hub, count);
    hub.runs[0]!.updated_at = JSON.parse(ended) as string;
  },
);
Then(
  'it runs {int} again and names the one it could not: {string}',
  function (this: ArchitectWorld, count: number, error: string) {
    const { reran, lines } = sweptOf(this);
    assert.equal(reran.length, count);
    assert.deepEqual(
      lines.filter(([done]) => !done),
      [[false, `::error title=Job retry::run 41: ${error}`]],
    );
  },
);

Then('each job that repeats what others came to is red for them at the step the retry knows', function () {
  const driver =
    'import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_retry; print(json.dumps(ci_job_retry.AGGREGATES))';
  const run = spawnSync('python3', ['-B', '-c', driver, join(ROOT, 'scripts')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const known = JSON.parse(run.stdout) as Record<string, string>;
  const jobsIn = (file: string) =>
    (
      parse(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as {
        jobs: Record<string, { name?: string; if?: string; steps?: { name?: string }[] }>;
      }
    ).jobs;
  // Those that run whatever the others came to, by the name GitHub gives them in a run of the entry.
  const waiting = (file: string, prefix: string) =>
    Object.entries(jobsIn(file))
      .filter(([, job]) => job.if === '${{ always() }}')
      .map(([id, { name = id, steps = [] }]) => [prefix + name, steps[0]?.name]);
  // The admission says `refused` and stays green (gate-run.yml): it is never red for the others.
  const called = waiting('gate-run.yml', 'gate / ').filter(
    ([name]) => name !== 'gate / gate-linux-admission',
  );
  // Red at its last step for what the replays of its run did not settle, once it has kept what they played.
  const { name: delivery, steps: delivering = [] } = jobsIn('specimens.yml')['deliver']!;
  called.push([delivery!, delivering.at(-1)!.name]);
  for (const entry of ['gate.yml', 'gate-push.yml'])
    assert.deepEqual(Object.fromEntries([...waiting(entry, ''), ...called]), known, entry);
});

Then(
  'the retry knows each step that only asks GitHub by its name, and no other step has such a name',
  function () {
    const directory = join(ROOT, '.github/workflows');
    const steps = readdirSync(directory).flatMap((file) => {
      const { jobs } = parse(readFileSync(join(directory, file), 'utf8')) as {
        jobs: Record<string, { steps?: { name?: string; uses?: string }[] }>;
      };
      return Object.values(jobs).flatMap(({ steps = [] }) => steps);
    });
    const isAsking = ({ uses }: { uses?: string }) => uses?.startsWith('actions/') === true;
    const names = (kept: typeof steps) =>
      [...new Set(kept.map(({ name, uses }) => name ?? `Run ${uses}`))].sort();
    const others = names(steps.filter((step) => !isAsking(step)));
    // Of the names of the other steps, those that the retry would take for one that asks, or for one that GitHub adds.
    const driver = `import json, sys; sys.path.insert(0, sys.argv[1]); import ci_job_retry as retry
taken = [name for name in json.loads(sys.argv[2]) if retry.asks(name)]
print(json.dumps({"known": sorted(retry.asking_steps()), "taken": taken}))`;
    const operands = [join(ROOT, 'scripts'), JSON.stringify(others)];
    const run = spawnSync('python3', ['-B', '-c', driver, ...operands], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const { known, taken } = JSON.parse(run.stdout) as { known: string[]; taken: string[] };
    assert.ok(known.length > 0);
    assert.deepEqual(known.sort(), names(steps.filter(isAsking)));
    assert.ok(others.length > 0);
    assert.deepEqual(taken, []);
  },
);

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

const RETRY = '.github/workflows/job-retry.yml';
interface Workflow {
  name: string;
  on: Record<string, { workflows?: string[]; types?: string[] }>;
  jobs: Record<string, { uses?: string }>;
}

/** The workflow of the retry: two events GitHub serves from main alone, the permissions it names and no secret. */
function assertRetryWorkflow(text: string): void {
  const doc = parse(text) as {
    on: Record<string, unknown>;
    permissions: unknown;
    jobs: Record<
      string,
      {
        concurrency?: unknown;
        permissions?: unknown;
        steps: { run?: string; with?: Record<string, unknown> }[];
      }
    >;
  };
  assert.deepEqual(
    Object.keys(doc.on),
    ['workflow_run', 'schedule'],
    'the retry runs on another event than the end of a run and its schedule',
  );
  assert.deepEqual(
    (doc.on as unknown as Workflow['on'])['workflow_run']?.types,
    ['completed'],
    'the retry is woken by something else than the end of a run',
  );
  // The run that ended may be one of a fork: what its event holds decides whether the retry looks, and nothing else.
  assert.deepEqual(
    [...new Set(text.match(/github\.event\.[a-z_.]+/g))],
    ['github.event.workflow_run.conclusion', 'github.event.workflow_run.run_attempt'],
    'the retry reads something else of the event',
  );
  assert.deepEqual(doc.permissions, {}, 'the retry grants permissions at the level of the workflow');
  assert.deepEqual(Object.keys(doc.jobs), ['retry'], 'the retry has another job');
  assert.deepEqual(
    [(doc as { concurrency?: unknown }).concurrency, doc.jobs['retry']?.concurrency],
    [undefined, { group: 'job-retry' }],
    'a run that skips the retry can push out a sweep that waits',
  );
  assert.deepEqual(
    doc.jobs['retry']?.permissions,
    { contents: 'read', actions: 'write', checks: 'read', 'pull-requests': 'read', statuses: 'write' },
    'the retry has other permissions',
  );
  assert.ok(!text.includes('secrets.'), 'the retry uses a secret');
  const steps = doc.jobs['retry']?.steps ?? [];
  // Both events run from the default branch, whose last commit is the commit of the run (journal §201).
  assert.equal(
    steps[0]?.with?.['ref'],
    '${{ github.sha }}',
    'the retry runs a script that is not the one of the commit of its run',
  );
  assert.equal(steps.at(-1)?.run, 'python3 -I scripts/ci_job_retry.py', 'the retry runs another command');
}

Then('the retry workflow runs from main alone, with the permissions it names', function () {
  assertRetryWorkflow(readFileSync(join(ROOT, RETRY), 'utf8'));
});

Then('it listens to every other workflow that starts by itself, and to no other', function () {
  const directory = join(ROOT, '.github/workflows');
  const others = readdirSync(directory)
    .map((file) => parse(readFileSync(join(directory, file), 'utf8')) as Workflow)
    .filter(({ on, name }) => Object.keys(on).join() !== 'workflow_call' && name !== 'Job retry');
  assert.deepEqual(
    parse(readFileSync(join(ROOT, RETRY), 'utf8')).on.workflow_run.workflows,
    others.map(({ name }) => name).sort(),
  );
});

Then(
  'a run that ended in {string} at attempt {int} {string} the retry',
  function (conclusion: string, run_attempt: number, wakes: string) {
    const jobs = jobsOf(readFileSync(join(ROOT, RETRY), 'utf8'));
    const github = { event_name: 'workflow_run', event: { workflow_run: { conclusion, run_attempt } } };
    assert.equal(runs(jobs, 'retry', github, {}), wakes === 'wakes');
    assert.ok(runs(jobs, 'retry', { event_name: 'schedule', event: {} }, {}), 'its schedule does not run it');
  },
);

const RETRY_BREAKS: Record<string, (yaml: string) => string> = {
  'triggered by a pull request too': (yaml) => yaml.replace('on:\n', 'on:\n  pull_request_target:\n'),
  'woken by the start of a run': (yaml) => yaml.replace('types: [completed]', 'types: [requested]'),
  'that reads the event of the run': (yaml) =>
    yaml.replace(
      '          GH_REPO: ${{ github.repository }}\n',
      () => '          GH_REPO: ${{ github.event.workflow_run.head_repository.full_name }}\n',
    ),
  'with a write permission on the contents': (yaml) =>
    yaml.replace('      contents: read\n', '      contents: write\n'),
  'where a run that skips the job takes a place in the queue': (yaml) =>
    yaml.replace('jobs:\n', 'concurrency:\n  group: job-retry\n\njobs:\n'),
  'with a secret': (yaml) => yaml.replace('${{ github.token }}', '${{ secrets.PAT }}'),
  'running the script of the pull request': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: refs/pull/7/head\n'),
  'running the script of a branch by its name': (yaml) =>
    yaml.replace('          ref: ${{ github.sha }}\n', () => '          ref: main\n'),
};

Then('a copy of the retry workflow {} is rejected', function (kind: string) {
  const breakIt = RETRY_BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken retry named "${kind}"`);
  const committed = readFileSync(join(ROOT, RETRY), 'utf8');
  const broken = breakIt(committed);
  assert.notEqual(broken, committed);
  assert.throws(() => assertRetryWorkflow(broken));
});
