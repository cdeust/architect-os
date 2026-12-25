import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { EVIDENCE, REGISTER, type PlayedReplay } from '../../packages/sandbox/src/hosted-specimens.js';
import {
  at,
  commitFiles,
  editJson,
  filesOfBranch,
  filesOfMain,
  headOf,
  NATIVE,
  playedReplay,
  type Files,
} from '../../packages/sandbox/features/steps/specimen-branch.js';
import { fixtureGit } from '../../packages/sandbox/features/steps/pass-repository.js';
import {
  guardLine,
  SCOUT_FILE,
  scoutFactsText,
  stream,
} from '../../packages/sandbox/features/steps/specimen-fixture.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/**
 * The four commands of specimens.yml (journal, §433), each run in a checkout of `main` on a remote of its own: what they
 * read and push in features/repository, the sessions they play in features/sandbox.
 */

const BRANCH = 'fix/prompt';
const TABLE = 'rattle/tables/specimen_replay.tsv';
const ADDRESS = 'https://github.com/cdeust/architect-os';
/** GitHub, for the one question the commands ask of it: is this commit in the history of main? */
const COMPARE = pathToFileURL(join(ROOT, 'features/fixtures/compare-on-github.mjs')).href;
const committed = (path: string) => readFileSync(join(ROOT, path), 'utf8');
const read = (path: string) => readFileSync(path, 'utf8');

interface Scene {
  readonly checkout: string;
  readonly origin: string;
  /** The temporary folder of the runner, which the jobs of a run fill. */
  readonly temporary: string;
  /** The head of the branch before the command. */
  readonly before: string;
  played: PlayedReplay[];
}
interface Ended {
  readonly status: number | null;
  readonly log: string;
  readonly errors: string;
  readonly outputs: Record<string, string>;
}
const sceneOf = (world: ArchitectWorld) => stored<Scene>(world, 'hostedSpecimens');
const endedOf = (world: ArchitectWorld) => stored<Ended>(world, 'hostedSpecimensEnded');

const headAt = ({ checkout, origin }: Scene, branch = BRANCH): string =>
  fixtureGit(checkout, 'ls-remote', '--heads', origin, `refs/heads/${branch}`).split('\t')[0]!;

/** A checkout of `main`, and a remote that has it and the branch: `filesOf` gives the files of the branch on it. */
function scene(world: ArchitectWorld, filesOf: (main: string) => Files, own: Files = filesOfMain()): Scene {
  // Not under the run, which the profiles close: a session starts the Claude Code that the job installed there.
  const folder = realpathSync(mkdtempSync('/tmp/aos-specimens-'));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const [checkout, origin, temporary] = ['checkout', 'origin.git', 'runner'].map((name) =>
    join(folder, name),
  );
  for (const path of [checkout!, temporary!]) mkdirSync(path);
  fixtureGit(checkout!, 'init', '-q', '-b', 'main');
  fixtureGit(checkout!, 'init', '--bare', '-q', origin!);
  own.set(TABLE, committed(TABLE));
  commitFiles(checkout!, own, 'main');
  const main = headOf(checkout!);
  fixtureGit(checkout!, 'checkout', '-q', '-b', BRANCH);
  // Another commit even when no file of the specimens changes.
  commitFiles(
    checkout!,
    new Map([...filesOf(main), ['other.txt', 'the branch\n']]),
    'The change of the branch',
  );
  const before = headOf(checkout!);
  fixtureGit(checkout!, 'push', '-q', origin!, 'main', BRANCH);
  // A hosted checkout has the commit of main alone, and knows no branch.
  fixtureGit(checkout!, 'checkout', '-q', '--detach', main);
  fixtureGit(checkout!, 'branch', '-q', '-D', 'main', BRANCH);
  // The address of the scripts leads to the bare repository, and git may use no other transport.
  fixtureGit(checkout!, 'config', 'protocol.allow', 'never');
  fixtureGit(checkout!, 'config', 'protocol.file.allow', 'always');
  fixtureGit(checkout!, 'config', `url.${origin!}.insteadOf`, ADDRESS);
  const made = { checkout: checkout!, origin: origin!, temporary: temporary!, before, played: [] };
  world.state['hostedSpecimens'] = made;
  return made;
}

function runs(
  world: ArchitectWorld,
  command: string,
  environment: Record<string, string> = {},
  branch = BRANCH,
): Ended {
  const { checkout, temporary, before } = sceneOf(world);
  const output = join(temporary, 'output');
  writeFileSync(output, '');
  const script = join(ROOT, 'scripts/hosted-specimens.mjs');
  const ended = spawnSync(
    process.execPath,
    ['--import', import.meta.resolve('tsx'), '--import', COMPARE, script, ...command.split(' ')],
    {
      cwd: checkout,
      encoding: 'utf8',
      env: {
        ...process.env,
        BRANCH: branch,
        HEAD_SHA: before,
        GITHUB_SHA: fixtureGit(checkout, 'rev-parse', 'HEAD').trim(),
        RUNNER_TEMP: temporary,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: '',
        GITHUB_TOKEN: 'fixture',
        GH_TOKEN: 'fixture',
        ...environment,
      },
    },
  );
  assert.ifError(ended.error);
  const outputs = Object.fromEntries(
    read(output)
      .split('\n')
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
  return (world.state['hostedSpecimensEnded'] = {
    status: ended.status,
    log: ended.stdout,
    errors: ended.stderr,
    outputs,
  });
}

Given(/^a checkout of main whose remote has a branch where (.+)$/, function (what: string) {
  scene(this, () => filesOfBranch(what));
});
When('the command {string} runs for the branch', function (command: string) {
  runs(this, command);
});
When('the command {string} runs for the branch named {string}', function (command: string, name: string) {
  runs(this, command, {}, name);
});
When(
  'the command {string} runs for the branch, and GitHub answers with the status {int}',
  function (command: string, status: number) {
    runs(this, command, { COMPARE_ENDS: String(status) });
  },
);
When('the command {string} runs for the branch without a token', function (command: string) {
  runs(this, command, { GITHUB_TOKEN: '' });
});
When('the command {string} runs for the branch of a remote that left', function (command: string) {
  rmSync(sceneOf(this).origin, { recursive: true });
  runs(this, command);
});

Then(/^it exits (\d) and the log says (.+)$/, function (status: string, line: string) {
  const { status: exit, log, errors } = endedOf(this);
  assert.deepEqual({ exit, errors }, { exit: Number(status), errors: '' });
  const lines = log.split('\n').map((said) => said.replace(/^- /, ''));
  assert.ok(lines.includes(line), log);
});
Then('it exits 2 and says only {string}', function (refusal: string) {
  const { status, log, errors, outputs } = endedOf(this);
  assert.deepEqual(
    { status, log, errors, outputs },
    { status: 2, log: '', errors: `${refusal}\n`, outputs: {} },
  );
});
Then(
  /^it exits 2 with the refusal of the forge for the status ([0-9]{3}), and writes (that no answer came|nothing more)$/,
  function (given: string, says: string) {
    const { status, log, errors, outputs } = endedOf(this);
    const word = says === 'that no answer came' ? '::notice title=No answer::GITHUB\n' : '';
    assert.ok(log.endsWith(`\n${word}`), log);
    assert.equal(log.includes('No answer'), word !== '');
    const refusal = /^architect-os specimens: LOOP_FORGE_UNREADABLE: GET \/compare\/\S+ (\d+)\n$/;
    assert.deepEqual([status, refusal.exec(errors)?.[1], outputs], [2, given, {}], errors);
  },
);
Then('it exits 2 and its error begins with {string}', function (refusal: string) {
  const { status, errors } = endedOf(this);
  assert.equal(status, 2);
  assert.ok(errors.startsWith(`${refusal} `), errors);
});

interface Job {
  readonly name: string;
  readonly replays: readonly { specimen: string; model: string }[];
}
const jobsOf = (world: ArchitectWorld) => JSON.parse(endedOf(world).outputs['jobs']!) as Job[];
const REVIEW = { specimen: 'review-anchor', model: 'claude-opus-5-5' };
Then(/^its matrix starts (.+), at the head of the branch$/, function (names: string) {
  assert.equal(endedOf(this).outputs['head'], sceneOf(this).before);
  assert.deepEqual(
    jobsOf(this),
    names === 'nothing' ? [] : names.split(', ').map((name) => ({ name, replays: [REVIEW] })),
  );
});
Then('its matrix starts 256 jobs, which play 300 sessions, two at most in each', function () {
  const jobs = jobsOf(this);
  assert.deepEqual(
    jobs.map(({ replays }) => replays.length),
    Array.from({ length: 256 }, (_, job) => (job < 300 - 256 ? 2 : 1)),
  );
  assert.equal(new Set(jobs.map(({ name }) => name)).size, 256);
});

Then(
  'the folder it leaves installs the version 9.8.7 alone, from the registry, with the digest of the branch',
  function () {
    assert.deepEqual([endedOf(this).status, endedOf(this).errors], [0, '']);
    const folder = join(sceneOf(this).temporary, 'claude-code');
    const name = NATIVE.slice('node_modules/'.length);
    const own = { name: 'claude-code', version: '0.0.0', private: true, dependencies: { [name]: '9.8.7' } };
    assert.deepEqual(JSON.parse(read(join(folder, 'package.json'))), own);
    assert.deepEqual(JSON.parse(read(join(folder, 'package-lock.json'))), {
      name: 'claude-code',
      version: '0.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': own,
        [NATIVE]: {
          version: '9.8.7',
          resolved: `https://registry.npmjs.org/${name}/-/${name.split('/')[1]!}-9.8.7.tgz`,
          integrity: 'sha512-AA==',
        },
      },
    });
  },
);

/** The folder of a job holds one for each session it played: its line and its evidence. */
function leave(world: ArchitectWorld, played: PlayedReplay[]): void {
  const at = sceneOf(world);
  at.played = played;
  played.forEach(({ line, evidence }, job) => {
    const folder = join(at.temporary, 'replays', `replays-${job}`, '0');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'line.json'), `${line}\n`);
    writeFileSync(join(folder, 'evidence.json'), evidence);
  });
}
const reviews = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    playedReplay('review-anchor', 'claude-opus-5-5', `rPlay0${index + 1}`),
  );
const scout = (run: string, missed = false) => playedReplay('scout-anchor', 'claude-sonnet-5-5', run, missed);
Given('the jobs left 3 reviews and 3 scouts that held', function () {
  leave(this, [...reviews(3), ...['rPlay01', 'rPlay02', 'rPlay03'].map((run) => scout(run))]);
});
Given('the jobs left 2 reviews that held and 1 scout that missed', function () {
  leave(this, [...reviews(2), scout('rFresh1', true)]);
});
Given('the jobs left a review whose evidence was changed', function () {
  leave(
    this,
    reviews(1).map(({ line, evidence }) => ({
      line,
      evidence: evidence.replace('"exitCode":0', '"exitCode":1'),
    })),
  );
});

/** A hook of the remote, which runs before it moves a branch. */
const hook = ({ origin }: Scene, body: string) =>
  writeFileSync(join(origin, 'hooks/update'), `#!/bin/sh\n${body}`, { mode: 0o700 });
Given('the remote refuses every push', function () {
  hook(sceneOf(this), 'exit 1\n');
});
Given('somebody pushes a commit to the branch while the first push runs', function () {
  const at = sceneOf(this);
  const tree = fixtureGit(at.checkout, 'rev-parse', `${at.before}^{tree}`).trim();
  const other = fixtureGit(at.checkout, 'commit-tree', tree, '-p', at.before, '-m', 'Meanwhile').trim();
  fixtureGit(at.checkout, 'push', '-q', at.origin, `${other}:refs/heads/meanwhile`);
  // The first push finds the branch moved, as a remote that another push reached first.
  hook(at, `rm hooks/update\ngit update-ref refs/heads/${BRANCH} ${other}\nexit 1\n`);
  this.state['meanwhile'] = other;
});

/** The head of the branch is one commit after `parent`, which holds the lines and the evidence of what was played. */
function assertAdded(at: Scene, parent: string): void {
  const git = (...args: string[]) => fixtureGit(at.origin, ...args);
  const head = headAt(at);
  assert.equal(git('rev-parse', `${head}^@`).trim(), parent);
  assert.equal(
    git('show', '-s', '--format=%an <%ae>, %cn <%ce>: %B', head).trim(),
    'Architect OS <specimens@architect-os.invalid>, Architect OS <specimens@architect-os.invalid>: ' +
      `Record ${at.played.length} hosted replays of the specimens`,
  );
  const files = at.played.map(({ line, evidence }) => {
    const { run, specimen, model } = JSON.parse(line) as Record<string, string>;
    return [`${EVIDENCE}/${run}.${specimen}.${model}.json`, evidence] as const;
  });
  assert.deepEqual(
    git('diff', '--name-status', parent, head).trim().split('\n').sort(),
    [`M\t${REGISTER}`, ...files.map(([path]) => `A\t${path}`)].sort(),
  );
  for (const [path, text] of files) assert.equal(git('show', `${head}:${path}`), text);
  const linesAt = (commit: string) => git('show', `${commit}:${REGISTER}`).split('\n');
  assert.deepEqual(linesAt(head), [...linesAt(parent), ...at.played.map(({ line }) => line)]);
}
Then(
  /^the branch has one commit more, which adds these \d lines and their evidence and changes nothing else$/,
  function () {
    assertAdded(sceneOf(this), sceneOf(this).before);
  },
);
Then(
  'the branch has that commit, then one more, which adds these 6 lines and their evidence and changes nothing else',
  function () {
    assertAdded(sceneOf(this), stored<string>(this, 'meanwhile'));
  },
);
/** The last step of the job reads what `deliver` counted, and is run here as the workflow writes it. */
Then(
  /^(\d+) specimens are owed by the branch, so the job ends (green|red)$/,
  function (owed: number, end: string) {
    const { jobs } = parse(committed('.github/workflows/specimens.yml')) as {
      jobs: { deliver: { steps: { id?: string; env?: Record<string, string>; run?: string }[] } };
    };
    const { steps } = jobs.deliver;
    const last = steps.at(-1)!;
    assert.equal(steps.at(-2)!.id, 'deliver');
    assert.deepEqual(last.env, { OWED: '${{ steps.deliver.outputs.owed }}' });
    assert.equal(endedOf(this).outputs['owed'], String(owed));
    const { status } = spawnSync('bash', ['-c', last.run!], { env: { ...process.env, OWED: String(owed) } });
    assert.equal(status, end === 'green' ? 0 : 1);
  },
);
Then('the branch is where it was', function () {
  assert.equal(headAt(sceneOf(this)), sceneOf(this).before);
});

/** The branch asks another question, and its specimens start from the commit of `main` that this remote has. */
Given('a checkout of main whose remote has a branch that asks another question of the scout', function () {
  const own = filesOfMain().set(SCOUT_FILE, scoutFactsText());
  scene(
    this,
    (main) => {
      const files = filesOfMain();
      files.set(at('specimens/scout-anchor/brief.md'), 'Where is a path with a .git segment refused?\n');
      editJson(at('specimens/specimens.json'), ({ specimens }) => {
        for (const specimen of specimens) specimen.base = main;
      })(files);
      return files;
    },
    own,
  );
});

/** The package that `npm ci` installs, its program replaced: `body` runs in the worktree, then `answer` is printed. */
function installClaude(world: ArchitectWorld, answer: string, body = ''): void {
  const { packages } = JSON.parse(committed('package-lock.json')) as {
    packages: Record<string, { version: string }>;
  };
  const folder = join(sceneOf(world).temporary, 'claude-code', NATIVE);
  mkdirSync(folder, { recursive: true });
  const name = NATIVE.slice('node_modules/'.length);
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name, version: packages[NATIVE]!.version }));
  writeFileSync(join(folder, 'answer'), answer);
  writeFileSync(join(folder, 'claude'), `#!/bin/sh\n${body}cat '${join(folder, 'answer')}'\n`, {
    mode: 0o755,
  });
}
/** The events of a session that `claude-sonnet-5-5` served. */
const served = (output: unknown) => stream(output, 0.5, 99_000, 'claude-sonnet-5-5');
Given('Claude Code answers the scout as it is expected to', function () {
  const { text, line } = guardLine();
  installClaude(this, served({ facts: [{ file: SCOUT_FILE, line, quote: text, note: '' }], open: [] }));
});
Given('Claude Code answers the scout with nothing found', function () {
  installClaude(this, served({ facts: [], open: [] }));
});
Given('Claude Code builds the file that the build is asked for', function () {
  const clamp =
    'export function clamp(value: number, low: number, high: number): number {\n' +
    '  return Math.min(Math.max(value, low), high);\n}\n';
  installClaude(this, served(undefined), `cat > packages/sandbox/src/clamp.ts <<'END'\n${clamp}END\n`);
});
Given('Claude Code ends with the status {int} of the API, and says private words', function (status: number) {
  const result = { type: 'result', subtype: 'success', is_error: true, api_error_status: status };
  const answer = JSON.stringify({ ...result, result: 'private words' });
  installClaude(this, `${answer}\n`, "echo 'private words' >&2\n");
});
Given('the job has the line of an earlier attempt', function () {
  const folder = join(sceneOf(this).temporary, 'replays', '0');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'line.json'), '{}\n');
});

const OWED = {
  scout: { specimen: 'scout-anchor', model: 'claude-sonnet-5-5' },
  build: { specimen: 'build-anchor', model: 'claude-sonnet-5-5' },
};
const play = (world: ArchitectWorld, command: string, owed: keyof typeof OWED, token: string) =>
  runs(world, command, { REPLAYS: JSON.stringify([OWED[owed]]), CLAUDE_CODE_OAUTH_TOKEN: token });
When(
  /^the command "(replay 0)" runs for a (scout|build)( without the subscription)?$/,
  function (command: string, owed: keyof typeof OWED, without: string | null) {
    play(this, command, owed, without === null ? 'fixture-only' : '');
  },
);
const LEFT = (world: ArchitectWorld, name: string) => join(sceneOf(world).temporary, 'replays/0', name);
Then(/^it exits 0, and (\S+) (held|missed)$/, function (specimen: string, end: string) {
  const { status, log, errors } = endedOf(this);
  assert.deepEqual([status, errors], [0, ''], log);
  assert.ok(log.startsWith(`- ${end === 'held' ? 'held' : 'not-held'} ${specimen} claude-sonnet-5-5 (`), log);
});
Then(
  'once the command {string} has run, the branch has one commit more, with this line and its evidence',
  function (command: string) {
    const at = sceneOf(this);
    at.played = [
      { line: read(LEFT(this, 'line.json')).trimEnd(), evidence: read(LEFT(this, 'evidence.json')) },
    ];
    const { errors } = runs(this, command);
    assert.equal(errors, '');
    assertAdded(at, at.before);
  },
);
Then('it exits 3, says {string} and tells the retry {string}', function (refusal: string, word: string) {
  const { status, log, errors } = endedOf(this);
  const notice = word === 'nothing' ? '' : `::notice title=Claude session failure::${word}\n`;
  assert.deepEqual({ status, log, errors }, { status: 3, log: `- ${refusal}\n${notice}`, errors: '' });
});
Then('nothing of the session is in the log, and nothing is left', function () {
  assert.doesNotMatch(endedOf(this).log, /private/);
  assert.ok(!existsSync(LEFT(this, 'line.json')));
});
Then('it exits 2 and nothing is left', function () {
  assert.equal(endedOf(this).status, 2);
  assert.ok(!existsSync(LEFT(this, 'line.json')));
});
