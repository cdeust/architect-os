import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { withInput } from '@architect-os/sandbox/child-input';
import { baseScenario } from '../../tools/workflow-programs/features/steps/fixtures.js';
import { copyWith, play, startedBy } from '../support/merge-chain.js';
import { ROOT, Then, When, stored } from './helpers.js';

/** What the workflows on call and `.github/claude-oncall/oncall.py` say to each other (docs/design/journal/423.md). */

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const FOLDER = '.github/claude-oncall';
const FILES = ['bands.yml', 'live.yml', 'oncall.yml', 'release-try.yml'] as const;
type Texts = Record<(typeof FILES)[number], string>;
const committed = (): Texts =>
  Object.fromEntries(FILES.map((file) => [file, read(`.github/workflows/${file}`)])) as Texts;

interface Step {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  'timeout-minutes'?: number;
}
type Jobs = Record<string, { name?: string; steps?: Step[]; 'timeout-minutes'?: number }>;

/** Each entry of the script a job runs: the job, the entry, its condition and the variables it is given. */
const entriesOf = (jobs: Jobs): [string, string, string, string][] =>
  Object.entries(jobs).flatMap(([id, { steps }]) =>
    (steps ?? []).flatMap((step): [string, string, string, string][] => {
      const [, entry] = /^python3 -I \.github\/claude-oncall\/oncall\.py (\w+)$/.exec(step.run ?? '') ?? [];
      const names = Object.keys(step.env ?? {}).sort();
      return entry === undefined ? [] : [[id, entry, step.if ?? '', names.join(' ')]];
    }),
  );
const promptsOf = (jobs: Jobs): string[] =>
  Object.values(jobs).flatMap(({ steps }) =>
    (steps ?? []).map((step) => step.with?.['prompt']).filter((prompt) => typeof prompt === 'string'),
  );

function assertAgrees(texts: Texts): void {
  const jobsOf = (file: keyof Texts): Jobs => (parse(texts[file]) as { jobs: Jobs }).jobs;
  const [bands, live, oncall, trial] = FILES.map(jobsOf) as [Jobs, Jobs, Jobs, Jobs];
  assert.deepEqual(entriesOf(bands), [
    ['report', 'gate', '', 'ALERT GH_TOKEN READING'],
    ['explain', 'gate', '', 'ALERT ANSWER GH_TOKEN MINUTES READING REVERT ROLLBACK'],
    ['returned', 'returned', '', 'GH_TOKEN PLAN RESULT ROLLBACK'],
  ]);
  assert.deepEqual(entriesOf(live), [
    ['read', 'version', '', 'GH_TOKEN'],
    ['judge', 'judge', '', 'GH_TOKEN TAG'],
    ['report', 'live', '', 'FAILURES GH_TOKEN STATE TAG'],
    ['explain', 'live', '', 'ANSWER FAILURES GH_TOKEN MINUTES STATE TAG'],
  ]);
  assert.deepEqual(entriesOf(oncall), [
    ['decide', 'decide', '', 'GH_TOKEN'],
    ['confirm', 'confirm', '', 'BEFORE GH_TOKEN RESULT WHY'],
    ['draft', 'thread', '', 'GH_TOKEN'],
    ['learn', 'learn', '', 'ANSWER GH_TOKEN'],
  ]);
  // The look-ups of the claims end before the job does: the script is told the limit GitHub holds the job to.
  for (const { steps, 'timeout-minutes': limit } of [bands['explain']!, live['explain']!])
    assert.equal(steps?.at(-1)?.env?.['MINUTES'], String(limit), 'the script has another limit than its job');
  const taken = bands['explain']?.steps?.find((step) => step.name === 'Take the answer of the session');
  assert.equal(taken?.if, "needs.hold.result == 'success'");
  for (const prompt of [bands, live, oncall].flatMap(promptsOf))
    for (const file of ['oncall.md', 'lessons.md']) assert.ok(prompt.includes(`${FOLDER}/${file}`), file);

  const script = read(`${FOLDER}/oncall.py`);
  const install = trial['install']!;
  assert.equal(install.name, 'Install ${{ matrix.version }} on ${{ matrix.target }}');
  assert.ok(script.includes('f"Install {tag} on "'));
  const named = [...script.matchAll(/^PROBES = \("([^"]+)", "([^"]+)"\)$/gm)].flatMap(
    ([, ...names]) => names,
  );
  assert.equal(named.length, 2, 'the script names no step');
  assert.deepEqual(
    install.steps?.map(({ name }) => name).filter((name) => named.includes(name!)),
    named,
  );
  // GitHub fails a step that reaches its own cap, and only cancels the one the cap of the job stops.
  const caps = named.map(
    (name) => install.steps!.find((step) => step.name === name)!['timeout-minutes'] ?? 0,
  );
  assert.ok(caps.every((cap) => cap > 0) && caps[0]! + caps[1]! < install['timeout-minutes']!, 'no cap');
}

Then(
  'the workflows on call run the entries of the script as written, and read the failed steps by their names',
  function () {
    assertAgrees(committed());
  },
);

const CHANGES: Record<string, [keyof Texts, string, string]> = {
  'an answer of the diagnosis that was refused': [
    'bands.yml',
    "        if: needs.hold.result == 'success'\n",
    '',
  ],
  'the answer of the model in the report that comes before it': [
    'live.yml',
    '          FAILURES: ${{ needs.judge.outputs.failures }}\n        run: python3 -I .github/claude-oncall/oncall.py live\n',
    '          FAILURES: ${{ needs.judge.outputs.failures }}\n          ANSWER: answer.json\n        run: python3 -I .github/claude-oncall/oncall.py live\n',
  ],
  'a job that ends before the look-ups do': ['bands.yml', "MINUTES: '5' ", "MINUTES: '10' "],
  'a live version reported as a day of the gate': ['live.yml', 'oncall.py live', 'oncall.py gate'],
  'another name for the step that installs': [
    'release-try.yml',
    'name: Install it and prepare the example Plan',
    'name: Install it',
  ],
  'no cap for the step that installs': ['release-try.yml', '        timeout-minutes: 10\n', ''],
  'a cap of the machine that comes first': ['release-try.yml', 'timeout-minutes: 20', 'timeout-minutes: 15'],
  'another name for the machines that install': ['release-try.yml', 'name: Install ${{', 'name: Try ${{'],
  'a session that does not read the standing instructions': ['live.yml', `${FOLDER}/oncall.md`, 'README.md'],
  'a session that does not read the lessons': ['bands.yml', `${FOLDER}/lessons.md`, 'README.md'],
};
Then('a workflow on call with {} is refused', function (change: string) {
  const [file, find, replace] = CHANGES[change] ?? [];
  assert.ok(file !== undefined && find !== undefined && replace !== undefined, `no change named "${change}"`);
  const texts = committed();
  assert.ok(texts[file].includes(find), `the committed workflow no longer has: ${find}`);
  const changed = { ...texts, [file]: texts[file].replace(find, () => replace) };
  assert.throws(() => assertAgrees(changed), assert.AssertionError);
});

/**
 * `urlopen` of the program of close-issues, on merged pull requests and the issues that each names, by its number; it
 * prints each change it is asked for. BYTE is one that is no text.
 */
const GITHUB = `
import io, json, re, urllib.request
NAMED = json.loads(os.environ["NAMED"])
ISSUES = [issue for issues in NAMED.values() for issue in issues]
def page(entries, first, start):
    """A page of GraphQL: the cursor of an entry is its rank, and an empty page has none."""
    end, nodes = start + first, entries[start:start + first]
    return {"pageInfo": {"hasNextPage": end < len(entries), "endCursor": str(end) if nodes else None}, "nodes": nodes}
def named(issue, first):
    return {**issue, "labels": page([{"name": name} for name in issue["labels"]], first, 0)}
def urlopen(request, timeout):
    if request.full_url.endswith("/graphql"):
        asked = json.loads(request.data)
        first, labels = [int(size) for size in re.findall(r"first: ([0-9]+)", asked["query"])]
        assert max(first, labels) <= 100
        links = page([named(issue, labels) for issue in NAMED[str(asked["variables"]["number"])]], first, int(asked["variables"]["after"] or 0))
        pull = {"merged": True, "mergedBy": {"login": "github-actions"}, "closingIssuesReferences": links}
        answer = {"data": {"repository": {"pullRequest": pull}}}
        exec(os.environ["FAULT"])
    elif found := re.search(r"/issues/([0-9]+)/labels[?]per_page=100&page=([0-9]+)$", request.full_url):
        assert request.method == "GET"
        held = next(issue["labels"] for issue in ISSUES if issue["number"] == int(found[1]))
        start = 100 * (int(found[2]) - 1)
        answer = [{"name": name} for name in sorted(held)[start:start + 100]]
    else:
        answer = {}
        print(request.method, request.full_url.removeprefix("https://api.github.com/repos/cdeust/architect-os"))
    return io.BytesIO(json.dumps(answer).encode().replace(b"BYTE", b"\\xff"))
urllib.request.urlopen = urlopen
`;
const CHAIN = '.github/workflows/pipeline-after-merge.yml';
type Issues = readonly { number: number; labels: readonly string[] }[];
/** The issues that each pull request names. */
type Named = Readonly<Record<number, Issues>>;
interface Closing {
  status: number | null;
  stdout: string;
  stderr: string;
  /** What it wrote in the file of its outputs, which GitHub gives every step. */
  wrote: string;
}
/** Runs the program of close-issues on merged pull requests that name these issues; `fault` spoils what GitHub says. */
function startClosing(given: Named, fault: string, chain = read(CHAIN)): Closing {
  const { steps } = (parse(chain) as { jobs: Jobs }).jobs['close-issues']!;
  const [, program] = /^python3 - <<'CLOSE'\n([\s\S]*)\nCLOSE\n$/.exec(steps![0]!.run!) ?? [];
  const named = Object.entries(given).map(([number, issues]) => [
    number,
    issues.map((issue) => ({
      ...issue,
      state: 'OPEN',
      repository: { nameWithOwner: 'cdeust/architect-os' },
    })),
  ]);
  const folder = mkdtempSync(join(tmpdir(), 'aos-close-issues-'));
  const output = join(folder, 'output');
  writeFileSync(output, '');
  try {
    const { status, stdout, stderr } = withInput(`import os\n${GITHUB}\n${program!}\n`, (stdin) =>
      spawnSync('python3', ['-I', '-'], {
        encoding: 'utf8',
        stdio: [stdin],
        env: {
          PATH: process.env['PATH'],
          GH_TOKEN: 'a-token-of-nobody',
          GITHUB_REPOSITORY: 'cdeust/architect-os',
          GITHUB_OUTPUT: output,
          PR_NUMBERS: Object.keys(given).join(' '),
          NAMED: JSON.stringify(Object.fromEntries(named)),
          FAULT: fault,
        },
      }),
    );
    return { status, stdout, stderr, wrote: readFileSync(output, 'utf8') };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
/** What the program of close-issues does of the issues that merged pull requests name, a line each. */
function closeIssuesOf(given: Named): string[] {
  const { status, stdout, stderr } = startClosing(given, 'pass');
  assert.deepEqual([status, stderr], [0, '']);
  return stdout.trimEnd().split('\n');
}
const closeIssues = (issues: Issues): string[] => closeIssuesOf({ 7: issues });
const closed = (issue: number, by = 7): string[] => [
  `PATCH /issues/${issue}`,
  `POST /issues/${issue}/comments`,
  `#${issue} closed by #${by}`,
];
const left = (incident: number): string => `#${incident} is an incident: a person closes it`;
Then(
  'the merge of a pull request that names them closes {int} and leaves the incident {int}',
  function (issue: number, incident: number) {
    const lines = closeIssues([
      { number: issue, labels: [] },
      { number: incident, labels: ['gate', 'incident'] },
    ]);
    assert.deepEqual(lines, [...closed(issue), left(incident)]);
  },
);
Then(
  'the merges of two pull requests, by a run that was lost and by this one, close the issues of each, {int} and {int}',
  function (one: number, other: number) {
    const lines = closeIssuesOf({
      7: [{ number: one, labels: [] }],
      8: [{ number: other, labels: [] }],
    });
    assert.deepEqual(lines, [...closed(one), ...closed(other, 8)]);
  },
);
Then('the merge of a pull request that names no issue closes none', function () {
  assert.deepEqual(closeIssues([]), ['PR #7 names no issue to close']);
});
Then(
  'the merge of a pull request that names {int} issues closes each, but the last, an incident under {int} other labels',
  function (issues: number, others: number) {
    const many = Array.from({ length: others }, (_, rank) => `area-${String(rank).padStart(4, '0')}`);
    const numbers = Array.from({ length: issues }, (_, rank) => rank + 1);
    const lines = closeIssues(
      numbers.map((number) => ({
        number,
        // An issue of as many labels that is no incident is read to its end, and closed.
        labels: number === issues ? [...many, 'incident'] : number === 1 ? many : ['gate'],
      })),
    );
    assert.deepEqual(lines, [...numbers.slice(0, -1).flatMap((number) => closed(number)), left(issues)]);
  },
);

Then(
  'the merge of a pull request closes the issue {int}, a label of which holds such a byte',
  function (issue: number) {
    assert.deepEqual(closeIssues([{ number: issue, labels: ['a BYTE b'] }]), closed(issue));
  },
);

/** What GitHub says beside, or in the place of, what close-issues asks for: `answer` and `pull` are changed in place. */
const FAULTS: Record<string, string> = {
  'an error and no data': 'answer.update(data=None, errors=[{"type": "INTERNAL"}])',
  'an error beside the whole data': 'answer["errors"] = [{"type": "INTERNAL"}]',
  'an error beside a part of the data':
    'pull["closingIssuesReferences"]["nodes"].pop(); answer["errors"] = [{"type": "INTERNAL"}]',
  'an error on the second page': 'if asked["variables"]["after"]: answer["errors"] = [{"type": "INTERNAL"}]',
  'no data and no error': 'answer["data"] = None',
  'a pull request without its issues and no error': 'pull["closingIssuesReferences"] = None',
  'a merge without the one who made it and no error': 'pull["mergedBy"] = None',
  'nothing in the place of the last issue and no error':
    'if asked["variables"]["after"]: links["nodes"][-1] = None',
  'the last issue without its labels and no error':
    'if asked["variables"]["after"]: links["nodes"][-1]["labels"] = None',
};
/** One issue more than a page holds: the job reads two. */
const TWO_PAGES: Named = { 7: Array.from({ length: 101 }, (_, rank) => ({ number: rank + 1, labels: [] })) };
/** The run that the chain starts after the end of that job, given what the job wrote. */
const startedAfter = async ({ wrote }: Closing, chain: string): Promise<string> => {
  const played = await play(chain, baseScenario(), {}, {}, { 'close-issues': { wrote } });
  assert.deepEqual(played.ran.slice(-2), ['close-issues', 'decide-again']);
  return startedBy(played);
};
When('GitHub answers the job that closes the issues with {}', function (fault: string) {
  assert.ok(FAULTS[fault] !== undefined, `no fault named "${fault}"`);
  this.state['closing'] = startClosing(TWO_PAGES, FAULTS[fault]);
});
Then('the job fails, closes no issue, and its chain starts a new run', async function () {
  const closing = stored<Closing>(this, 'closing');
  assert.deepEqual([closing.status, closing.stdout], [1, '']);
  assert.equal(await startedAfter(closing, read(CHAIN)), 'run 50 after 1 min');
});
/** The same job, which says that it refuses for what it read before it reads anything. */
const settling = (): string =>
  (
    [
      [
        '    permissions:\n      issues: write\n',
        '    outputs:\n      settled: ${{ steps.close.outputs.settled }}\n',
      ],
      [
        '        env:\n          GH_TOKEN: ${{ github.token }}\n          PR_NUMBERS: ${{ needs.',
        '        id: close\n',
      ],
      [
        '              for number in os.environ["PR_NUMBERS"].split():\n',
        '              open(os.environ["GITHUB_OUTPUT"], "a").write("settled=true\\n")\n',
      ],
    ] as const
  ).reduce((chain, [before, added]) => copyWith(chain, before, added + before), read(CHAIN));
Then(
  'a copy of that job that says it is settled leaves the issues open, and its chain starts nothing',
  async () => {
    const chain = settling();
    const closing = startClosing(TWO_PAGES, FAULTS['an error and no data']!, chain);
    assert.deepEqual([closing.status, closing.stdout], [1, '']);
    assert.equal(await startedAfter(closing, chain), 'none');
  },
);
