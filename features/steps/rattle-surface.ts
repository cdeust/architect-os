import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { ArchitectWorld } from '../support/world.js';
import { runNamed } from '../support/merge-chain.js';
import {
  GATE_RECEIPT,
  type Json,
  MAIN_REF,
  baseScenario,
  gateReceipt,
  proofOf,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import { ROOT, Then, When, stored } from './helpers.js';
import { commit, git, put } from '../support/rattle-proof.js';

/**
 * What would decide on main after a merge (docs/design/journal/430.md): rattle/surface.py on real histories, in
 * repositories of its own, then the program of the job merge on what it says, with the committed table.
 */
const SURFACE = join(ROOT, 'rattle/surface.py');
const LIST = 'rattle/surface.json';
const LINES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', ''].join('\n');

type Edit = (folder: string) => void;
const edits =
  (path: string, from: string, to: string): Edit =>
  (folder) => {
    const text = readFileSync(join(folder, path), 'utf8');
    assert.ok(text.includes(from), `${path} has no ${from}`);
    put(folder, path, text.replace(from, to));
  };
const lists =
  (value: unknown): Edit =>
  (folder) =>
    put(folder, LIST, JSON.stringify(value));
/** What a side does, one commit for each. */
const DONE: Record<string, readonly Edit[]> = {
  'does nothing': [],
  'changes a table': [edits('rattle/tables/a.tsv', 'one', 'another')],
  'changes the end of that table': [edits('rattle/tables/a.tsv', 'nine', 'the last')],
  'changes that line of the table in another way': [edits('rattle/tables/a.tsv', 'one', 'a third')],
  'changes the reader': [edits('reader.py', 'one', 'another')],
  'changes a document': [edits('docs/guide.md', 'one', 'another')],
  'changes the end of that document': [edits('docs/guide.md', 'nine', 'the last')],
  'changes a table and takes it back': [
    edits('rattle/tables/a.tsv', 'one', 'another'),
    edits('rattle/tables/a.tsv', 'another', 'one'),
  ],
  'moves a document among the tables': [
    (folder) => {
      renameSync(join(folder, 'docs/guide.md'), join(folder, 'rattle/tables/guide.md'));
    },
  ],
  'adds a reader to the list': [
    (folder) => {
      put(folder, 'another.py', LINES);
      lists(['another.py', 'rattle', 'reader.py'])(folder);
    },
  ],
  // git keeps the bytes of a name, and these are no text in UTF-8.
  'adds a file whose name is no text': [
    (folder) =>
      writeFileSync(Buffer.concat([Buffer.from(join(folder, 'docs/')), Buffer.from([0xe9])]), LINES),
  ],
  'takes the document away': [(folder) => rmSync(join(folder, 'docs/guide.md'))],
  'adds the document to the list': [lists(['docs/guide.md', 'rattle', 'reader.py'])],
  'makes the reader a program': [(folder) => chmodSync(join(folder, 'reader.py'), 0o755)],
};
const done = (what: string): readonly Edit[] => {
  const edit = DONE[what];
  assert.ok(edit !== undefined, `no side ${what}`);
  return edit;
};

/** The surface of a commit, by the reader that the gate uses. */
export const surfaceOf = (repository: string, at: string): string => {
  const script = `import runpy, sys
tool = runpy.run_path(sys.argv[1])
print(tool["canonical"](tool["surface_of"](sys.argv[2], sys.argv[3])), end="")`;
  const { status, stdout, stderr } = spawnSync(
    'python3',
    ['-I', '-B', '-c', script, SURFACE, repository, at],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(status, 0, stderr);
  return stdout;
};

interface Said {
  status: number | null;
  stderr: string;
  outputs: Record<string, string>;
  proved: string;
  tip: string;
  main: string;
  run: string;
  calls: string[];
  left: string[];
}
/** The server, with what the branch did and the gate judged, and what main did since. */
function histories(world: ArchitectWorld): { root: string; server: string } {
  const root = mkdtempSync(join(tmpdir(), 'aos-surface-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const server = join(root, 'owner/server');
  mkdirSync(server, { recursive: true });
  git(server, 'init', '--quiet', '-b', 'main');
  // What GitHub allows: a clone without the files, and the fetch of a commit by its name.
  git(server, 'config', 'uploadpack.allowFilter', 'true');
  git(server, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  for (const path of ['rattle/tables/a.tsv', 'reader.py', 'docs/guide.md']) put(server, path, LINES);
  lists(['rattle', 'reader.py'])(server);
  commit(server, 'What main had');
  return { root, server };
}
function advance(server: string, what: readonly Edit[]): string {
  for (const edit of what) {
    edit(server);
    commit(server, 'A change');
  }
  return git(server, 'rev-parse', 'HEAD').trim();
}
const TOKEN = 'the token of the job';
interface Asked {
  head: string;
  run: string;
  proved: string;
}
/** `run`: the commit of main that the run of the merge takes its files from. */
function ask(root: string, server: string, { head, run, proved }: Asked): Said {
  put(
    root,
    'bin/git',
    `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$TOOL_LOG"\nPATH="$REAL_PATH" exec git "$@"\n`,
  );
  chmodSync(join(root, 'bin/git'), 0o755);
  mkdirSync(join(root, 'scratch'));
  for (const name of ['base64', 'json', 'os', 'subprocess', 'tempfile'])
    put(root, `work/${name}.py`, 'raise SystemExit("planted")\n');
  const { status, stderr } = spawnSync('python3', ['-I', '-B', SURFACE, 'merged', head, run], {
    cwd: join(root, 'work'),
    encoding: 'utf8',
    env: {
      PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
      REAL_PATH: process.env['PATH'],
      TMPDIR: join(root, 'scratch'),
      TOOL_LOG: join(root, 'git.log'),
      GITHUB_OUTPUT: join(root, 'output'),
      GITHUB_REPOSITORY: 'owner/server',
      GITHUB_SERVER_URL: `file://${root}`,
      GH_TOKEN: TOKEN,
    },
  });
  const given = existsSync(join(root, 'output')) ? readFileSync(join(root, 'output'), 'utf8') : '';
  return {
    status,
    stderr,
    outputs: Object.fromEntries(
      given
        .split('\n')
        .filter(Boolean)
        .map((line) => line.split(/=(.*)/s).slice(0, 2) as [string, string]),
    ),
    proved,
    tip: git(server, 'rev-parse', 'main').trim(),
    main: status === 0 ? surfaceOf(server, 'main') : '',
    run: status === 0 ? surfaceOf(server, run) : '',
    calls: readFileSync(join(root, 'git.log'), 'utf8').split('\n').filter(Boolean),
    left: readdirSync(join(root, 'scratch')),
  };
}
const said = (world: ArchitectWorld): Said => stored<Said>(world, 'surfaces');

When(
  /^the gate judged a branch that (.+), and main (.+?) before (?:its merge|its run, then (.+) while it waited)$/,
  function (branch: string, main: string, meanwhile: string | null) {
    const { root, server } = histories(this);
    git(server, 'checkout', '--quiet', '-b', 'branch');
    const head = advance(server, done(branch));
    // The gate judges the merge of the branch into main, as GitHub makes it when the run starts.
    git(server, 'checkout', '--quiet', 'main');
    git(
      server,
      '-c',
      'user.name=a',
      '-c',
      'user.email=a@test',
      'merge',
      '--quiet',
      '--no-ff',
      '--no-edit',
      head,
    );
    const proved = surfaceOf(server, 'HEAD');
    git(server, 'reset', '--quiet', '--hard', branch === 'does nothing' ? 'HEAD' : 'HEAD^1');
    // GitHub gives the run of the chain the files that main has when it starts.
    const run = advance(server, done(main));
    advance(server, done(meanwhile ?? 'does nothing'));
    this.state['surfaces'] = ask(root, server, { head, run, proved });
  },
);
When(/^main has a list of what decides that (.+)$/, function (what: string) {
  const value = LISTS[what];
  assert.ok(value !== undefined, `no list that ${what}`);
  const { root, server } = histories(this);
  const head = git(server, 'rev-parse', 'HEAD').trim();
  rmSync(join(server, LIST));
  if (typeof value === 'string') put(server, LIST, value);
  else value(server);
  commit(server, 'Another list');
  this.state['surfaces'] = ask(root, server, { head, run: head, proved: '' });
});
const LISTS: Record<string, string | Edit> = {
  'is not JSON': 'rattle\n',
  'is not a list': '{"rattle": true}',
  'names what is not a path': '["rattle", 1]',
  'has a name that is not ASCII': '["rattle", "réponse"]',
  'has not the programs': '["reader.py"]',
  'is in another order': '["reader.py", "rattle"]',
  'names a path that main has not': '["rattle", "reader.py", "zero.py"]',
  'has a name written as an option': '["--x", "rattle"]',
  'is empty': '[]',
  'names what git takes for a path of no commit': '["", "../x", ":(top)rattle", "rattle", "reader.py"]',
  'is a folder': (folder) => put(folder, `${LIST}/a`, '["rattle", "reader.py"]'),
  'is not there': () => undefined,
};

/** The program of the job merge, on what the two jobs before it give, over a GitHub that merges what it is asked to. */
async function mergeOn({ proved, outputs }: Said): Promise<string> {
  const scenario = baseScenario();
  scenario.answers[MAIN_REF] = {
    ref: 'refs/heads/main',
    object: { type: 'commit', sha: outputs['main_sha'] },
  };
  scenario.receipts[GATE_RECEIPT] = [gateReceipt({ proof: proofOf(JSON.parse(proved) as Json) })];
  const { code, stdout, stderr, calls } = await runNamed('merge', scenario, {
    ...scenario.environment,
    RUN_SURFACE: outputs['run_surface'],
    MAIN_SHA: outputs['main_sha'],
    MAIN_SURFACE: outputs['main_surface'],
    MERGED_SURFACE: outputs['merged_surface'],
  });
  assert.deepEqual([code, stderr], [0, []]);
  const isMade = calls.some((call) => call.includes(' PUT '));
  const last = stdout.at(-1) ?? '';
  assert.equal(isMade, last.includes('Test the confirmed protected merge commit'), last);
  if (isMade) return 'made';
  if (last.includes('a new run decides with what main has now')) return 'decided again';
  return last.includes('conflicts with main') ? 'held: it conflicts' : 'held: no run proved it';
}
Then(/^the merge is (made|decided again|held: .+)$/, async function (expected: string) {
  const surfaces = said(this);
  assert.equal(surfaces.status, 0, surfaces.stderr);
  assert.equal(surfaces.outputs['main_sha'], surfaces.tip);
  assert.equal(surfaces.outputs['main_surface'], surfaces.main);
  assert.equal(surfaces.outputs['run_surface'], surfaces.run);
  assert.equal(await mergeOn(surfaces), expected);
});
Then('the step says {string}, and gives the merge a surface that no commit has', function (words: string) {
  const { status, stderr, outputs } = said(this);
  assert.equal(status, 0, stderr);
  assert.ok(stderr.endsWith(`${words}\n`), stderr);
  assert.equal(outputs['merged_surface'], '{"rattle/surface.json":"not the paths of this merge"}');
});
Then('git alone made it, no argument has the token, and nothing is left', function () {
  const { calls, left, stderr } = said(this);
  assert.ok(calls.length > 0, stderr);
  assert.ok(calls.every((call) => !call.includes(TOKEN) && !call.includes(btoa(`x-access-token:${TOKEN}`))));
  assert.ok(
    calls[0]!.startsWith('clone --bare --quiet --no-tags --single-branch --branch main --filter=blob:none '),
  );
  assert.deepEqual(left, []);
});
Then('what decides is not said, and the step fails on {string}', function (words: string) {
  const { status, stderr, outputs, left } = said(this);
  assert.notEqual(status, 0);
  assert.ok(stderr.includes(words), stderr);
  assert.deepEqual([outputs, left], [{}, []]);
});
