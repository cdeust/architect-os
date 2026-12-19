// The entry point of the command (features/entry.feature): what cli.ts gives main.ts of its process.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubForge, loopDependencies, type LoopDependencies } from '../../src/main.js';
import { Then, When, type LoopWorld } from './support.js';

interface Built {
  proc: Parameters<typeof loopDependencies>[0];
  deps: LoopDependencies;
}

const built = (world: LoopWorld): Built => world.state['loopEntry'] as Built;

When('I build the loop dependencies of a fake process with the arguments {string}', function (args: string) {
  const written: string[] = [];
  const proc = {
    argv: args.split(' '),
    env: { GITHUB_REPOSITORY: 'cdeust/architect-os' },
    stdout: { write: (text: string) => written.push(`out:${text}`) },
    stderr: { write: (text: string) => written.push(`err:${text}`) },
  };
  this.state['loopEntry'] = { proc, deps: loopDependencies(proc) } satisfies Built;
});

Then(
  'the loop dependencies hold the arguments {string} and the environment of that process',
  function (args: string) {
    const { proc, deps } = built(this);
    assert.deepEqual(deps.argv, args.split(' '));
    assert.equal(deps.env, proc.env);
  },
);

Then(
  'the loop dependencies read and append the files of the job, write to the streams of that process and read the forge of GitHub',
  function () {
    const { proc, deps } = built(this);
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'loop-entry-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const file = join(root, 'summary.md');
    writeFileSync(file, 'é\n');
    assert.equal(deps.readText(file), 'é\n');
    deps.appendText(file, 'line\n');
    assert.equal(readFileSync(file, 'utf8'), 'é\nline\n');
    assert.equal(deps.stdout, proc.stdout);
    assert.equal(deps.stderr, proc.stderr);
    assert.equal(deps.forge, githubForge);
  },
);
