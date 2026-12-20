import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveExecutable } from '@architect-os/sandbox';
import type { Target } from '../../src/domain/target.js';
import { deliverDependencies, runHostedGate, type DeliverDependencies } from '../../src/main.js';
import { temporaryDirectory } from './fixtures.js';
import { gateRuntime } from './gate-runtime.js';
import { gitFixture } from './git-fixture.js';
import { REPOSITORY, Then } from './support.js';
import { COMMITTED_TARGET } from './target.js';

const commit = 'a'.repeat(40);
const destination = 'b'.repeat(40);
const target = 'tools/deliver/targets/architect-os.json';

function description(trial: string): string {
  const value = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8')) as Target;
  if (trial === 'no gate') {
    value.requires.gate = 'none';
    value.appendOnly = [];
  }
  if (trial === 'partial gate')
    value.requires.gate = { command: ['npm', 'run', 'gate', '--', '--job', 'macos'] };
  return JSON.stringify(value);
}

// A private PATH holds the only npm the fixture can call. The stand-in uses the real receipt writer.
function tools(bin: string, trial: string, worktree: string): void {
  // The macOS developer-tools shim selects its tool by argv[0]. A symlink named fixture-git
  // would ask it to run a tool of that name. Keep the private lookup, then exec Git by its own name.
  const git = resolveExecutable('git', process.env.PATH);
  writeFileSync(join(bin, 'fixture-git'), `#!/bin/sh\nexec "${git}" "$@"\n`, { mode: 0o700 });
  const sha = trial === 'no receipt' ? 'none' : trial === 'other commit' ? destination : commit;
  const base = trial === 'no destination' ? 'none' : trial === 'other destination' ? commit : destination;
  const gate = join(REPOSITORY, 'tools/deliver/fixtures/fake-gate.mjs');
  writeFileSync(
    join(bin, 'npm'),
    `#!/bin/sh
set -e
test "$PWD" = "${worktree}"
test "$PG_BIN" = fixture-postgres
test -z "$GITHUB_TOKEN$GH_TOKEN$ACTIONS_ID_TOKEN_REQUEST_TOKEN$GITHUB_OUTPUT"
echo "private stdout"
echo "private stderr" >&2
case "$*" in
  'ci --ignore-scripts')
    echo install >> "${bin}/calls"
    exit ${trial === 'failed installation' ? 1 : 0} ;;
  'run gate')
    echo gate >> "${bin}/calls"
    exec "${process.execPath}" "${gate}" publish ${sha} ${trial === 'failed gate with receipt' ? 1 : 0} ${base} ;;
  *) exit 2 ;;
esac
`,
    { mode: 0o700 },
  );
}

Then(
  'the hosted gate with {string} gives {string} after {string}',
  async function (trial: string, result: string, calls: string) {
    const git = gitFixture(this);
    git.commitFile('launcher', undefined, target, description(trial));
    git.checkout('launcher');
    const root = realpathSync(git.work);
    if (trial === 'uncommitted target') writeFileSync(join(root, target), '{}');

    const bin = realpathSync(temporaryDirectory(this));
    let worktree = realpathSync(temporaryDirectory(this));
    // A conflicting description in the independent candidate never determines the command.
    git.git(worktree, 'init', '--quiet');
    mkdirSync(dirname(join(worktree, target)), { recursive: true });
    writeFileSync(join(worktree, target), description('no gate'));
    git.git(worktree, 'add', target);
    git.git(worktree, 'commit', '--quiet', '-m', 'Candidate');
    if (trial === 'aliased checkout') {
      symlinkSync(worktree, join(bin, 'alias'));
      worktree = join(bin, 'alias');
    }
    if (trial === 'launcher as candidate') worktree = root;
    if (trial === 'candidate under launcher') worktree = join(root, 'tools');
    if (trial === 'launcher under candidate') worktree = dirname(root);
    tools(bin, trial, worktree);

    const runtime = gateRuntime(this);
    const defaults = deliverDependencies(process);
    const output: string[] = [];
    const stream = { write: (text: string) => output.push(text) };
    const deps: DeliverDependencies = {
      ...defaults,
      launcher: { root, target },
      config: trial === 'bad config' ? join(bin, 'absent') : defaults.config,
      git: trial === 'missing git' ? 'missing-git' : 'fixture-git',
      stdout: stream,
      stderr: stream,
      env: {
        ...runtime.env,
        PATH: bin,
        PG_BIN: 'fixture-postgres',
        GITHUB_TOKEN: 'fixture-only',
        GH_TOKEN: 'fixture-only',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-only',
        GITHUB_OUTPUT: 'fixture-only',
        ARCHITECT_OS_ADMISSION_BINDING:
          trial === 'missing admission' ? undefined : runtime.env.ARCHITECT_OS_ADMISSION_BINDING,
      },
    };
    const run = runHostedGate(deps, {
      worktree,
      commit: trial === 'malformed commit' ? '!' + commit : commit,
      destination: trial === 'malformed destination' ? destination + '!' : destination,
    });
    if (result === 'passed') await run;
    else await assert.rejects(run, { message: result });
    assert.deepEqual(output, []);
    const trace = join(bin, 'calls');
    const seen = existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n') : [];
    assert.deepEqual(seen, calls === 'none' ? [] : calls.split(', '));
    if (seen.length > 0) {
      const log = readFileSync(join(runtime.run, 'reports/deliver-gate.log'), 'utf8');
      assert.match(log, /private stdout/);
      assert.match(log, /private stderr/);
    }
  },
);
