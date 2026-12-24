import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GH_COMMAND, programDependencies, runProgram } from '../../src/main.js';
import { RestForge } from '../../src/infrastructure/rest-forge.js';
import { Then, When, cell, kept, scratchDirectory, type ProgramsWorld } from './support.js';

const FAKE_GH = fileURLToPath(new URL('../../fixtures/fake-gh.mjs', import.meta.url));

interface Ended {
  code: number | null;
  stdout: string;
  stderr: string;
}

When(
  'the programs are started in process with the operands {string}',
  async function (this: ProgramsWorld, operands: string) {
    const ended: Ended = { code: null, stdout: '', stderr: '' };
    ended.code = await runProgram({
      operands: operands === '(none)' ? [] : operands.split(' '),
      environment: {},
      forge: () => assert.fail('no forge is built without a variable of the step'),
      verifier: { verify: () => assert.fail('nothing is verified before the variables of the step') },
      decide: () => assert.fail('nothing is decided before the variables of the step'),
      read: () => assert.fail('nothing is read before the variables of the step'),
      append: () => assert.fail('nothing is written before the variables of the step'),
      stdout: (line) => (ended.stdout += `${line}\n`),
      stderr: (line) => (ended.stderr += `${line}\n`),
      clock: () => assert.fail('the time is not read before the variables of the step'),
      wait: () => assert.fail('nothing waits before the variables of the step'),
    });
    this.state['ended'] = ended;
  },
);

Then(
  'the programs end with {int}, printing {string} and {string}',
  function (this: ProgramsWorld, code: number, stdout: string, stderr: string) {
    assert.deepEqual(kept<Ended>(this, 'ended'), { code, stdout: cell(stdout), stderr: cell(stderr) });
  },
);

When(
  'the real dependencies are built for a step with the environment {string}',
  async function (this: ProgramsWorld, environment: string) {
    const directory = scratchDirectory(this);
    const written: string[] = [];
    const asked: string[] = [];
    const dependencies = programDependencies(
      {
        argv: ['node', 'cli.ts', 'merge'],
        env: JSON.parse(environment) as Record<string, string>,
        stdout: { write: (text: string) => written.push(`out ${text}`) },
        stderr: { write: (text: string) => written.push(`err ${text}`) },
      },
      [process.execPath, FAKE_GH, join(directory, 'record.json'), 'json:[1]'],
      (url, init) => {
        asked.push(`${url} ${(init.headers as Record<string, string>)['Authorization'] ?? ''}`);
        return Promise.resolve(new Response('{"attestations":[]}'));
      },
    );
    const file = join(directory, 'file');
    writeFileSync(file, 'the event');
    dependencies.append(file, ' and more');
    dependencies.stdout('a line');
    dependencies.stderr('an error');
    const forge = dependencies.forge('t0ken');
    const before = Date.now();
    await dependencies.wait(5);
    const waited = dependencies.clock() - before;
    this.state['built'] = {
      operands: dependencies.operands,
      environment: dependencies.environment,
      rest: forge instanceof RestForge,
      answer: await forge.request('GET', '/x'),
      asked,
      read: dependencies.read(file),
      written,
      // One decision of each table.
      decided: [
        dependencies.decide('merge', { is_current: true, is_last: true, is_judged: false, is_mains: false }),
        dependencies.decide('ending', { stopped: true, refused: false }),
        dependencies.decide('patience', { asked_again: true, fits: true }),
      ],
      // A timer may end a millisecond early by the other clock.
      waited: waited >= 4 && waited < 60_000,
      verified: await dependencies.verifier.verify('{}', 'id', 'type'),
      repository: (JSON.parse(readFileSync(join(directory, 'record.json'), 'utf8')) as { argv: string[] })
        .argv[8],
      gh: GH_COMMAND,
    };
  },
);

Then('they are:', function (this: ProgramsWorld, expected: string) {
  assert.deepEqual(kept(this, 'built'), JSON.parse(expected));
});
