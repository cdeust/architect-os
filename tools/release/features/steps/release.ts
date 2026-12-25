import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import type { Plan } from '../../src/application/plan.js';
import type { Environment } from '../../src/domain/channel.js';
import { releaseHost, runRelease } from '../../src/main.js';
import { changesOf, sceneOf } from './forge.js';
import { Given, shaOf, tagOf, Then, versionOf, When, type ReleaseWorld } from './support.js';

/** The two jobs of `release.yml`, through their composition root and over the GitHub of the contract. */
const NOW = '2026-12-23T08:00:00.000Z';
const HEAD = 'c9';

interface Outcome {
  code: number;
  out: string;
  err: string;
  output: string;
  pauses: number;
}
const outcomeOf = (world: ReleaseWorld): Outcome => world.state['release'] as Outcome;
const logOf = ({ out }: Outcome): Record<string, unknown>[] =>
  out
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const { at, ...facts } = JSON.parse(line) as Record<string, unknown>;
      assert.equal(at, NOW);
      return facts;
    });

interface Asked {
  operation: string;
  environment: string;
  suspect?: string;
  from?: string;
}
async function run(
  world: ReleaseWorld,
  argv: readonly string[],
  { operation, environment, suspect = '', from = '' }: Asked,
  over: NodeJS.ProcessEnv = {},
): Promise<void> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'release-')));
  world.cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'output');
  writeFileSync(file, '');
  const outcome: Outcome = { code: -1, out: '', err: '', output: '', pauses: 0 };
  world.state['release'] = outcome;
  const scene = sceneOf(world);
  outcome.code = await runRelease({
    ...releaseHost({
      argv: ['node', 'hosted', ...argv],
      env: {
        GITHUB_WORKFLOW_REF: 'cdeust/architect-os/.github/workflows/release.yml@refs/heads/main',
        GITHUB_REPOSITORY_OWNER: 'cdeust',
        GITHUB_SHA: shaOf(HEAD),
        GITHUB_RUN_ID: '51',
        GITHUB_OUTPUT: file,
        GH_TOKEN: 'fixture',
        OPERATION: operation,
        ENVIRONMENT: environment,
        SUSPECT: suspect === '' ? '' : shaOf(suspect),
        FROM: from === '' ? '' : tagOf(from),
        ...over,
      },
      stdout: { write: (text: string) => (outcome.out += text) },
      stderr: { write: (text: string) => (outcome.err += text) },
    }),
    fetch: scene.github.fetch,
    clock: () => new Date(NOW),
    pause: async () => {
      outcome.pauses++;
      if (outcome.pauses === scene.servedAfter) scene.held.served = scene.held.latest;
      if (outcome.pauses === scene.endedAfter) throw new Error('GitHub ended the job');
    },
  });
  outcome.output = readFileSync(file, 'utf8');
}

/** `a rollback of production`, `, suspecting c2` when a commit is named, and `, leaving 3` when a version is. */
const ASK =
  '(status|deploy|rollback|rehearse) of (staging|production)(?:, suspecting (\\w+))?(?:, leaving (\\d+))?';
const asked = (
  operation: string,
  environment: string,
  suspect: string | null,
  from: string | null,
): Asked => ({
  operation,
  environment,
  ...(suspect === null ? {} : { suspect }),
  ...(from === null ? {} : { from }),
});
When(new RegExp(`^the run plans a ${ASK}$`), async function (operation, environment, suspect, from) {
  await run(this, ['plan'], asked(operation, environment, suspect, from));
});
When(
  new RegExp(`^the run applies "([^"]+)"(?:, planned after (\\d+) (change|approval)s?,)? for a ${ASK}$`),
  async function (
    changes,
    planned: string | null,
    counted,
    operation,
    environment: Environment,
    suspect,
    from,
  ) {
    // Without the words, nothing changed since the plan, and nobody had approved it.
    const since = counted === 'change' ? Number(planned) : sceneOf(this).held.records[environment].length;
    const approvals = counted === 'approval' ? Number(planned) : 0;
    const PLAN = JSON.stringify({ build: null, changes: changesOf(changes), since, approvals });
    await run(this, ['apply'], asked(operation, environment, suspect, from), { PLAN });
  },
);
When(
  /^the job "([^"]*)" runs with (\w+) set to "([^"]*)"$/,
  async function (argv: string, name: string, value: string) {
    const PLAN = JSON.stringify({ changes: changesOf('1 deploy'), since: 0, approvals: 0 });
    await run(
      this,
      argv.split(' '),
      { operation: 'status', environment: 'staging' },
      { PLAN, [name]: value.replaceAll("'", '"') },
    );
  },
);

Given('the version {word} was built from the head of main', function (number: string) {
  sceneOf(this).held.versions.push(versionOf(number, { ...versionOf('9'), tag: tagOf(number) }));
});
Given('the gate let the head of main through', function () {
  sceneOf(this).held.passed.push(shaOf(HEAD));
});
Given('the versions {string}', function (tags: string) {
  for (const [index, tag] of tags.split(' ').entries())
    sceneOf(this).held.versions.push({ ...versionOf(String(index + 1)), tag });
});
Given(
  /^the version (\d+) (can still change|lacks a file|is gone)$/,
  function (number: string, fault: string) {
    const { versions } = sceneOf(this).held;
    const at = versions.findIndex(({ tag }) => tag === tagOf(number));
    const [version] = versions.splice(at, 1);
    if (fault === 'can still change') versions.splice(at, 0, { ...version!, immutable: false });
    if (fault === 'lacks a file') versions.splice(at, 0, { ...version!, files: version!.files.slice(1) });
  },
);
Given('{word} must approve production', function (login: string) {
  sceneOf(this).held.approvers = [login];
});
Given('{word} approved production in this run', function (login: string) {
  sceneOf(this).held.approvals['51'] = [login];
});
Given('GitHub serves the new address after {int} waits', function (waits: number) {
  const scene = sceneOf(this);
  scene.github.slow = true;
  scene.servedAfter = waits;
});
Given('GitHub ends the job in the wait {int}, before it serves the new address', function (wait: number) {
  const scene = sceneOf(this);
  scene.github.slow = true;
  scene.endedAfter = wait;
});
Given('GitHub serves the address one wait into the next run', function () {
  const scene = sceneOf(this);
  scene.endedAfter = undefined;
  scene.servedAfter = 1;
});
Then(
  'the job was ended after {int} waits, each of them logged for the version {int}',
  function (waits: number, version: string) {
    const outcome = outcomeOf(this);
    assert.deepEqual([outcome.code, outcome.pauses], [3, waits]);
    const wait = { event: 'release-not-served', tag: tagOf(version) };
    assert.deepEqual(
      logOf(outcome),
      Array.from({ length: waits }, () => wait),
    );
  },
);

Then('no user is sent elsewhere', function () {
  const { calls } = sceneOf(this).github;
  assert.ok(calls.every(({ method }) => method !== 'PATCH'));
});
Then('the host of the process reads the time, then waits {int} s', async (seconds: number) => {
  const { argv, env, stdout, stderr } = process;
  const host = releaseHost({ argv, env, stdout, stderr });
  const before = Date.now();
  const read = host.clock().getTime();
  await host.pause();
  const waited = Date.now() - before;
  assert.ok(read >= before && read <= before + waited, `read ${read}`);
  // A timer of Node may fire one millisecond early.
  assert.ok(waited >= seconds * 1000 - 1, `waited ${waited} ms`);
});

const outputOf = ({ output }: Outcome): Plan | undefined => {
  if (output === '') return undefined;
  const [, , json] = /^plan<<(\S+)\n(.+)\n\1\n$/.exec(output)!;
  return JSON.parse(json!) as Plan;
};
/** `build 3, try 3, authorise, change "3 deploy", check 2 3`: the parts of a plan that are not empty, in their order. */
function wordsOf({ build, tries, authorise, changes, checks }: Plan): string {
  const number = (tag: string) => tag.replace(tagOf(''), '');
  return [
    build === null ? '' : `build ${number(build)}`,
    tries.length === 0 ? '' : `try ${tries.map(number).join(' ')}`,
    authorise ? 'authorise' : '',
    ...changes.map(({ tag, reason }) => `change ${number(tag)} ${reason}`),
    checks.length === 0 ? '' : `check ${checks.map(number).join(' ')}`,
  ]
    .filter(Boolean)
    .join(', ');
}
Then('it exits {int} with the plan {string}', function (code: number, words: string) {
  const outcome = outcomeOf(this);
  assert.deepEqual([outcome.code, outcome.err], [code, '']);
  const decided = outputOf(outcome)!;
  assert.equal(wordsOf(decided), words);
  const [{ event, operation, environment, ...logged } = {}] = logOf(outcome);
  assert.equal(event, 'release-plan');
  assert.ok(typeof operation === 'string' && typeof environment === 'string');
  assert.deepEqual(logged, decided);
});
Then('the plan counts {int} approvals of the owner', function (count: number) {
  assert.equal(outputOf(outcomeOf(this))?.approvals, count);
});
Then('it exits {int} with the output {}', function (code: number, output: string) {
  const outcome = outcomeOf(this);
  assert.deepEqual([outcome.code, outputOf(outcome)], [code, JSON.parse(output)]);
});
Then('it exits {int}, says {string} and changes nothing', function (code: number, warning: string) {
  const outcome = outcomeOf(this);
  assert.deepEqual([outcome.code, outcome.err], [code, `architect-os release: ${warning}\n`]);
  assert.equal(outcome.output, '');
  assert.deepEqual(
    sceneOf(this).github.calls.filter(({ method }) => method !== 'GET' && method !== 'HEAD'),
    [],
  );
});
Then(/^(GitHub|nothing) starts its job again$/, function (who: string) {
  assert.equal(outcomeOf(this).out, who === 'GitHub' ? '::notice title=No answer::GITHUB\n' : '');
});
Then('the release exits {int} and says {string}', function (code: number, warning: string) {
  const outcome = outcomeOf(this);
  assert.deepEqual([outcome.code, outcome.err], [code, `architect-os release: ${warning}\n`]);
});
Then('it exits {int} after {int} waits', function (code: number, waits: number) {
  const outcome = outcomeOf(this);
  assert.deepEqual([outcome.code, outcome.err, outcome.pauses], [code, '', waits]);
});
Then('the log of the release says:', function (table: DataTable) {
  assert.deepEqual(
    logOf(outcomeOf(this)),
    table.raw().map(([line]) => JSON.parse(line!) as unknown),
  );
});
Then('the log of the release ends with:', function (table: DataTable) {
  const expected = table.raw().map(([line]) => JSON.parse(line!) as unknown);
  assert.deepEqual(logOf(outcomeOf(this)).slice(-expected.length), expected);
});
Then('{word} was then changed by {string}', function (environment: Environment, changes: string) {
  assert.deepEqual(sceneOf(this).held.records[environment], changesOf(changes));
});
Then(
  'users are then sent to the version {word}, and away from {string}',
  function (number: string, away: string) {
    const { latest, served, withdrawn } = sceneOf(this).held;
    assert.deepEqual([latest, served], [tagOf(number), tagOf(number)]);
    assert.deepEqual(withdrawn, away.split(' ').filter(Boolean).map(tagOf));
  },
);
