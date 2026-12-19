import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { Given, Then, When } from '@cucumber/cucumber';
import type { CodeGraphResult } from '../../tools/plan/src/domain/code-graph.js';
import { productionCodeGraph, runPlan } from '../../tools/plan/src/main.js';
import { sandboxesParent } from '@architect-os/sandbox';
import { installedWorkspace } from '../support/installed-workspace.js';

interface World {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

// The stand-in is a program a child process executes: it is taken from the installed checkout, committed with its mode,
// as the canary probe and the profiles of the runner are. The copy of the mutation tool rewrites every JavaScript file
// without its mode, and lies under the runs of the runtime root, which the codebase profile refuses to read (§286).
const STAND_IN = join(installedWorkspace, 'features', 'fixtures', 'codebase', 'stand-in-codebase.mjs');

/** Every file under `root`, relative and sorted, with its content: what the host compares before and after. */
function snapshot(root: string): Record<string, string> {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  return Object.fromEntries(walk(root).map((file) => [relative(root, file), readFileSync(file, 'utf8')]));
}

/** The private graph folders the production composition makes under the tmp of the run. */
const graphFolders = (): string[] =>
  readdirSync(join(process.env['ARCHITECT_OS_RUN_DIR']!, 'tmp')).filter((name) =>
    name.startsWith('code-graph-'),
  );

Given(
  'a repository holding {string} and a stand-in Codebase pinned for this platform',
  function (this: World, files: string) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cb-srt-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, 'repo');
    for (const file of files.split(', ')) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), `content of ${file}\n`);
    }
    const digest = createHash('sha256').update(readFileSync(STAND_IN)).digest('hex');
    const target = `${process.platform}-${process.arch}`;
    const pins = join(root, 'codebase-pins');
    writeFileSync(
      pins,
      `0.15.0 ${target} ai-architect-mcp-codebase-stand-in.tar.gz ${'a'.repeat(64)} ${digest}\n`,
    );
    this.state['srt-graph'] = { repo, pins, before: snapshot(repo), folders: graphFolders() };
  },
);

When(
  'the production code graph reads that repository under srt',
  { timeout: 90_000 },
  async function (this: World) {
    const { repo, pins } = this.state['srt-graph'] as { repo: string; pins: string };
    this.state['srt-read'] = await (
      await productionCodeGraph(STAND_IN, pins, installedWorkspace)
    ).files(repo);
  },
);

Then(
  'the production Define reader returns only the named symbol from that graph under srt',
  { timeout: 90_000 },
  async function (this: World) {
    const { repo, pins } = this.state['srt-graph'] as { repo: string; pins: string };
    const reader = await productionCodeGraph(STAND_IN, pins, installedWorkspace);
    const snapshot = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
    assert.deepEqual(await reader.grounding(repo, snapshot, 'total'), {
      ...snapshot,
      producer: {
        version: '0.15.0',
        binary_sha256: createHash('sha256').update(readFileSync(STAND_IN)).digest('hex'),
      },
      graph_stats: { nodes: 1, edges: 0, communities: 0, processes: 0 },
      matched_symbols: [
        { qualified_name: 'src/index.js::total', file_path: 'src/index.js', match_mode: 'verbatim' },
      ],
    });
  },
);

Then('the code graph under srt holds exactly {string}', function (this: World, files: string) {
  const read = this.state['srt-read'] as CodeGraphResult;
  assert.equal(read.status, 'ok', JSON.stringify(read));
  if (read.status === 'ok') assert.deepEqual(read.graph.files, files.split(', '));
});

Then('the repository read under srt holds exactly what it held before', function (this: World) {
  const { repo, before } = this.state['srt-graph'] as { repo: string; before: Record<string, string> };
  assert.deepEqual(snapshot(repo), before);
});

Then('no graph folder is left under the tmp of the run', function (this: World) {
  const { folders } = this.state['srt-graph'] as { folders: string[] };
  assert.deepEqual(graphFolders(), folders);
});

// An interruption of plan prepare-graph while Codebase analyses, under srt: what is left on the host afterwards.

interface Interrupted {
  readonly root: string;
  readonly repo: string;
  readonly codebase: string;
  readonly pins: string;
  printed?: { code: number; out: string; err: string };
  /** The processes naming the copy while Codebase analysed: the probe that must find none afterwards found these. */
  running?: string[];
  /** The graph folder and the sandbox folder of this reading, by name, seen while Codebase analysed. */
  graph?: string;
  sandbox?: string;
}

const EXAMPLE = join('docs', 'examples', 'first-plan');

/** The sandbox folder srt was started with: its settings file `aos-sb/s-…/profile.json` is on its command line. */
const sandboxOf = (lines: readonly string[]): string | undefined =>
  lines.map((line) => /\/aos-sb\/(s-[^/\s]+)\//.exec(line)?.[1]).find((name) => name !== undefined);

/** The processes of the host whose command line names `path`: the srt process and Codebase under it, if any is left. */
function processesNaming(path: string): string[] {
  const listed = spawnSync('ps', ['-A', '-o', 'pid=,command='], { encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  return listed.stdout.split('\n').filter((line) => line.includes(path));
}

Given(
  'a repository holding {string} and a stand-in Codebase pinned for this platform, at a path of its own',
  function (this: World, files: string) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cb-int-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, 'repo');
    for (const file of files.split(', ')) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), `content of ${file}\n`);
    }
    // A copy of the stand-in under a name no other process has, in the repository the profile lets Codebase read and
    // not write: the host finds what is left of srt and of Codebase by that path on their command lines.
    const codebase = join(
      repo,
      `codebase-${createHash('sha256').update(root).digest('hex').slice(0, 12)}.mjs`,
    );
    writeFileSync(codebase, readFileSync(STAND_IN), { mode: 0o755 });
    const digest = createHash('sha256').update(readFileSync(codebase)).digest('hex');
    const pins = join(root, 'codebase-pins');
    const target = `${process.platform}-${process.arch}`;
    writeFileSync(
      pins,
      `0.15.0 ${target} ai-architect-mcp-codebase-stand-in.tar.gz ${'a'.repeat(64)} ${digest}\n`,
    );
    const proposal = JSON.parse(readFileSync(join(EXAMPLE, 'proposal.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    writeFileSync(join(root, 'proposal.json'), JSON.stringify({ ...proposal, files: ['README.md'] }));
    const arranged: Interrupted = { root, repo, codebase, pins };
    this.state['interrupted'] = arranged;
  },
);

When(
  'plan prepare-graph reads that repository under srt and the operator sends {string} once Codebase analyses',
  { timeout: 90_000 },
  async function (this: World, signal: string) {
    const arranged = this.state['interrupted'] as Interrupted;
    const signals = new EventEmitter();
    const printed = { code: -1, out: '', err: '' };
    const run = runPlan(
      {
        argv: [
          process.execPath,
          'plan',
          'prepare-graph',
          join(EXAMPLE, 'define.json'),
          join(arranged.root, 'proposal.json'),
          join(EXAMPLE, 'policy.json'),
          arranged.repo,
          arranged.codebase,
        ],
        stdout: { write: (text: string) => (printed.out += text) },
        stderr: { write: (text: string) => (printed.err += text) },
        on: (name: string, handler: () => void) => signals.on(name, handler),
        off: (name: string, handler: () => void) => signals.off(name, handler),
      },
      undefined,
      undefined,
      (binary) => productionCodeGraph(binary, arranged.pins, installedWorkspace),
    ).then((code) => (printed.code = code));
    // Codebase marks, in its graph folder, that it started the analysis of this repository, which never answers. A
    // reading that ends first ends the wait too, and the next step names how it ended.
    let ended = false;
    void run.then(() => (ended = true));
    const runTmp = join(process.env['ARCHITECT_OS_RUN_DIR']!, 'tmp');
    const analysing = () =>
      graphFolders().find((name) => {
        const started = join(runTmp, name, 'started');
        return existsSync(started) && readFileSync(started, 'utf8') === arranged.repo;
      });
    while (!ended && (arranged.graph = analysing()) === undefined)
      await new Promise((done) => setTimeout(done, 50));
    arranged.running = processesNaming(arranged.codebase);
    arranged.sandbox = sandboxOf(arranged.running);
    signals.emit(signal);
    await run;
    arranged.printed = printed;
  },
);

Then('plan prepare-graph under srt exits 2 saying only {string}', function (this: World, said: string) {
  const { printed } = this.state['interrupted'] as Interrupted;
  assert.deepEqual(printed, { code: 2, out: '', err: `architect-os plan: ${said}\n` });
});

Then('no process of that Codebase is left, and no graph folder nor sandbox folder', function (this: World) {
  const arranged = this.state['interrupted'] as Interrupted;
  assert.ok(arranged.running!.length > 0, 'the probe saw no process of Codebase while it analysed');
  assert.ok(
    arranged.graph !== undefined && arranged.sandbox !== undefined,
    'no folder of this reading was seen',
  );
  assert.deepEqual(processesNaming(arranged.codebase), []);
  assert.equal(existsSync(join(process.env['ARCHITECT_OS_RUN_DIR']!, 'tmp', arranged.graph)), false);
  assert.equal(existsSync(join(sandboxesParent(tmpdir()), arranged.sandbox)), false);
});
