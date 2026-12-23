import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { withInput } from '@architect-os/sandbox/child-input';
import { ROOT, Then } from './helpers.js';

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
  const gate = 'ALERT GH_TOKEN READING REVERT ROLLBACK';
  assert.deepEqual(entriesOf(bands), [
    ['report', 'gate', '', gate.replace('GH_', 'DIAGNOSIS GH_')],
    ['report', 'gate', 'failure()', gate],
    ['returned', 'returned', '', 'GH_TOKEN PLAN RESULT ROLLBACK'],
  ]);
  assert.deepEqual(entriesOf(live), [
    ['read', 'version', '', 'GH_TOKEN'],
    ['judge', 'judge', '', 'GH_TOKEN TAG'],
    ['report', 'live', '', 'DIAGNOSIS FAILURES GH_TOKEN STATE TAG'],
    ['report', 'live', 'failure()', 'FAILURES GH_TOKEN STATE TAG'],
  ]);
  assert.deepEqual(entriesOf(oncall), [
    ['decide', 'decide', '', 'GH_TOKEN'],
    ['confirm', 'confirm', '', 'BEFORE GH_TOKEN RESULT WHY'],
    ['draft', 'thread', '', 'GH_TOKEN'],
    ['learn', 'learn', '', 'GH_TOKEN LESSON'],
  ]);
  const [said] = (bands['report']?.steps ?? []).flatMap((step) => step.env?.['DIAGNOSIS'] ?? []);
  assert.equal(said, "${{ needs.hold.result == 'success' && needs.diagnose.outputs.diagnosis || '' }}");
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

const FALLBACK = '      - name: Say it without the explanation\n        if: failure()\n        env:\n';
const CHANGES: Record<string, [keyof Texts, string, string]> = {
  'an answer of the diagnosis that was refused': ['bands.yml', "needs.hold.result == 'success' && ", ''],
  'no report once the answer of the model stops it': ['live.yml', '        if: failure()\n', ''],
  'the answer of the model in the report without it': [
    'live.yml',
    FALLBACK,
    `${FALLBACK}          DIAGNOSIS: \${{ needs.diagnose.outputs.diagnosis }}\n`,
  ],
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

/** `urlopen` of the program of close-issues, on one merged pull request; it prints each change it is asked for. */
const GITHUB = `
import io, json, urllib.request
NAMED = json.loads(os.environ["NAMED"])
def urlopen(request, timeout):
    if request.full_url.endswith("/graphql"):
        answer = {"data": {"repository": {"pullRequest": {"merged": True, "mergedBy": {"login": "github-actions"},
            "closingIssuesReferences": {"pageInfo": {"hasNextPage": False}, "nodes": NAMED}}}}}
        assert "labels(first: 100) { nodes { name } }" in json.loads(request.data)["query"]
    else:
        answer = {}
        print(request.method, request.full_url.removeprefix("https://api.github.com/repos/cdeust/architect-os"))
    return io.BytesIO(json.dumps(answer).encode())
urllib.request.urlopen = urlopen
`;
Then(
  'the merge of a pull request that names them closes {int} and leaves the incident {int}',
  function (issue, incident) {
    const text = read('.github/workflows/pipeline-after-merge.yml');
    const { steps } = (parse(text) as { jobs: Jobs }).jobs['close-issues']!;
    const [, program] = /^python3 - <<'CLOSE'\n([\s\S]*)\nCLOSE\n$/.exec(steps![0]!.run!) ?? [];
    const named = [issue, incident].map((number: number) => ({
      number,
      state: 'OPEN',
      repository: { nameWithOwner: 'cdeust/architect-os' },
      labels: { nodes: number === incident ? [{ name: 'gate' }, { name: 'incident' }] : [] },
    }));
    const { status, stdout, stderr } = withInput(`import os\n${GITHUB}\n${program!}\n`, (stdin) =>
      spawnSync('python3', ['-I', '-'], {
        encoding: 'utf8',
        stdio: [stdin],
        env: {
          PATH: process.env['PATH'],
          GH_TOKEN: 'a-token-of-nobody',
          GITHUB_REPOSITORY: 'cdeust/architect-os',
          PR_NUMBER: '7',
          NAMED: JSON.stringify(named),
        },
      }),
    );
    assert.deepEqual([status, stderr], [0, '']);
    assert.deepEqual(stdout.trimEnd().split('\n'), [
      `PATCH /issues/${issue}`,
      `POST /issues/${issue}/comments`,
      `#${issue} closed by #7`,
      `#${incident} is an incident: a person closes it`,
    ]);
  },
);
