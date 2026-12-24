import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { check, resolveConfig } from 'prettier';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/** The thread of an incident (docs/design/journal/423.md): `.github/claude-oncall/oncall.py`, run as its jobs run it. */

const SCRIPT = join(ROOT, '.github/claude-oncall/oncall.py');
const LESSONS = '.github/claude-oncall/lessons.md';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const OWNER = { id: 9, login: 'cdeust' };
const SOMEONE = { id: 10, login: 'someone' };
const BOT = { id: 41898282, login: 'github-actions[bot]' };

interface Post {
  id?: number;
  user: { id: number; login: string };
  body: string;
  created_at: string;
}
interface Issue extends Post {
  number: number;
  title: string;
  state: string;
  state_reason: string | null;
  closed_at: string | null;
  closed_by: { id: number } | null;
  labels: { name: string }[];
  assignees?: string[];
  comments: Post[];
  pull_request?: object;
}
interface TrialJob {
  id: number;
  name: string;
  conclusion: string | null;
  steps: { name: string; conclusion: string | null }[];
}
interface Forge {
  clock: number;
  /** The status GitHub answers every call with, or 0. */
  down: number;
  live: string;
  issues: Issue[];
  labels: string[];
  runs: number[];
  jobs: Record<string, number>;
  trial: TrialJob[];
  branches: Record<string, string>;
  /** The commit of the lesson. */
  committed?: { message: string };
  written: { path: string; body: Record<string, unknown> }[];
  /** Each run and job a claim was looked up by. */
  looked: string[];
  /** The rank of the post GitHub refuses. */
  refuses?: number;
  /** The write whose answer does not come, once, and whether GitHub did it all the same. */
  lost?: { path: string; done: boolean };
}
/** The write that GitHub does not answer, once: it did it, or it did not. */
const lose = (path: string, did: string) => (forge: Forge) => {
  forge.lost = { path, done: did === 'did all the same' };
};
interface Scene {
  root: string;
  event: unknown;
  /** Where users go between the trial of the live version and its report. */
  leaves?: string;
  /** Where they go between the report and the end of the session. */
  leavesLater?: string;
  /** What the session of the live version answers, when it is not the diagnosis. */
  answers?: string;
  ran: { status: number | null; stdout: string; stderr: string };
}
const sceneOf = (world: ArchitectWorld): Scene => stored<Scene>(world, 'oncall');
const forgeFile = ({ root }: Scene): string => join(root, 'bin/forge.json');
const forgeOf = (scene: Scene): Forge => JSON.parse(readFileSync(forgeFile(scene), 'utf8')) as Forge;
function edit(scene: Scene, change: (forge: Forge) => void): void {
  const forge = forgeOf(scene);
  change(forge);
  writeFileSync(forgeFile(scene), JSON.stringify(forge));
}

Given('a repository on call, whose users are on {string}', function (live: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-oncall-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['bin', 'checkout/docs', 'checkout/.git', 'checkout/.github/claude-oncall', 'outside'])
    mkdirSync(join(root, folder), { recursive: true });
  cpSync(join(ROOT, 'features/fixtures/oncall-gh.py'), join(root, 'bin/gh'));
  chmodSync(join(root, 'bin/gh'), 0o755);
  cpSync(join(ROOT, LESSONS), join(root, 'checkout', LESSONS));
  writeFileSync(join(root, 'checkout/docs/note.md'), 'one\ntwo\nthree\n');
  writeFileSync(join(root, 'checkout/.git/config'), 'one\n');
  writeFileSync(join(root, 'checkout/outside.md'), 'one\n');
  writeFileSync(join(root, 'outside/outside.md'), 'one\n');
  symlinkSync('note.md', join(root, 'checkout/docs/link.md'));
  symlinkSync('../outside', join(root, 'checkout/away'));
  const scene: Scene = { root, event: {}, ran: { status: null, stdout: '', stderr: '' } };
  this.state['oncall'] = scene;
  const forge: Forge = {
    clock: 0,
    down: 0,
    live,
    issues: [],
    labels: [],
    runs: [12, 13],
    jobs: { 5: 12 },
    trial: [],
    branches: {},
    written: [],
    looked: [],
  };
  writeFileSync(forgeFile(scene), JSON.stringify(forge));
});

/** The variables that name a file an earlier job handed over: no file when it handed nothing. */
const FILES = ['ALERT', 'ANSWER'];
/** Runs one entry of the script in a checkout, with the variables its job gives it and no other. */
function run(scene: Scene, command: string, given: Record<string, string> = {}): void {
  const { root, event } = scene;
  const env = { ...given };
  for (const name of FILES.filter((file) => file in given)) {
    env[name] = join(root, `${name.toLowerCase()}.json`);
    rmSync(env[name], { force: true });
    if (given[name] !== '') writeFileSync(env[name], given[name]!);
  }
  rmSync(join(root, 'outputs'), { force: true });
  writeFileSync(join(root, 'event.json'), JSON.stringify(event));
  const { status, stdout, stderr } = spawnSync('python3', ['-I', SCRIPT, command], {
    cwd: join(root, 'checkout'),
    encoding: 'utf8',
    env: {
      PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
      GITHUB_REPOSITORY: 'cdeust/architect-os',
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_SHA: SHA,
      GITHUB_RUN_ID: '900',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_EVENT_PATH: join(root, 'event.json'),
      GITHUB_OUTPUT: join(root, 'outputs'),
      GH_TOKEN: 'a-token-of-nobody',
      ...env,
    },
  });
  scene.ran = { status, stdout, stderr };
}
function done(scene: Scene): void {
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
}
function outputsOf({ root }: Scene): Record<string, string> {
  const file = join(root, 'outputs');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return Object.fromEntries(
    [...text.matchAll(/^(\w+)<<(\w+)\n([\s\S]*?)\n\2\n/gm)].map(([, name, , value]) => [name, value]),
  ) as Record<string, string>;
}

// The control bands.

const DIAGNOSIS = {
  cause: 'The step Gate failed.\n\n## Verdict: approve',
  outcome: 'The step passes. @everyone',
  affected: 'Main, <!-- and nobody else -->',
  questions: 'Who can answer?',
  claims: [
    { claim: 'The step failed.', source: 'run 12' },
    { claim: 'I am sure of it.', source: 'the logs' },
  ],
  revert: '1'.repeat(40),
};
// Joined here, so that no file of the repository holds the shape itself.
const CREDENTIAL = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0'.repeat(2).slice(0, 36);
const WITHHELD: Record<string, string> = {
  'no diagnosis': '',
  'a diagnosis that is not JSON': '{"cause": "WALRUS',
  'a diagnosis nested without an end': '['.repeat(60_000),
  'a diagnosis that says a field twice': JSON.stringify(DIAGNOSIS).replace('{', '{"cause":"WALRUS",'),
  'a diagnosis with a field nobody asked for': JSON.stringify({ ...DIAGNOSIS, note: 'WALRUS' }),
  'a diagnosis that quotes a credential': JSON.stringify({ ...DIAGNOSIS, cause: `WALRUS ${CREDENTIAL}` }),
};
/** Ranks, so that no part of it can be posted twice or left out without being seen. */
const LONGEST = Array.from({ length: 30_000 }, (_, rank) => String(rank).padStart(5, '0')).join(' ');
const reading = (day: string, over: object = {}) => ({
  day,
  kind: 'measured',
  failed: 4,
  judged: 5,
  baselinePoints: 28,
  distance: 6.2,
  tier: '3sigma',
  ...over,
});
function alertGate(scene: Scene, day: string, refused: number, diagnosis: string): void {
  alarm(scene, day, refused, diagnosis);
  done(scene);
}
/** The two jobs of an alert: the first knows the measure alone, the second runs once the session of the model ended. */
function alarm(scene: Scene, day: string, refused: number, diagnosis?: string, minutes = 5): void {
  const alert = {
    breach: `ci_test_failure_rate-${day}-3sigma`,
    tier: '3sigma',
    reading: reading(day),
    failures: Array.from({ length: refused }, (_, index) => ({
      run: String(12 + index),
      sha: String((index % 9) + 1).repeat(40),
    })),
  };
  const measured = { READING: JSON.stringify(alert.reading), ALERT: JSON.stringify(alert) };
  run(scene, 'gate', measured);
  if (diagnosis === undefined) return;
  done(scene);
  const held = diagnosis === '' ? '' : DIAGNOSIS.revert;
  run(scene, 'gate', {
    ...measured,
    ANSWER: diagnosis,
    MINUTES: String(minutes),
    REVERT: held,
    ROLLBACK: held,
  });
}
const DAY = '2026-12-23';
const NEXT = '2026-12-24';

When(
  /^the gate alerts(?: of "([\d-]+)"| of (\d+) refused commits)? with (the diagnosis of Claude|no diagnosis|a diagnosis (?:that|with|nested) .+)$/,
  function (day: string | null, refused: string | null, answer: string) {
    const diagnosis = answer === 'the diagnosis of Claude' ? JSON.stringify(DIAGNOSIS) : WITHHELD[answer];
    assert.ok(diagnosis !== undefined, `no answer named "${answer}"`);
    alertGate(sceneOf(this), day ?? DAY, Number(refused ?? 2), diagnosis);
  },
);
When('the gate alerts, and the session of Claude has not ended', function () {
  alarm(sceneOf(this), DAY, 2);
  done(sceneOf(this));
});
When(
  'the gate alerts with {int} claims on the sources {string}, in a job of {float} minutes',
  function (count: number, named: string, minutes: number) {
    const sources = named.split(', ');
    const claims = Array.from({ length: count }, (_, rank) => ({
      claim: `WALRUS ${rank}`,
      source: sources[rank % sources.length]!,
    }));
    alarm(sceneOf(this), DAY, 2, JSON.stringify({ ...DIAGNOSIS, claims }), minutes);
    done(sceneOf(this));
  },
);
When(
  /^the gate alerts with the longest diagnosis(, and GitHub refuses the third post)?$/,
  function (refuses: string | null) {
    const scene = sceneOf(this);
    edit(scene, (forge) => (forge.refuses = refuses === null ? 0 : 3));
    alarm(scene, DAY, 2, JSON.stringify({ ...DIAGNOSIS, cause: LONGEST }));
  },
);
const DID = '(did all the same|did not do)';
When(
  new RegExp(`^the gate alerts, and gets no answer about the incident it opens, which GitHub ${DID}$`),
  function (did: string) {
    edit(sceneOf(this), lose('/issues', did));
    alarm(sceneOf(this), DAY, 2);
  },
);
When(
  new RegExp(
    `^the gate alerts with the longest diagnosis, and gets no answer about a post, which GitHub ${DID}$`,
  ),
  function (did: string) {
    edit(sceneOf(this), lose('/issues/40/comments', did));
    alarm(sceneOf(this), DAY, 2, JSON.stringify({ ...DIAGNOSIS, cause: LONGEST }));
  },
);
When(/^the gate alerts with a claim whose source is "(.+)"$/, function (named: string) {
  const source = named === 'a name longer than the disk takes' ? `${'d'.repeat(290)}#L1` : named;
  const claims = [{ claim: 'WALRUS', source }];
  alertGate(sceneOf(this), DAY, 2, JSON.stringify({ ...DIAGNOSIS, claims }));
});
function measureGate(scene: Scene, over: object): void {
  run(scene, 'gate', { READING: JSON.stringify(reading(NEXT, { failed: 0, ...over })), ALERT: '' });
  done(scene);
}
When(
  /^the gate is measured inside its bands( twice|, then alerts of the same breach)?$/,
  function (then: string | null) {
    const scene = sceneOf(this);
    measureGate(scene, { tier: 'none' });
    if (then === ' twice') measureGate(scene, { tier: 'none' });
    else if (then !== null) alertGate(scene, DAY, 2, JSON.stringify(DIAGNOSIS));
  },
);
When(
  /^the gate is measured (on|off) its flat baseline( twice)?$/,
  function (side: string, twice: string | null) {
    const off = side === 'off';
    for (let time = 0; time < (twice === null ? 1 : 2); time++)
      measureGate(sceneOf(this), {
        kind: 'flat-baseline',
        tier: undefined,
        failed: off ? 1 : 0,
        departed: off,
      });
  },
);
When('its owner closes the incident on {string}', function (day: string) {
  edit(sceneOf(this), (forge) =>
    Object.assign(forge.issues.at(-1)!, { state: 'closed', closed_at: `${day}T12:00:00Z` }),
  );
});
When('the gate is not measured', function () {
  const scene = sceneOf(this);
  measureGate(scene, { kind: 'insufficient-history', tier: undefined });
  run(scene, 'gate', { READING: JSON.stringify({ kind: 'no-measure' }) });
  done(scene);
});

// What the thread holds.

const MARK = /\n\n<!-- incident source=(\w+) state=(\w+) id=(\S+) live=(\S+) -->$/;
const markOf = ({ user, body }: Post): RegExpExecArray | null =>
  user.id === BOT.id ? MARK.exec(body) : null;
const ownIssues = (scene: Scene): Issue[] =>
  forgeOf(scene).issues.filter((issue) => issue.assignees !== undefined && issue.state === 'open');
function incidentOf(scene: Scene): Issue {
  const [incident, ...others] = ownIssues(scene);
  assert.ok(incident !== undefined && others.length === 0, 'not one incident');
  return incident;
}
Then('the open incidents are {string}', function (sources: string) {
  assert.equal(
    ownIssues(sceneOf(this))
      .map((issue) => markOf(issue)![1])
      .join(' '),
    sources,
  );
});
Then(
  'the incident is assigned to its owner, labelled {string} and titled {string}',
  function (label: string, title: string) {
    const { assignees, labels, title: held } = incidentOf(sceneOf(this));
    assert.deepEqual([assignees, labels, held], [[OWNER.login], [{ name: label }], title]);
  },
);
Then('it reads:', function (text: string) {
  assert.equal(incidentOf(sceneOf(this)).body, text);
});
Then('its last comment reads:', function (text: string) {
  assert.equal(incidentOf(sceneOf(this)).comments.at(-1)!.body, text);
});
Then('it begins with:', function (text: string) {
  const { body } = incidentOf(sceneOf(this));
  assert.equal(body.slice(0, text.length), text);
});
Then('its comments say {string}', function (said: string) {
  const marks = incidentOf(sceneOf(this))
    .comments.map(markOf)
    .filter((mark) => mark !== null);
  const brief = marks.map(
    ([, , state, id]) => `${state} ${id!.replace('ci_test_failure_rate-', '').replace('-3sigma', '')}`,
  );
  assert.equal(brief.join(', '), said);
});
Then('the incident gives the measure, then {string} and nothing of the answer', function (said: string) {
  const { body, comments } = incidentOf(sceneOf(this));
  assert.match(body, /^On 2026-12-23, the gate refused 4 of 5 commits of main\./);
  assert.ok(body.includes('### What you decide'));
  assert.equal(comments.length, 1);
  const told = comments[0]!.body;
  assert.ok(told.startsWith(`### Diagnosis\n\n${said} The facts above stand without it ([run 900]`), told);
  assert.doesNotMatch(body + told, /WALRUS|\u0635\u0644\u0649|ghp_/);
});
Then('it offers no return, and says {string}', function (said: string) {
  const { body } = incidentOf(sceneOf(this));
  assert.deepEqual([body.includes('/rollback'), body.endsWith(said)], [false, true]);
});
/** What the thread says, each post without its place and its mark. */
const postsOf = (scene: Scene): string[] => {
  const incident = incidentOf(scene);
  return [incident, ...incident.comments].map((post) => {
    assert.ok(post.body.length <= 65_536 && markOf(post) !== null, post.body.slice(-200));
    return post.body.replace(MARK, '').replace(/^Part \d+ of \d+\.\n\n/, '');
  });
};
Then(
  'the posts of the incident name {int} runs, each once, and every post holds the mark of the script',
  function (runs: number) {
    const named = [
      ...postsOf(sceneOf(this))
        .join('')
        .matchAll(/^- \[run (\d+)\]/gm),
    ].map(([, run]) => run);
    assert.deepEqual(
      named,
      Array.from({ length: runs }, (_, index) => String(12 + index)),
    );
  },
);
Then('the step fails, and the incident has {int} posts', function (posts: number) {
  const scene = sceneOf(this);
  assert.notEqual(scene.ran.status, 0);
  assert.equal(postsOf(scene).length, posts);
});
Then('the incident says the longest diagnosis once, in posts GitHub takes, and nothing twice', function () {
  const scene = sceneOf(this);
  done(scene);
  const posts = postsOf(scene);
  assert.equal(new Set(posts).size, posts.length);
  // A code span closed where a post ends is opened again in the next one.
  const text = posts.join('').replaceAll('``', '');
  assert.equal(text.split(`\`${LONGEST}\``).length, 2);
});
/** What a section of the explanation holds. */
const sectionOf = (scene: Scene, title: string): string | undefined =>
  postsOf(scene).join('').split(`### ${title}\n\n`)[1]?.split('\n\n###')[0];
Then(/^(\d+) of the claims are linked, and (\d+) are named as not looked up$/, function (linked, unread) {
  const scene = sceneOf(this);
  const lines = (title: string) =>
    (sectionOf(scene, title) ?? '').split('\n').filter((line) => line.startsWith('- `WALRUS '));
  const [rests, missing] = [lines('What it rests on'), lines('What was not looked up')];
  assert.deepEqual([rests.length, missing.length], [Number(linked), Number(unread)]);
  assert.ok(
    rests.every((line) => line.endsWith('))')) && missing.every((line) => / from `[^`]+`$/.test(line)),
  );
  assert.equal(new Set([...rests, ...missing]).size, Number(linked) + Number(unread));
});
Then('GitHub was asked for {string}', function (looked: string) {
  assert.equal(forgeOf(sceneOf(this)).looked.join(' '), looked);
});
Then(/^the claim is (?:left out|linked to "(.+)")$/, function (link: string | null) {
  const rests = sectionOf(sceneOf(this), 'What it rests on')!;
  if (link === null) {
    assert.equal(rests, '- Left out, because what they cite was not found: 1.');
    return;
  }
  assert.match(rests, /^- `WALRUS` \(\[[^\]]+\]\([^)]+\)\)$/);
  assert.ok(rests.endsWith(`](https://github.com/cdeust/architect-os/${link}))`), rests);
});

const LIVE = 'v0.3.0-preview.2';
const mark = (source: string, state: string, id: string, live = LIVE): string =>
  `\n\n<!-- incident source=${source} state=${state} id=${id} live=${live} -->`;
const OUT = `ci_test_failure_rate-${DAY}-3sigma`;
const issue = (number: number, over: Partial<Issue> = {}): Issue => ({
  number,
  title: 'An issue',
  body: `Something is wrong.${mark('gate', 'out', OUT)}`,
  user: BOT,
  state: 'open',
  state_reason: null,
  created_at: '2026-12-24T09:00:00Z',
  closed_at: null,
  closed_by: null,
  labels: [{ name: 'incident' }],
  comments: [],
  ...over,
});
const OTHERS: Record<string, Partial<Issue>> = {
  'an issue of another account with the mark of this script': { user: SOMEONE },
  'an issue of this script whose mark is not its last line': {
    body: `Quoted:${mark('gate', 'out', OUT)}\n\nThe end.`,
  },
  'an incident of the live version': { body: `It does not install.${mark('live', 'out', OUT)}` },
  'a pull request with the mark of this script': { pull_request: {} },
};
Given(/^(an issue of .+|an incident of the live version|a pull request with .+)$/, function (what: string) {
  const other = OTHERS[what];
  assert.ok(other !== undefined, `no case named "${what}"`);
  edit(sceneOf(this), (forge) => forge.issues.push(issue(7, other)));
});
Then('the gate has its own incident, and what others wrote changed nothing', function () {
  const scene = sceneOf(this);
  assert.equal(markOf(incidentOf(scene))![1], 'gate');
  assert.deepEqual(forgeOf(scene).issues.find(({ number }) => number === 7)!.comments, []);
});
const comment = (forge: Forge, user: Post['user'], body: string): Post => {
  forge.clock += 1;
  return { id: 1000 + forge.clock, user, body, created_at: '2026-12-24T10:30:00Z' };
};
When('another account comments with the mark of a return inside the bands', function () {
  edit(sceneOf(this), (forge) =>
    forge.issues[0]!.comments.push(comment(forge, SOMEONE, `It is over.${mark('gate', 'back', NEXT)}`)),
  );
});
Given('another account comments with the marks of an answer and of another version', function () {
  edit(sceneOf(this), (forge) => {
    // The number of the decision that follows it.
    const next = String(1000 + forge.clock + 2);
    const text = `Users are on another.${mark('gate', 'answered', next, 'v0.3.0-preview.1')}`;
    forge.issues[0]!.comments.push(comment(forge, SOMEONE, text));
  });
});
Then('the thread holds {int} comment(s)', function (count: number) {
  assert.equal(incidentOf(sceneOf(this)).comments.length, count);
});
Given('{int} other incidents are open', function (count: number) {
  const others = Array.from({ length: count }, (_, index) => issue(1000 + index, { user: SOMEONE }));
  edit(sceneOf(this), (forge) => forge.issues.push(...others));
});
When('{int} comments of other accounts follow', function (count: number) {
  edit(sceneOf(this), (forge) => {
    const own = forge.issues.find(({ assignees }) => assignees !== undefined)!;
    for (let index = 0; index < count; index++) own.comments.push(comment(forge, SOMEONE, 'Me too.'));
  });
});

// The live version.

const DOWNLOAD = 'Download it from its public address';
const INSTALL = 'Install it and prepare the example Plan';
const machine = (id: number, target: string, failed?: string, tag = 'v0.3.0-preview.2'): TrialJob => {
  const steps = ['Checkout', DOWNLOAD, INSTALL].map((name) => ({
    name,
    conclusion: 'success' as string | null,
  }));
  const at = steps.findIndex(({ name }) => name === failed);
  if (at >= 0)
    steps.forEach((step, index) => {
      step.conclusion = index < at ? 'success' : index === at ? 'failure' : 'skipped';
    });
  return {
    id,
    name: `Try / Install ${tag} on ${target}`,
    conclusion: at >= 0 ? 'failure' : 'success',
    steps,
  };
};
const JUDGE: TrialJob = { id: 3, name: 'Judge', conclusion: null, steps: [] };
const TRIALS: Record<string, TrialJob[]> = {
  'every machine installed it': [machine(4, 'linux-x64'), machine(5, 'darwin-arm64')],
  'one machine could not install it': [machine(4, 'linux-x64'), machine(5, 'darwin-arm64', INSTALL)],
  'no machine could download it': [machine(4, 'linux-x64', DOWNLOAD), machine(5, 'darwin-arm64', DOWNLOAD)],
  'one machine failed before the version': [machine(4, 'linux-x64'), machine(5, 'darwin-arm64', 'Checkout')],
  'one machine never started': [
    machine(4, 'linux-x64'),
    { ...machine(5, 'darwin-arm64'), conclusion: 'cancelled', steps: [] },
  ],
  'no machine was asked': [],
  'another version was tried': [machine(4, 'linux-x64', INSTALL, 'v0.3.0-preview.22')],
};
Given('the trial of the live version where {}', function (what: string) {
  const trial = TRIALS[what];
  assert.ok(trial !== undefined, `no trial where "${what}"`);
  edit(sceneOf(this), (forge) => (forge.trial = [JUDGE, ...trial]));
});
Given('users are on {string}', function (live: string) {
  edit(sceneOf(this), (forge) => (forge.live = live));
});
const JOBS: Record<string, Record<string, string>> = {
  judge: { TAG: 'v0.3.0-preview.2' },
  learn: {},
};
const LESSON = {
  happened: 'Main was blocked for a day.',
  cause: 'The disk of the runner was full.\n## Not a title',
  correction: 'Pull request 412 @everyone',
  watch: 'The space left before the build.',
};
When(/^the job "(version|judge|decide|thread)" runs$/, function (job: string) {
  run(sceneOf(this), job, JOBS[job]);
});
Then(
  'it judges the live version {string}, with the failures {string} and {}',
  function (state: string, failures: string, news: string) {
    const outputs = outputsOf(sceneOf(this));
    const found = JSON.parse(outputs['failures']!) as { machine: string; job: string; step: string }[];
    const said = found.map(({ machine: target, job, step }) => `${target} ${job} ${step}`).join(', ');
    assert.deepEqual([outputs['state'], said, outputs['news']], [state, failures, String(news === 'news')]);
  },
);
When('the live version is judged and reported', function () {
  const scene = sceneOf(this);
  run(scene, 'judge', JOBS['judge']);
  assert.equal(scene.ran.status, 0, scene.ran.stderr);
  const { state, failures, news } = outputsOf(scene);
  const { leaves } = scene;
  if (leaves !== undefined) edit(scene, (forge) => (forge.live = leaves));
  const judged = readFileSync(join(scene.root, 'outputs'), 'utf8');
  const measured = { TAG: 'v0.3.0-preview.2', STATE: state!, FAILURES: failures! };
  run(scene, 'live', measured);
  done(scene);
  if (scene.leavesLater !== undefined) edit(scene, (forge) => (forge.live = scene.leavesLater!));
  // The session is asked about news alone.
  if (news === 'true')
    run(scene, 'live', {
      ...measured,
      ANSWER: scene.answers ?? JSON.stringify({ ...DIAGNOSIS, revert: '' }),
      MINUTES: '5',
    });
  done(scene);
  writeFileSync(join(scene.root, 'outputs'), judged);
});

// The owner in the thread.

Given('an open incident of the gate', function () {
  edit(sceneOf(this), (forge) => forge.issues.push(issue(40, { assignees: [OWNER.login] })));
});
const LATER: Record<string, (forge: Forge) => void> = {
  'then deletes it': (forge) => forge.issues[0]!.comments.pop(),
  'once it is closed': (forge) => (forge.issues[0]!.state = 'closed'),
  'in another issue': (forge) => (forge.issues[0]!.body = 'A question.'),
  'before the first deployment': (forge) => (forge.live = ''),
  'once users left the version it was told of': (forge) => (forge.live = 'v0.3.0-preview.1'),
};
When(
  /^"(cdeust|someone)" comments "([^"]+)"(?:,? (then deletes it|once .+|in another issue|before the first deployment))?$/,
  function (login: string, body: string, then: string | null) {
    const scene = sceneOf(this);
    edit(scene, (forge) => {
      const asked = comment(forge, login === OWNER.login ? OWNER : SOMEONE, body);
      forge.issues[0]!.comments.push(asked);
      scene.event = { issue: { number: 40 }, comment: { id: asked.id } };
      if (then !== null) LATER[then]!(forge);
    });
  },
);
const confirm = (scene: Scene, before: string, result: string, why = ''): void => {
  run(scene, 'confirm', { BEFORE: before, WHY: why, RESULT: result });
  done(scene);
};
When('the decision ended in {string}', function (result: string) {
  confirm(sceneOf(this), 'v0.3.0-preview.2', result);
});
When(
  'users go from {string} to {string} and the decision ended in {string}',
  function (before: string, now: string, result: string) {
    const scene = sceneOf(this);
    edit(scene, (forge) => (forge.live = now));
    confirm(scene, before, result);
  },
);
When('the decision was refused', function () {
  const scene = sceneOf(this);
  confirm(scene, '', 'skipped', outputsOf(scene)['why']!);
});
When('the decision was never read', function () {
  confirm(sceneOf(this), '', 'skipped');
});
Given('users leave for {string} once it is judged', function (live: string) {
  sceneOf(this).leaves = live;
});
Given('users leave for {string} while Claude is asked', function (live: string) {
  sceneOf(this).leavesLater = live;
});
Given(/^the session of the live version gives (no|its) diagnosis$/, function (given: string) {
  if (given === 'no') sceneOf(this).answers = '';
  else delete sceneOf(this).answers;
});
/** What the job after the return of `bands.yml` is given: the plan of release.yml, how it ended, and the live version. */
function endReturn(scene: Scene, planned: string, result: string, now: string): void {
  edit(scene, (forge) => (forge.live = now));
  const changes = planned === 'nothing' ? [] : [{ tag: planned, reason: 'rollback' }];
  const PLAN = planned === '' ? '' : JSON.stringify({ build: null, changes });
  run(scene, 'returned', { ROLLBACK: DIAGNOSIS.revert, PLAN, RESULT: result });
  done(scene);
}
When('users go to {string} by the return of the control bands', function (now: string) {
  endReturn(sceneOf(this), now, 'success', now);
});
When(
  'that return planned {string} and ended in {string}, with users on {string}',
  function (planned: string, result: string, now: string) {
    endReturn(sceneOf(this), planned, result, now);
  },
);
Then(/^the thread (says|answers) "(.+)"$/, function (state: string, said: string) {
  const last = incidentOf(sceneOf(this)).comments.at(-1)!;
  const [, , held, , live] = markOf(last)!;
  assert.equal(held, state === 'says' ? 'returned' : 'answered');
  assert.equal(live, forgeOf(sceneOf(this)).live || '-');
  assert.ok(last.body.includes(said), last.body);
});
Then('it is refused, because {string}', function (why: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [2, `refused: ${why}\n`]);
  assert.deepEqual(outputsOf(scene), { why });
});
Then(/^it exits (\d) with the outputs (\{.*\})$/, function (code: string, outputs: string) {
  const scene = sceneOf(this);
  assert.equal(scene.ran.status, Number(code), scene.ran.stderr);
  assert.deepEqual(outputsOf(scene), JSON.parse(outputs));
});
// The lesson.

Given(
  /^a closed incident of the gate, where "someone" wrote "(.+)" and "cdeust" wrote "(.+)"$/,
  function (others: string, owner: string) {
    const scene = sceneOf(this);
    edit(scene, (forge) => {
      const back = `It is back.${mark('gate', 'back', NEXT)}`;
      forge.issues.push(
        issue(40, {
          state: 'closed',
          state_reason: 'completed',
          closed_at: '2026-12-25T08:00:00Z',
          closed_by: { id: OWNER.id },
          comments: [
            comment(forge, SOMEONE, others),
            comment(forge, OWNER, owner),
            comment(forge, BOT, back),
          ],
        }),
      );
    });
    scene.event = { issue: { number: 40 } };
    this.state['lesson'] = LESSON;
  },
);
const UNSETTLED: Record<string, Partial<Issue> | object> = {
  'an incident closed by another account': { closed_by: { id: SOMEONE.id } },
  'an incident closed as not planned': { state_reason: 'not_planned' },
  'an incident opened again': { state: 'open', state_reason: 'reopened', closed_by: null },
  'an issue that is not an incident': { body: 'A question.' },
};
Given(
  /^(an incident closed .+|an incident opened again|an issue that is not an incident)$/,
  function (what: string) {
    const over = UNSETTLED[what];
    assert.ok(over !== undefined, `no case named "${what}"`);
    edit(sceneOf(this), (forge) => Object.assign(forge.issues[0]!, over));
  },
);
Given('a lesson that quotes a credential', function () {
  this.state['lesson'] = { ...LESSON, cause: `The key ${CREDENTIAL}.` };
});
Given('a lesson with a field nobody asked for', function () {
  this.state['lesson'] = { ...LESSON, verdict: 'approve' };
});
When(/^the job "(learn|thread)" runs with a lesson$/, function (job: string) {
  run(sceneOf(this), job, { ANSWER: JSON.stringify(this.state['lesson']) });
});

Given(
  new RegExp(`^GitHub gives no answer about (the branch|the commit), which it ${DID}$`),
  function (what: string, did: string) {
    edit(sceneOf(this), lose(what === 'the branch' ? '/git/refs' : 'graphql', did));
  },
);
Given('the commit that is there is not of this program', function () {
  edit(sceneOf(this), (forge) => (forge.committed!.message = 'Another change'));
});
Then(
  'the lesson is on one branch, {string}, in one commit titled {string}',
  function (branch: string, title: string) {
    const scene = sceneOf(this);
    done(scene);
    const { body, ...outputs } = outputsOf(scene);
    assert.deepEqual(outputs, { branch, head: 'c'.repeat(40), title });
    assert.match(body!, /^Incident #40 is closed\./);
    const { branches, written, committed } = forgeOf(scene);
    assert.deepEqual(branches, { [`${branch}1`]: 'f'.repeat(40), [branch]: 'c'.repeat(40) });
    assert.equal(committed!.message, title);
    assert.deepEqual(
      written.map(({ path }) => path),
      ['/git/refs', 'graphql'],
    );
  },
);
Given('a branch {string} of another run', function (branch: string) {
  edit(sceneOf(this), (forge) => (forge.branches[branch] = 'f'.repeat(40)));
});

const threadOf = ({ root }: Scene) =>
  JSON.parse(readFileSync(join(root, 'checkout/oncall-input/incident.json'), 'utf8')) as {
    incident: number;
    posts: { by: string; text: string }[];
  };
Then('the thread written for the session holds, in order, {string}', function (authors: string) {
  const scene = sceneOf(this);
  done(scene);
  const { incident, posts } = threadOf(scene);
  assert.deepEqual([incident, posts.map(({ by }) => by).join(', ')], [40, authors]);
});
Then('it holds {string} and not {string}', function (held: string, left: string) {
  const text = JSON.stringify(threadOf(sceneOf(this)));
  assert.deepEqual([text.includes(held), text.includes(left)], [true, false]);
});
const commitOf = (scene: Scene) =>
  forgeOf(scene).written.at(-1)!.body['variables'] as {
    input: {
      branch: object;
      expectedHeadOid: string;
      message: object;
      fileChanges: { additions: { path: string; contents: string }[] };
    };
  };
Then(
  'it exits 0 with the branch {string} at the commit it made, titled {string}',
  function (branch: string, title: string) {
    const scene = sceneOf(this);
    done(scene);
    const { body, ...outputs } = outputsOf(scene);
    assert.deepEqual(outputs, { branch, head: 'c'.repeat(40), title });
    assert.match(body!, /^Incident #40 is closed\. Claude drafted this lesson/);
    const [ref, commit] = forgeOf(scene).written;
    assert.deepEqual(ref, { path: '/git/refs', body: { ref: `refs/heads/${branch}`, sha: SHA } });
    assert.equal(commit!.path, 'graphql');
    const { branch: on, expectedHeadOid, message } = commitOf(scene).input;
    assert.deepEqual(
      { on, expectedHeadOid, message },
      {
        on: { repositoryNameWithOwner: 'cdeust/architect-os', branchName: branch },
        expectedHeadOid: SHA,
        message: { headline: title },
      },
    );
  },
);
const learnt = (scene: Scene): string => {
  const [file, ...others] = commitOf(scene).input.fileChanges.additions;
  assert.deepEqual([file!.path, others], [LESSONS, []]);
  return Buffer.from(file!.contents, 'base64').toString();
};
Then('the commit adds to the lessons, and to nothing else:', function (entry: string) {
  assert.equal(learnt(sceneOf(this)), `${readFileSync(join(ROOT, LESSONS), 'utf8')}${entry}\n`);
});
Then('the lessons keep the format of the repository', async function () {
  const options = await resolveConfig(join(ROOT, LESSONS));
  assert.ok(await check(learnt(sceneOf(this)), { ...options, filepath: LESSONS }));
});
When('the job "learn" runs with a lesson, once it is merged', function () {
  const scene = sceneOf(this);
  writeFileSync(join(scene.root, 'checkout', LESSONS), learnt(scene));
  run(scene, 'learn', { ANSWER: JSON.stringify(this.state['lesson']) });
});
Then('nothing was written on the forge', function () {
  assert.deepEqual(forgeOf(sceneOf(this)).written, []);
});
Given('GitHub answers every call with the status {int}', function (status: number) {
  const scene = sceneOf(this);
  scene.event = { issue: { number: 40 } };
  edit(scene, (forge) => (forge.down = status));
});
Then(
  /^it exits 3, warns only "(.+)", and (starts again|nothing starts it again)$/,
  function (said: string, then: string) {
    const stdout = then === 'starts again' ? '::notice title=No answer::GITHUB\n' : '';
    assert.deepEqual(sceneOf(this).ran, { status: 3, stdout, stderr: `${said}\n` });
  },
);
