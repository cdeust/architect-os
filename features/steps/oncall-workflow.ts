import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { type AfterMerge, runAfterMerge } from '../../tools/workflow-programs/features/steps/after-merge.js';
import {
  type Built,
  IssuesGitHub,
  issueOf,
} from '../../tools/workflow-programs/features/steps/issues-github.js';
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

const CHAIN = '.github/workflows/pipeline-after-merge.yml';
type Issues = readonly { number: number; labels: string[] }[];
/** The issues that each pull request names. */
type Named = Readonly<Record<number, Issues>>;

/** The GitHub on which the resolver merged these pull requests; `spoil` changes what it answers of the issues they name. */
function mergedOn(named: Named, spoil: (built: Built) => void = () => undefined): IssuesGitHub {
  const gitHub = new IssuesGitHub();
  for (const [number, issues] of Object.entries(named))
    gitHub.merge(
      Number(number),
      issues.map((issue) => issueOf(issue.number, { labels: issue.labels })),
    );
  gitHub.spoil = spoil;
  return gitHub;
}
const closing = (gitHub: IssuesGitHub): Promise<AfterMerge> =>
  runAfterMerge('close', gitHub, { PR_NUMBERS: [...gitHub.pulls.keys()].join(' ') });

/** What the job close-issues does of the issues that merged pull requests name: its lines, and the issues it closed. */
async function closeIssuesOf(named: Named): Promise<{ lines: string[]; closed: number[] }> {
  const gitHub = mergedOn(named);
  const { code, stdout, stderr } = await closing(gitHub);
  assert.deepEqual([code, stderr], [0, []]);
  const closed = [...gitHub.issues.values()].filter((issue) => issue.state === 'closed');
  // Each write is one of an issue that is closed, and is asked for once: closed first, then said to be.
  assert.deepEqual(
    gitHub.writes.map((write) => write.split(' ', 2).join(' ')),
    closed.flatMap(({ number }) => [
      `PATCH /repos/o/r/issues/${number}`,
      `POST /repos/o/r/issues/${number}/comments`,
    ]),
  );
  return { lines: stdout, closed: closed.map(({ number }) => number) };
}
const said = (issue: number, by = 7): string => `#${issue} closed by #${by}`;
const left = (incident: number): string => `#${incident} is an incident: a person closes it`;
Then(
  'the merge of a pull request that names them closes {int} and leaves the incident {int}',
  async (issue: number, incident: number) => {
    const named = [
      { number: issue, labels: [] },
      { number: incident, labels: ['gate', 'incident'] },
    ];
    assert.deepEqual(await closeIssuesOf({ 7: named }), {
      lines: [said(issue), left(incident)],
      closed: [issue],
    });
  },
);
Then(
  'the merges of two pull requests, by a run that was lost and by this one, close the issues of each, {int} and {int}',
  async (one: number, other: number) => {
    const named = { 7: [{ number: one, labels: [] }], 8: [{ number: other, labels: [] }] };
    assert.deepEqual(await closeIssuesOf(named), {
      lines: [said(one), said(other, 8)],
      closed: [one, other],
    });
  },
);
Then('the merge of a pull request that names no issue closes none', async () => {
  assert.deepEqual(await closeIssuesOf({ 7: [] }), { lines: ['PR #7 names no issue to close'], closed: [] });
});
Then(
  'the merge of a pull request that names {int} issues closes each, but the last, an incident under {int} other labels',
  async (issues: number, others: number) => {
    const many = Array.from({ length: others }, (_, rank) => `area-${String(rank).padStart(4, '0')}`);
    const numbers = Array.from({ length: issues }, (_, rank) => rank + 1);
    const named = numbers.map((number) => ({
      number,
      // An issue of as many labels that is no incident is read to its end, and closed.
      labels: number === issues ? [...many, 'incident'] : number === 1 ? many : ['gate'],
    }));
    const closed = numbers.slice(0, -1);
    assert.deepEqual(await closeIssuesOf({ 7: named }), {
      lines: [...closed.map((number) => said(number)), left(issues)],
      closed,
    });
  },
);

Then(
  'the merge of a pull request closes the issue {int}, a label of which holds such a byte',
  async (issue: number) => {
    assert.deepEqual(await closeIssuesOf({ 7: [{ number: issue, labels: ['a BYTE b'] }] }), {
      lines: [said(issue)],
      closed: [issue],
    });
  },
);

/** The failure of GitHub, in its own words: https://github.com/octokit/plugin-retry.js, src/wrap-request.ts. */
const BROKEN = [{ message: 'Something went wrong while executing your query on 2026-12-24T10:00:00Z.' }];
/** What GitHub says when the token may not read what is asked: a new run would come to the same. */
const FORBIDDEN = [{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }];
const linksOf = ({ pull }: Built) => pull['closingIssuesReferences'] as { nodes: unknown[] };
const onSecond = (act: (built: Built) => void) => (built: Built) => {
  if (built.after !== null) act(built);
};
/** What GitHub says beside, or in the place of, what close-issues asks for: the answer is changed in place. */
const FAULTS: Record<string, (built: Built) => void> = {
  'an error and no data': ({ answer }) => Object.assign(answer, { data: null, errors: BROKEN }),
  'an error beside the whole data': ({ answer }) => (answer.errors = BROKEN),
  'an error beside a part of the data': (built) => {
    linksOf(built).nodes.pop();
    built.answer.errors = BROKEN;
  },
  'an error on the second page': onSecond(({ answer }) => (answer.errors = BROKEN)),
  'no data and no error': ({ answer }) => (answer.data = null),
  'nothing at all': ({ answer }) => delete answer.data,
  'a pull request without its issues and no error': ({ pull }) => (pull['closingIssuesReferences'] = null),
  'a merge without the one who made it and no error': ({ pull }) => (pull['mergedBy'] = null),
  'nothing in the place of the last issue and no error': onSecond(
    (built) => (linksOf(built).nodes[linksOf(built).nodes.length - 1] = null),
  ),
  'the last issue without its labels and no error': onSecond(
    (built) => ((linksOf(built).nodes.at(-1) as { labels: unknown }).labels = null),
  ),
  'a refusal and no data': ({ answer }) => Object.assign(answer, { data: null, errors: FORBIDDEN }),
  'a refusal beside the whole data': ({ answer }) => (answer.errors = FORBIDDEN),
  'a refusal on the second page': onSecond(({ answer }) => (answer.errors = FORBIDDEN)),
};
/** One issue more than a page holds: the job reads two. */
const TWO_PAGES: Named = { 7: Array.from({ length: 101 }, (_, rank) => ({ number: rank + 1, labels: [] })) };
/** The run that the chain starts after the end of that job, given what the job wrote. */
const startedAfter = async (chain: string, { outputs }: AfterMerge): Promise<string> => {
  const played = await play(chain, baseScenario(), {}, {}, { 'close-issues': { wrote: outputs } });
  assert.deepEqual(played.ran.slice(-2), ['close-issues', 'decide-again']);
  return startedBy(played);
};
When('GitHub answers the job that closes the issues with {}', async function (fault: string) {
  const spoil = FAULTS[fault];
  assert.ok(spoil !== undefined, `no fault named "${fault}"`);
  const gitHub = mergedOn(TWO_PAGES, spoil);
  this.state['closing'] = await closing(gitHub);
  assert.deepEqual(gitHub.writes, []);
});
Then('the job fails, closes no issue, and its chain starts a new run', async function () {
  const ended = stored<AfterMerge>(this, 'closing');
  assert.deepEqual([ended.code, ended.stdout], [1, []]);
  assert.equal(await startedAfter(read(CHAIN), ended), 'run 50 after 1 min');
});
Then('the job fails, closes no issue, and its chain starts nothing', async function () {
  const ended = stored<AfterMerge>(this, 'closing');
  assert.deepEqual([ended.code, ended.stdout], [1, []]);
  assert.equal(await startedAfter(read(CHAIN), ended), 'none');
});
Then('a copy of the chain whose job close-issues hides that it is settled starts a new run', async () => {
  const refused = await closing(mergedOn(TWO_PAGES, FAULTS['a refusal and no data']));
  const hidden = copyWith(
    read(CHAIN),
    '      settled: ${{ steps.close.outputs.settled }}\n',
    '      other: none\n',
  );
  assert.equal(await startedAfter(hidden, refused), 'run 50 after 1 min');
});
