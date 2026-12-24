import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../steps/helpers.js';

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
interface Ended {
  name?: string;
  conclusion?: string;
  runner_id?: number;
  steps?: string[];
  /** Those that had not ended when GitHub lost the machine. */
  open?: string[];
  completed_at?: string;
}
export interface Hub {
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
export const pullOf = (changed: object = {}) => ({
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
