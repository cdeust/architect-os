import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../steps/helpers.js';

/**
 * scripts/ci_job_retry.py against a GitHub in memory: it lists the runs by branch, conclusion and period, at most
 * 1,000 for one search as GitHub does, gives each thing in the shape of its API through the filter that is asked of
 * `gh`, refuses an address or a parameter it does not know, and a job run again is one more attempt that starts at the
 * time of the sweep.
 */
const DRIVER = `
import json, os, re, subprocess, sys
from datetime import datetime, timedelta
from urllib.parse import parse_qs, unquote
sys.path.insert(0, os.environ["SCRIPTS"])
import ci_job_retry as retry

with open(os.environ["HUB"], encoding="utf-8") as held:
    hub = json.load(held)
calls, reran, waits = [], [], []
RAN = {"conclusion": "failure", "runner_id": 7, "steps": ["Work"], "completed_at": "2026-12-20T00:59:00Z"}

def through(args, body):
    """What gh writes of this answer."""
    asked = ["jq", "-c", args[args.index("--jq") + 1]]
    return subprocess.run(asked, input=json.dumps(body), capture_output=True, encoding="utf-8", check=True).stdout

def job_as_given(job):
    """A job as GitHub gives it: its steps ended as it did, one stays open when its machine is lost, and one that no
    machine ran has none."""
    ended = [{"name": name, "conclusion": job["conclusion"]} for name in job.pop("steps")]
    ended += [{"name": name, "conclusion": None} for name in job.pop("open", [])]
    if ended:
        first = [] if ended[0]["name"] == "Set up job" else [{"name": "Set up job", "conclusion": "success"}]
        job["steps"] = first + ended
    return job

def run_as_given(run):
    named = run["head_repository"]
    return {**run, "status": "completed", "head_repository": {"full_name": named} if named else None}

def pull_as_given(pull):
    return {
        "number": pull["number"], "state": pull["state"], "draft": pull["draft"], "created_at": pull["created_at"],
        "head": {"sha": pull["head"], "ref": pull["branch"], "repo": {"full_name": pull["repo"]}},
        "base": {"ref": pull["base"], "repo": {"full_name": pull["base_repo"]}},
        "user": {"login": pull["author"], "id": pull["author_id"], "type": pull["author_type"]},
        "author_association": pull["association"],
    }

def runs_like(query, file):
    since, _, until = query["created"].removeprefix(">=").partition("..")
    assert until or query["created"].startswith(">=")
    return [
        run for run in hub["runs"]
        if hub.get("deaf") or run["conclusion"] == query.get("status", run["conclusion"])
        if since <= run["created_at"] <= (until or "9999")
        and query.get("branch", run["head_branch"]) == run["head_branch"]
        and (file is None or run["path"] == ".github/workflows/" + file)
    ]

def started(what, run):
    if run in hub["refused"]:
        raise subprocess.CalledProcessError(1, "gh")
    reran.append(what)
    return ""

def gh(args):
    calls.append(args[0])
    path, _, asked = args[0].removeprefix("repos/o/r/").partition("?")
    query = {name: values[0] for name, values in parse_qs(asked, strict_parsing=bool(asked)).items()}

    def at(address, *names):
        """The parts of the path when it is this address, asked with these parameters and no other."""
        found = re.fullmatch(address, path)
        return found if found and set(query) == set(names) else None

    if "--method" in args:
        if found := at(r"actions/runs/(\\d+)/rerun-failed-jobs"):
            return started(int(found[1]), int(found[1]))
        if found := at(r"actions/jobs/(\\d+)/rerun"):
            return started("job " + found[1], int(found[1]) // 10)
        if found := at(r"statuses/([0-9a-f]{40})"):
            fields = dict(part.split("=", 1) for part in args if "=" in part)
            waits.append([found[1], fields["state"], fields["description"]])
            return ""
    elif found := at(r"commits/([0-9a-f]{40})/status"):
        said = [{"context": "Claude review wait", "state": state} for state in hub["waits"].get(found[1], [])]
        return through(args, {"statuses": [{"context": "another check", "state": "pending"}, *said]})
    elif at(r"actions/workflows/job-retry\\.yml/runs", "branch", "status", "per_page"):
        return through(args, {"workflow_runs": [{"created_at": hub["last"]}] * bool(hub["last"])})
    elif found := at(r"actions(?:/workflows/([\\w.-]+))?/runs", *{"created", "per_page", *query} & {"created", "per_page", "status", "branch"}):
        runs = runs_like(query, found[1])
        size = int(query["per_page"]) * (10 if "--paginate" in args else 1)
        return through(args, {"total_count": len(runs), "workflow_runs": [run_as_given(run) for run in runs[:size]]})
    elif found := at(r"actions/runs/(\\d+)"):
        [run] = [run for run in hub["runs"] if run["id"] == int(found[1])]
        return through(args, run_as_given(run))
    elif at(r"actions/artifacts", "name", "per_page"):
        filed = hub["filed"].get(query["name"], [])
        return through(args, {"artifacts": [{"workflow_run": {"id": run}} for run in filed]})
    elif found := at(r"actions/runs/(\\d+)/jobs", "filter", "per_page"):
        run = int(found[1])
        [attempt] = [one["run_attempt"] for one in hub["runs"] if one["id"] == run]
        assert query["filter"] == "latest" or (query["filter"] == "all" and attempt > 1), "no attempt before this one"
        # An earlier attempt is read with filter=all alone, and gives another id to the job of the same name.
        attempts = [(run * 10, attempt, hub["words"][str(run)])]
        attempts += [(0, attempt - 1, hub["before"])] * (query["filter"] == "all")
        jobs = [
            job_as_given({
                "id": first + place, "run_attempt": number, "name": f"job {place}",
                **RAN, **hub["ended"].get(title, {}), **dict(*how)})
            for first, number, jobs in attempts for place, (title, _, *how) in enumerate(jobs)]
        return through(args, {"jobs": jobs if "--paginate" in args else jobs[:int(query["per_page"])]})
    elif found := at(r"check-runs/(\\d+)/annotations"):
        assert calls.count(args[0]) == 1, "read already"
        job = int(found[1])
        title, word, *_ = (hub["words"][str(job // 10)] if job > 9 else hub["before"])[job % 10]
        return through(args, [{"title": title, "message": word, "annotation_level": "notice"}] * bool(word))
    elif found := at(r"git/matching-refs/(heads/.+)"):
        begins = "refs/" + unquote(found[1])
        refs = [{"ref": ref, "object": {"sha": sha}} for ref, sha in hub["refs"].items() if ref.startswith(begins)]
        return through(args, refs)
    elif at(r"pulls", "state", "head", "per_page"):
        pulls = [
            pull for pull in hub["pulls"]
            if pull["state"] == query["state"]
            and f"{pull['repo'].partition('/')[0]}:{pull['branch']}" == query["head"]
        ]
        size = len(pulls) if "--paginate" in args else int(query["per_page"])
        return through(args, [pull_as_given(pull) for pull in pulls[:size]])
    elif found := at(r"issues/(\\d+)"):
        return through(args, {"number": int(found[1]), "state": hub["issues"][found[1]]})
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

export interface Run {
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
export interface Ended {
  /** The one GitHub gave the job, when the rank of the job does not tell it. */
  id?: number | null;
  run_attempt?: number | null;
  name?: string;
  conclusion?: string;
  runner_id?: number;
  steps?: string[];
  /** Those that had not ended when GitHub lost the machine. */
  open?: string[];
  completed_at?: string;
}
/** The title and the message of the annotation of a job, and how it ended when its title does not say it. */
export type Written = [title: string, message: string, ended?: Ended];
export interface Hub {
  now: string;
  last: string;
  runs: Run[];
  /** By run: what is written on each job. */
  words: Record<string, Written[]>;
  /** The same, for the jobs of the attempt before the last. */
  before: Written[];
  /** By that title: how the job ended, when it is not a failure on a machine. */
  ended: Record<string, Ended>;
  pulls: ReturnType<typeof pullOf>[];
  /** The state of each issue. */
  issues: Record<string, string>;
  /** By the name of an artifact: the runs that left one of that name. */
  filed: Record<string, number[]>;
  waits: Record<string, string[]>;
  /** The commit of each branch. */
  refs: Record<string, string>;
  refused: number[];
  /** GitHub leaves aside a filter it does not know: it then gives the runs of every end. */
  deaf?: boolean;
}
export interface Swept {
  lines: [boolean, string][];
  calls: string[];
  reran: (number | string)[];
  waits: [string, string, string][];
}

export const DAY = '2026-12-20T';
export const HEAD = 'a'.repeat(40);
export const FAILURE = 'Claude session failure';

export const runOf = (id: number, changed: Partial<Run> = {}): Run => ({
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
const PULL = {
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
};
export const pullOf = (changed: Partial<typeof PULL> = {}) => ({ ...PULL, ...changed });

/** What the driver prints: one sweep, or the hours of the sweeps that ran it again when the hub has a limit. */
export function drive(hub: Hub & { limit?: number }): unknown {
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
