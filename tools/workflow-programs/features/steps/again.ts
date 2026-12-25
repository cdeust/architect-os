import assert from 'node:assert/strict';
import { type ProgramDependencies, runAgain } from '../../src/main.js';
import { MemoryForge } from '../../src/infrastructure/memory-forge.js';
import { type Json, askedAgain, decide, gateWoken } from './fixtures.js';
import { Given, Then, When, cell, kept, type ProgramsWorld } from './support.js';

const NOW = 1_000_000_000_000;
const START = 'POST /repos/o/r/actions/workflows/pipeline-after-merge.yml/dispatches';
const UNITS: Readonly<Record<string, number>> = { s: 1_000, min: 60_000 };

/** One run of the program: what its step is given, and how GitHub answers the start of a run. */
interface Asked {
  event: Json;
  needs: string | undefined;
  environment: Record<string, string | undefined>;
  start: unknown;
}
interface Ran {
  code: number;
  stdout: string[];
  stderr: string[];
  written: string;
  waits: number[];
  calls: string[];
  /** The bodies GitHub answered. */
  started: Json[];
}

/** The context `needs` of the job, from `name: result word`; the words are the outputs that are true. */
function needsOf(jobs: string): Json {
  return Object.fromEntries(
    jobs.split(', ').map((job) => {
      const [name, said] = job.split(': ') as [string, string];
      const [result, ...words] = said.split(' ');
      return [name, { result, outputs: Object.fromEntries(words.map((word) => [word, 'true'])) }];
    }),
  );
}

function given(world: ProgramsWorld, event: unknown, jobs: string): void {
  world.state['asked'] = {
    event: event as Json,
    needs: JSON.stringify(needsOf(jobs)),
    environment: {
      GITHUB_EVENT_PATH: '/runner/event.json',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_OUTPUT: '/runner/output',
      GITHUB_RUN_ATTEMPT: '1',
      GH_TOKEN: 'job-token',
    },
    start: null,
  } satisfies Asked;
}
const asked = (world: ProgramsWorld): Asked => kept<Asked>(world, 'asked');
const ran = (world: ProgramsWorld): Ran => kept<Ran>(world, 'ran');

Given(
  'a run of the merge chain woken by the run 50, whose jobs ended so: {string}',
  function (this: ProgramsWorld, jobs: string) {
    given(this, gateWoken(), jobs);
  },
);

Given(
  'a run of the merge chain asked for with the run {string}, whose jobs ended so: {string}',
  function (this: ProgramsWorld, run: string, jobs: string) {
    given(this, askedAgain(run), jobs);
  },
);

Given(
  /^it was started again for a trouble that began (\d+) (s|min) ago$/,
  function (this: ProgramsWorld, count: number, unit: string) {
    const since = NOW - count * (UNITS[unit] as number);
    asked(this).event = { ...(askedAgain('50') as Json), inputs: { run: '50', since: String(since) } };
  },
);

Given('it is run again', function (this: ProgramsWorld) {
  asked(this).environment['GITHUB_RUN_ATTEMPT'] = '2';
});

Given('GitHub does not answer the start of a run {int} times', function (this: ProgramsWorld, times: number) {
  const lost = Array.from({ length: times }, () => ({ '(http status)': 502 }));
  asked(this).start = { '(in turn)': [...lost, null] };
});

Given('GitHub refuses the start of a run', function (this: ProgramsWorld) {
  asked(this).start = { '(http status)': 403 };
});

const withInputs = (run: unknown, since?: unknown): Json => ({ inputs: { run, since } });
const WRONG: Readonly<Record<string, (one: Asked) => void>> = {
  'a run that is not a number': (one) => (one.event = withInputs('x50')),
  'a run with a word after it': (one) => (one.event = withInputs('50x')),
  'an event of no run': (one) => (one.event = {}),
  'a time that is not one': (one) => (one.event = withInputs('50', 'x1')),
  'a time with a word after it': (one) => (one.event = withInputs('50', '1x')),
  'a time to come': (one) => (one.event = withInputs('50', String(NOW + 1))),
  'jobs that are not JSON': (one) => (one.needs = 'resolve'),
  'jobs that are a list': (one) => (one.needs = '[]'),
  'a job without its result': (one) => (one.needs = '{"resolve":{"outputs":{}}}'),
  'a job without its outputs': (one) => (one.needs = '{"resolve":{"result":"failure"}}'),
  'no jobs': (one) => (one.needs = undefined),
  'no token': (one) => (one.environment['GH_TOKEN'] = ''),
  'no run attempt': (one) => (one.environment['GITHUB_RUN_ATTEMPT'] = undefined),
  'a repository that is not a name': (one) => (one.environment['GITHUB_REPOSITORY'] = 'o'),
};
for (const [name, change] of Object.entries(WRONG))
  Given(`its step is given ${name}`, function (this: ProgramsWorld) {
    change(asked(this));
  });

When('the program again runs', async function (this: ProgramsWorld) {
  const { event, needs, environment, start } = asked(this);
  const forge = new MemoryForge({ [START]: start });
  const did: Ran = { code: -1, stdout: [], stderr: [], written: '', waits: [], calls: [], started: [] };
  let now = NOW;
  const dependencies: ProgramDependencies = {
    environment: { ...environment, NEEDS: needs },
    forge: (token) => ({
      request: async (method, path, body) => {
        did.calls.push(`${token} ${method} ${path}`);
        const answer = await forge.request(method, path, body);
        did.started.push(body as Json);
        return answer;
      },
    }),
    verifier: { verify: () => assert.fail('decide-again verifies nothing') },
    decide,
    read: (path) => {
      assert.equal(path, '/runner/event.json', 'the program read a file other than the event');
      return JSON.stringify(event);
    },
    append: (path, text) => {
      assert.equal(path, '/runner/output');
      did.written += text;
    },
    stdout: (line) => did.stdout.push(line),
    stderr: (line) => did.stderr.push(line),
    clock: () => now,
    wait: (ms) => {
      did.waits.push(ms);
      now += ms;
      return Promise.resolve();
    },
  };
  did.code = await runAgain(dependencies);
  this.state['ran'] = did;
});

/** How the program ended: its code, the lines of each stream and what it wrote for the job that would read it. */
function ended(
  world: ProgramsWorld,
  code: number,
  stdout: string[],
  stderr: string[],
  written: string,
): void {
  const did = ran(world);
  assert.deepEqual([did.code, did.stdout, did.stderr, did.written], [code, stdout, stderr, written]);
}

Then('it ends with 0, saying {string}', function (this: ProgramsWorld, said: string) {
  ended(this, 0, [said], [], '');
});

Then('it is lost, saying {string} and {string}', function (this: ProgramsWorld, word: string, said: string) {
  ended(this, 1, [word], [said], '');
});

Then('it refuses, saying {string}', function (this: ProgramsWorld, said: string) {
  ended(this, 1, [], [said], 'settled=true\n');
});

Then(
  'it waited {string} and started {string}',
  function (this: ProgramsWorld, waits: string, started: string) {
    const did = ran(this);
    const minutes = did.waits.map((ms) => `${Number((ms / 60_000).toFixed(3))} min`).join(', ');
    const inputs = did.started.map(({ inputs }) =>
      Object.entries(inputs as Json)
        .map(([name, value]) => `${name}=${String(value)}`)
        .join(' '),
    );
    assert.deepEqual([minutes || 'none', inputs.join(', ') || 'none'], [waits, started]);
  },
);

Then(
  'GitHub was asked once, with the token {string}, {string} and the body:',
  function (this: ProgramsWorld, token: string, call: string, body: string) {
    const did = ran(this);
    assert.deepEqual([did.calls, did.started], [[`${token} ${call}`], [JSON.parse(cell(body))]]);
  },
);
