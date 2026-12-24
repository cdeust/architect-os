import assert from 'node:assert/strict';
import type { DataTable } from '@cucumber/cucumber';
import { type ProgramDependencies, runMerge, runResolve, runVerdict } from '../../src/main.js';
import { MemoryAttestation } from '../../src/infrastructure/memory-attestation.js';
import { MemoryForge } from '../../src/infrastructure/memory-forge.js';
import { CASES } from './cases.js';
import { type Scenario, baseScenario, decide, gitHub } from './fixtures.js';
import { Then, When, cell, kept, type ProgramsWorld } from './support.js';

/** What a program did: its exit code, its lines, what it appended to each file, and what it asked. */
interface Ran {
  code: number;
  stdout: string[];
  stderr: string[];
  appended: Map<string, string>;
  calls: string[];
  bodies: Map<string, unknown>;
  verified: string[];
}

const RUNNERS: Readonly<Record<string, (dependencies: ProgramDependencies) => Promise<number>>> = {
  resolve: runResolve,
  verdict: runVerdict,
  merge: runMerge,
};

export async function runProgramOn(program: string, scenario: Scenario): Promise<Ran> {
  const forge = new MemoryForge({ ...gitHub(scenario), ...scenario.answers });
  const verifier = new MemoryAttestation(scenario.receipts);
  const ran: Ran = {
    code: -1,
    stdout: [],
    stderr: [],
    appended: new Map(),
    calls: [],
    bodies: new Map(),
    verified: [],
  };
  const dependencies: ProgramDependencies = {
    environment: scenario.environment,
    forge: (token) => ({
      request: (method, path, body) => {
        ran.calls.push(`${token} ${method} ${path}`);
        if (body !== undefined) ran.bodies.set(`${method} ${path}`, body);
        return forge.request(method, path, body);
      },
    }),
    verifier,
    decide,
    read: (path) => {
      assert.equal(path, '/runner/event.json', 'the program read a file other than the event');
      return typeof scenario.event === 'string' ? scenario.event : JSON.stringify(scenario.event);
    },
    append: (path, text) => ran.appended.set(path, (ran.appended.get(path) ?? '') + text),
    stdout: (line) => ran.stdout.push(line),
    stderr: (line) => ran.stderr.push(line),
    clock: () => assert.fail('only decide-again reads the time'),
    wait: () => assert.fail('only decide-again waits'),
    ...(scenario.reviewRequired === undefined ? {} : { policy: { reviewRequired: scenario.reviewRequired } }),
  };
  const runner = RUNNERS[program];
  assert.ok(runner !== undefined, `no program ${program}`);
  ran.code = await runner(dependencies);
  ran.verified = verifier.calls.map(([subject, identity, type]) => `${type} ${identity} ${subject}`);
  return ran;
}

When(
  'the program {string} runs on {string}',
  async function (this: ProgramsWorld, program: string, name: string) {
    const scenario = baseScenario();
    const change = CASES[name];
    assert.ok(change !== undefined, `no case named ${name}`);
    change(scenario);
    this.state['ran'] = await runProgramOn(program, scenario);
  },
);

const ran = (world: ProgramsWorld): Ran => kept<Ran>(world, 'ran');

Then(
  'the program ends with {int}, its last line {string}, its error {string} and its outputs {string}',
  function (this: ProgramsWorld, code: number, last: string, error: string, outputs: string) {
    const result = ran(this);
    assert.deepEqual(
      {
        code: result.code,
        last: result.stdout.at(-1) ?? '',
        error: result.stderr.join('\n'),
        outputs: [...result.appended.entries()].map(([path, text]) => `${path}: ${text}`).join(''),
      },
      {
        code,
        last: cell(last),
        error: cell(error),
        outputs: outputs === '(none)' ? '' : `/runner/output: ${cell(outputs)}`,
      },
    );
  },
);

/** How a program failed: its code, its words, and what it wrote for the job that decides whether to run it again. */
function failedWith(world: ProgramsWorld, error: string, written: [string, string][]): void {
  const { code, stderr, appended } = ran(world);
  assert.deepEqual([code, stderr, [...appended]], [1, [error], written]);
}

Then(
  'the program fails with {string} and says that it refuses',
  function (this: ProgramsWorld, error: string) {
    failedWith(this, error, [['/runner/output', 'settled=true\n']]);
  },
);

Then(
  'the program fails with {string} and has nowhere to write',
  function (this: ProgramsWorld, error: string) {
    failedWith(this, error, []);
  },
);

Then('the program is lost with {string} and writes no output', function (this: ProgramsWorld, error: string) {
  failedWith(this, error, []);
});

Then('the program printed, in this order:', function (this: ProgramsWorld, table: DataTable) {
  assert.deepEqual(
    ran(this).stdout,
    table.raw().map((row) => row[0]),
  );
});

Then('the program said {string}', function (this: ProgramsWorld, line: string) {
  assert.ok(ran(this).stdout.includes(line), ran(this).stdout.join('\n'));
});

Then(
  'the forge was asked, with the token of each call, in this order:',
  function (this: ProgramsWorld, table: DataTable) {
    assert.deepEqual(
      ran(this).calls,
      table.raw().map((row) => row.join(' ')),
    );
  },
);

Then('the forge was asked {int} times', function (this: ProgramsWorld, count: number) {
  assert.equal(ran(this).calls.length, count, ran(this).calls.join('\n'));
});

Then('the verifier was asked, in this order:', function (this: ProgramsWorld, table: DataTable) {
  assert.deepEqual(
    ran(this).verified,
    table.raw().map((row) => row.join(' ')),
  );
});

Then('the verifier was asked {int} times', function (this: ProgramsWorld, count: number) {
  assert.equal(ran(this).verified.length, count, ran(this).verified.join('\n'));
});

Then('the verifier was asked nothing', function (this: ProgramsWorld) {
  assert.deepEqual(ran(this).verified, []);
});

Then('the body of {string} is:', function (this: ProgramsWorld, call: string, body: string) {
  assert.deepEqual(ran(this).bodies.get(call), JSON.parse(body));
});
