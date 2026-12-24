import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DataTable } from '@cucumber/cucumber';
import type { AttestationVerifier, Decide, Forge } from '../../src/domain/ports.js';
import { LostAnswer, ShapeError } from '../../src/domain/refusal.js';
import { decisionsOf } from '../../src/infrastructure/decision-table.js';
import { GhAttestation } from '../../src/infrastructure/gh-attestation.js';
import { MemoryAttestation } from '../../src/infrastructure/memory-attestation.js';
import { memoryDecisions } from '../../src/infrastructure/memory-decisions.js';
import { MemoryForge } from '../../src/infrastructure/memory-forge.js';
import { type Fetch, RestForge } from '../../src/infrastructure/rest-forge.js';
import { decide } from './fixtures.js';
import { Given, Then, When, cell, kept, scratchDirectory, type ProgramsWorld } from './support.js';

const FAKE_GH = fileURLToPath(new URL('../../fixtures/fake-gh.mjs', import.meta.url));

/** What a fetch was asked: the URL, the method, the headers and the body, as the REST adapter built them. */
interface Asked {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body?: string;
}

/** What the stand-in for gh recorded of a verification: its arguments, the files among them and their texts. */
interface Given {
  argv: string[];
  files: string[];
  texts: string[];
}

/** The answer of one call of a contract scenario: what the call returned, or the words it was refused or lost with. */
async function settle(call: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await call());
  } catch (error) {
    return `${error instanceof LostAnswer ? 'lost' : 'refused'}: ${(error as Error).message}`;
  }
}

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

Then('the reader of the table answers what each line of {string} says', function (path: string) {
  const table = readFileSync(join(ROOT, path), 'utf8');
  const decide = decisionsOf(() => table);
  const titles = new Map<string, string[]>();
  let asked = 0;
  for (const line of table.split('\n').filter(Boolean)) {
    const [decision, ...cells] = line.split('\t') as [string, ...string[]];
    const answer = cells.pop();
    const title = titles.get(decision);
    if (title === undefined) {
      titles.set(decision, cells);
      continue;
    }
    const facts = Object.fromEntries(title.map((name, index) => [name, cells[index] === '1']));
    assert.equal(decide(decision, facts), answer, line);
    asked += 1;
  }
  assert.ok(asked > 0, 'the table has no line');
});

/** One line of a decision on two facts: its cells and its answer. */
type Line = readonly [one: string, two: string, answer: string];
const DECIDERS: Readonly<Record<string, (names: readonly string[], lines: readonly Line[]) => Decide>> = {
  table: ([decision, ...facts], lines) => {
    const rows = [[...facts, 'answer'], ...lines].map((cells) => `${[decision, ...cells].join('\t')}\n`);
    return decisionsOf(() => rows.join(''));
  },
  memory: ([decision, first, second], lines) =>
    memoryDecisions(
      lines.map(([one, two, answer]) => [
        decision!,
        { [first!]: one === '1', [second!]: two === '1' },
        answer,
      ]),
    ),
};

Given(
  'the decisions of the {string} on {string}, from the facts {string} and {string}, whose lines are {string}',
  function (this: ProgramsWorld, adapter: string, decision: string, one: string, two: string, lines: string) {
    const build = DECIDERS[adapter];
    assert.ok(build !== undefined, `no adapter ${adapter}`);
    this.state['decide'] = build(
      [decision, one, two],
      lines
        .split(' ')
        .filter(Boolean)
        .map((cells) => [cells[0]!, cells[1]!, cells === '10' ? 'waits' : 'due']),
    );
  },
);

When(
  'the decision {string} is asked with the facts {string}',
  function (this: ProgramsWorld, decision: string, facts: string) {
    const said = facts.split(' ').map((fact) => fact.split('=') as [string, string]);
    try {
      this.state['answer'] = kept<Decide>(this, 'decide')(
        decision,
        Object.fromEntries(said.map(([name, held]) => [name, held === '1'])),
      );
    } catch (error) {
      assert.ok(error instanceof ShapeError);
      this.state['answer'] = `failed: ${error.message}`;
    }
  },
);

Then('the decision is {string}', function (this: ProgramsWorld, expected: string) {
  assert.equal(kept<string>(this, 'answer'), expected);
});

Given(
  'the forge {string} answers {string} with {int} and {string}',
  function (this: ProgramsWorld, adapter: string, key: string, status: number, body: string) {
    const asked: Asked[] = [];
    this.state['asked'] = asked;
    if (adapter === 'memory') {
      this.state['forge'] = new MemoryForge({
        [key]: status < 300 ? (JSON.parse(body) as unknown) : { '(http status)': status },
      });
      return;
    }
    assert.equal(adapter, 'rest');
    const fetcher: Fetch = (url, init) => {
      asked.push({
        url,
        method: init.method,
        headers: init.headers as Record<string, string>,
        ...(init.body === undefined ? {} : { body: init.body as string }),
      });
      // The body of an answer without content is null: Response refuses any other.
      return Promise.resolve(new Response(status === 204 ? null : cell(body), { status }));
    };
    this.state['forge'] = new RestForge('t0ken', fetcher, decide);
  },
);

Given(
  'the REST forge answers with {int}, the headers {string} and the body {string}',
  function (this: ProgramsWorld, status: number, headers: string, body: string) {
    const given = Object.fromEntries(
      cell(headers)
        .split(', ')
        .filter(Boolean)
        .map((header) => header.split(': ') as [string, string]),
    );
    const answer = (): Promise<Response> =>
      Promise.resolve(new Response(cell(body), { status, headers: given }));
    this.state['forge'] = new RestForge('t0ken', answer, decide);
  },
);

Given('the REST forge whose answer breaks off', function (this: ProgramsWorld) {
  const broken = new ReadableStream({ start: (stream) => stream.error(new Error('t0ken')) });
  this.state['forge'] = new RestForge('t0ken', () => Promise.resolve(new Response(broken)), decide);
});

Given('the REST forge whose fetch rejects', function (this: ProgramsWorld) {
  const fetcher: Fetch = () => Promise.reject(new TypeError('fetch failed t0ken'));
  this.state['forge'] = new RestForge('t0ken', fetcher, decide);
});

Given(
  'the memory forge answers {string} in turn with {string}',
  function (this: ProgramsWorld, key: string, turns: string) {
    this.state['forge'] = new MemoryForge({ [key]: { '(in turn)': JSON.parse(turns) as unknown } });
  },
);

Given(
  'the memory forge answers {string} until {string} with {string}',
  function (this: ProgramsWorld, key: string, call: string, answers: string) {
    const [before, after] = JSON.parse(answers) as unknown[];
    this.state['forge'] = new MemoryForge({ [key]: { '(until)': [call, before, after] }, [call]: [] });
  },
);

When(
  'the forge is asked {string} {string}',
  async function (this: ProgramsWorld, method: string, path: string) {
    const forge = kept<Forge>(this, 'forge');
    this.state['answer'] = await settle(() => forge.request(method as 'GET', path));
  },
);

When(
  'the forge is asked {string} {string} with the body {string}',
  async function (this: ProgramsWorld, method: string, path: string, body: string) {
    const forge = kept<Forge>(this, 'forge');
    this.state['answer'] = await settle(() => forge.request(method as 'POST', path, JSON.parse(body)));
  },
);

When(
  'the forge is asked {string} {string} {int} times',
  async function (this: ProgramsWorld, method: string, path: string, times: number) {
    const forge = kept<Forge>(this, 'forge');
    const answers: string[] = [];
    for (let turn = 0; turn < times; turn += 1)
      answers.push(await settle(() => forge.request(method as 'GET', path)));
    this.state['answer'] = answers.join(' ');
  },
);

Then('the forge answers {string}', function (this: ProgramsWorld, expected: string) {
  assert.equal(kept<string>(this, 'answer'), expected);
});

Then('the fetch was asked:', function (this: ProgramsWorld, expected: string) {
  assert.deepEqual(kept<Asked[]>(this, 'asked'), JSON.parse(expected));
});

Then('the memory forge recorded:', function (this: ProgramsWorld, table: DataTable) {
  assert.deepEqual(
    kept<MemoryForge>(this, 'forge').calls.map((call) => JSON.stringify(call)),
    table.raw().map((row) => row[0]),
  );
});

Given(
  'the verifier {string} answers {string}',
  function (this: ProgramsWorld, adapter: string, mode: string) {
    const directory = scratchDirectory(this);
    const record = join(directory, 'record.json');
    this.state['record'] = record;
    if (adapter === 'memory') {
      const answers: Record<string, unknown> =
        mode === 'exit'
          ? {}
          : { 'the type': mode.startsWith('(') ? { [mode]: 'the words' } : JSON.parse(mode.slice(5)) };
      this.state['verifier'] = new MemoryAttestation(answers);
      return;
    }
    const command: [string, ...string[]] =
      adapter === 'gh' ? [process.execPath, FAKE_GH, record, mode] : [join(directory, 'no such program')];
    const hangs = ['sleep', 'silent'].includes(mode);
    this.state['verifier'] = new GhAttestation(command, 'o/r', hangs ? 300 : 30_000, attestations(this));
  },
);

Given(
  'the memory verifier answers {string} for the subject {string}, and {string} for any other',
  function (this: ProgramsWorld, one: string, subject: string, others: string) {
    this.state['verifier'] = new MemoryAttestation({
      [`the type ${subject}`]: JSON.parse(one) as unknown,
      'the type': JSON.parse(others) as unknown,
    });
  },
);

/** The attestations of the subject `{"run_id":50}`, as GitHub lists them, and the forge that is asked for them. */
const OF_SUBJECT =
  'GET /repos/o/r/attestations/sha256:e3a5d4b1db35bb31429e315a74432d694ce3648311ad5152ac14c31afa421908?per_page=100&predicate_type=the%20type';
function attestations(world: ProgramsWorld): MemoryForge {
  const answer = world.state['attestations'] ?? {
    attestations: [{ bundle: { a: 1 } }, { bundle: { b: 2 } }],
  };
  const forge = new MemoryForge({ [OF_SUBJECT]: answer });
  world.state['asked for'] = forge;
  return forge;
}

Given(
  'GitHub answers the attestations of the subject with {string}',
  function (this: ProgramsWorld, answer: string) {
    this.state['attestations'] = JSON.parse(answer) as unknown;
  },
);

When('the verifier is asked for the subject {string}', async function (this: ProgramsWorld, subject: string) {
  const verifier = kept<AttestationVerifier>(this, 'verifier');
  this.state['answer'] = await settle(() => verifier.verify(subject, 'the identity', 'the type'));
});

Then('the verifier answers {string}', function (this: ProgramsWorld, expected: string) {
  assert.equal(kept<string>(this, 'answer'), expected);
});

Then('gh was given these files, all removed after it:', function (this: ProgramsWorld, table: DataTable) {
  const given = JSON.parse(readFileSync(kept<string>(this, 'record'), 'utf8')) as Given;
  assert.deepEqual(
    given.files.map((file, index) => [basename(file), given.texts[index]]),
    table.raw().map(([name, text]) => [name, cell(text as string)]),
  );
  for (const file of given.files) {
    assert.equal(dirname(dirname(file)), tmpdir(), `${file} is outside the temporary directory`);
    assert.equal(existsSync(file), false, `${file} is left on the runner`);
  }
});

Then('gh was given the arguments {string}', function (this: ProgramsWorld, expected: string) {
  const { argv, files } = JSON.parse(readFileSync(kept<string>(this, 'record'), 'utf8')) as Given;
  const words = argv.map((argument) => (files.includes(argument) ? `<${basename(argument)}>` : argument));
  assert.equal(words.join(' '), expected);
});

Then('GitHub was asked {string}', function (this: ProgramsWorld, expected: string) {
  const { calls } = kept<MemoryForge>(this, 'asked for');
  assert.deepEqual(
    calls.map(([method, path]) => `${method} ${path}`),
    [expected],
  );
});

Then('the memory verifier recorded the subject {string}', function (this: ProgramsWorld, subject: string) {
  assert.deepEqual(kept<MemoryAttestation>(this, 'verifier').calls, [[subject, 'the identity', 'the type']]);
});
