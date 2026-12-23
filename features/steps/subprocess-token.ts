import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { ACTIONS, runsTheAction, type RawJob, type RawWorkflow } from './claude-review-workflow.js';
import { ROOT, stored, Then, When } from './helpers.js';

type World = Parameters<typeof stored>[0];

/**
 * Which forge token a subprocess of a Claude session in CI can see (docs/design/journal/220.md, § 5; the brick
 * `subprocess-token`, gap C-6). The action puts the token it is given in GITHUB_TOKEN and GH_TOKEN of Claude Code
 * (src/entrypoints/run.ts l. 299-300 at 92108e37) and gives it by name to its own MCP servers
 * (src/mcp/install-mcp-server.ts); CLAUDE_CODE_SUBPROCESS_ENV_SCRUB leaves both names. So what holds is which token a
 * job of a model has, and which subprocess its session may start at all. The table is derived from the committed
 * workflows, the managed settings each installs and the root of the repository; a broken copy changes it.
 */

const WORKFLOWS = join(ROOT, '.github/workflows');

interface Tree {
  workflows: Record<string, RawWorkflow>;
  settings: Record<string, Record<string, unknown>>;
  projectServers: boolean;
}

function committed(): Tree {
  const workflows: Record<string, RawWorkflow> = {};
  for (const file of readdirSync(WORKFLOWS)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()) {
    workflows[file] = parse(readFileSync(join(WORKFLOWS, file), 'utf8')) as RawWorkflow;
  }
  const settings: Record<string, Record<string, unknown>> = {};
  for (const [file, { directory }] of Object.entries(ACTIONS)) {
    settings[file] = JSON.parse(
      readFileSync(join(ROOT, directory, 'managed-settings.json'), 'utf8'),
    ) as Record<string, unknown>;
  }
  return { workflows, settings, projectServers: existsSync(join(ROOT, '.mcp.json')) };
}

const stepsOf = (job: RawJob): Record<string, unknown>[] => (job.steps ?? []) as Record<string, unknown>[];
const modelStep = (job: RawJob) => stepsOf(job).find((step) => runsTheAction(step));

/** The permissions of a job, `scope:level` sorted, or the whole word when GitHub reads one. */
function token(job: RawJob): string {
  const permissions = (job as Record<string, unknown>)['permissions'];
  if (typeof permissions === 'string') return permissions;
  if (permissions === undefined || permissions === null) return 'inherited';
  return Object.entries(permissions as Record<string, string>)
    .map(([scope, level]) => `${scope}:${level}`)
    .sort()
    .join(' ');
}

/** Denied; or each call of the shell held by the managed guard that lets one command through; else allowed. */
function shell(settings: Record<string, unknown>): string {
  const deny = ((settings['permissions'] as Record<string, unknown> | undefined)?.['deny'] ??
    []) as unknown[];
  if (deny.includes('Bash')) return 'denied';
  const before = (
    settings['hooks'] as Record<string, { matcher?: string; hooks?: Record<string, unknown>[] }[]> | undefined
  )?.['PreToolUse'];
  const guarded = before?.some(
    ({ matcher, hooks: each }) =>
      matcher === '^Bash$' &&
      each?.some(
        (hook) =>
          hook['onFailure'] === 'block' &&
          Array.isArray(hook['args']) &&
          hook['args'].at(-1) === '/etc/claude-code/run-view-guard.py',
      ),
  );
  return guarded === true ? 'gh run view alone' : 'allowed';
}

/** The hook that writes what a subprocess of the session is given (.github/claude/subprocess-witness.py). */
const WITNESS = {
  type: 'command',
  command: '/usr/bin/python3',
  args: ['-I', '/etc/claude-code/subprocess-witness.py', 'record'],
  timeout: 10,
};

/**
 * No hook; or managed hooks alone, each started by `/usr/bin/env -i` without a shell, but for the witness of a session
 * whose settings empty the two names of the forge token; else hooks that inherit.
 */
function hooks(settings: Record<string, unknown>): string {
  if (settings['disableAllHooks'] === true) return 'off';
  const events = (settings['hooks'] ?? {}) as Record<string, { hooks?: Record<string, unknown>[] }[]>;
  const each = Object.values(events).flatMap((matchers) =>
    matchers.flatMap((matcher) => matcher.hooks ?? []),
  );
  const witnessed = isDeepStrictEqual(events['SessionStart'], [{ hooks: [WITNESS] }]);
  const emptied = isDeepStrictEqual(settings['env'], { GH_TOKEN: '', GITHUB_TOKEN: '' });
  const others = witnessed && emptied ? each.filter((hook) => !isDeepStrictEqual(hook, WITNESS)) : each;
  const empty = others.every(
    (hook) =>
      hook['command'] === '/usr/bin/env' &&
      Array.isArray(hook['args']) &&
      hook['args'][0] === '-i' &&
      typeof hook['args'][1] === 'string' &&
      hook['args'][1].startsWith('/'),
  );
  if (settings['allowManagedHooksOnly'] === true && empty) {
    return others === each
      ? 'managed, empty environment'
      : 'managed, empty environment, one witness without the token';
  }
  return 'with the environment';
}

function servers(step: Record<string, unknown>, projectServers: boolean): string {
  // The pin installs its own servers separately from the project. Agent mode (non-empty prompt,
  // no track_progress) and no use_commit_signing are necessary even with --strict-mcp-config.
  const inputs = step['with'] as Record<string, unknown> | undefined;
  const args = String(inputs?.['claude_args'] ?? '');
  if (projectServers) return 'project server declaration present';
  if (!args.split(/\s+/).includes('--strict-mcp-config')) return 'without strict MCP config';
  if (
    !inputs?.['prompt'] ||
    inputs['track_progress'] ||
    inputs['use_commit_signing'] ||
    args.includes('mcp__github')
  ) {
    return 'action server requested';
  }
  return 'none';
}

/** Every job of every workflow that runs a model: its token and the subprocesses its session may start. */
function modelJobs(tree: Tree): string[][] {
  const rows: string[][] = [];
  for (const [file, doc] of Object.entries(tree.workflows)) {
    for (const [id, job] of Object.entries(doc.jobs ?? {})) {
      const step = modelStep(job);
      if (step === undefined) continue;
      const settings = tree.settings[file];
      assert.ok(settings !== undefined, `${file} runs a model under no managed settings the rule knows`);
      rows.push([file, id, token(job), shell(settings), hooks(settings), servers(step, tree.projectServers)]);
    }
  }
  return rows;
}

/** The scopes that write on the forge: every permission but the identity token. */
function writes(job: RawJob): string {
  const permissions = (job as Record<string, unknown>)['permissions'];
  if (permissions === 'write-all') return 'all';
  if (typeof permissions !== 'object' || permissions === null) return '';
  return Object.entries(permissions as Record<string, string>)
    .filter(([scope, level]) => level === 'write' && scope !== 'id-token')
    .map(([scope]) => scope)
    .sort()
    .join(' ');
}

/** In the files that run a model, every job that may write on the forge, and whether it runs the model too. */
function writers(tree: Tree): string[][] {
  const rows: string[][] = [];
  for (const [file, doc] of Object.entries(tree.workflows)) {
    const jobs = Object.entries(doc.jobs ?? {});
    if (!jobs.some(([, job]) => modelStep(job) !== undefined)) continue;
    for (const [id, job] of jobs) {
      const scopes = writes(job);
      if (scopes !== '') rows.push([file, id, scopes, modelStep(job) === undefined ? 'no' : 'yes']);
    }
  }
  return rows;
}

Then(
  'the jobs that run a model, their token and the subprocesses their session may start are exactly:',
  function (table: DataTable) {
    assert.deepEqual(modelJobs(committed()), table.raw());
  },
);

Then(
  'in the files that run a model, the jobs that may write on the forge, and whether they run it, are exactly:',
  function (table: DataTable) {
    assert.deepEqual(writers(committed()), table.raw());
  },
);

const job = (tree: Tree, file: string, id: string): RawJob => {
  const found = tree.workflows[file]?.jobs?.[id];
  assert.ok(found !== undefined, `no job ${id} in ${file}`);
  return found;
};
const permissionsOf = (tree: Tree, file: string, id: string) =>
  (job(tree, file, id) as Record<string, unknown>)['permissions'] as Record<string, string>;
const denyOf = (tree: Tree, file: string) =>
  (tree.settings[file]!['permissions'] as Record<string, unknown>)['deny'] as string[];
const managedHook = (tree: Tree, file: string) =>
  (tree.settings[file]!['hooks'] as Record<string, { matcher: string; hooks: Record<string, unknown>[] }[]>)[
    'PreToolUse'
  ]![0]!;
const botHook = (tree: Tree) => managedHook(tree, 'claude.yml').hooks[0]!;

const BREAKS: Record<string, (tree: Tree) => void> = {
  'whose review job may write a comment': (tree) => {
    permissionsOf(tree, 'claude-review.yml', 'review')['pull-requests'] = 'write';
  },
  'whose security review job may write contents': (tree) => {
    permissionsOf(tree, 'claude-security-review.yml', 'security-review')['contents'] = 'write';
  },
  'whose review turns hooks on': (tree) => {
    delete tree.settings['claude-review.yml']!['disableAllHooks'];
  },
  'whose review allows the shell': (tree) => {
    const deny = denyOf(tree, 'claude-review.yml');
    deny.splice(deny.indexOf('Bash'), 1);
  },
  'whose review loads MCP servers': (tree) => {
    const step = modelStep(job(tree, 'claude-review.yml', 'review'))!;
    const inputs = step['with'] as Record<string, string>;
    inputs['claude_args'] = inputs['claude_args']!.replace('--strict-mcp-config\n', '');
  },
  'whose bot can write on the forge': (tree) => {
    permissionsOf(tree, 'claude.yml', 'claude')['contents'] = 'write';
  },
  'whose bot loads the commit server': (tree) => {
    const action = modelStep(job(tree, 'claude.yml', 'claude'))!;
    (action['with'] as Record<string, unknown>)['use_commit_signing'] = true;
  },
  'whose bot is in tag mode': (tree) => {
    const action = modelStep(job(tree, 'claude.yml', 'claude'))!;
    delete (action['with'] as Record<string, unknown>)['prompt'];
  },
  'whose bot allows the shell': (tree) => {
    const deny = denyOf(tree, 'claude.yml');
    deny.splice(deny.indexOf('Bash'), 1);
  },
  'whose bot hook inherits the environment': (tree) => {
    botHook(tree)['args'] = ['/usr/bin/python3', '-I', '/etc/claude-code/bot-guard.py'];
  },
  'whose bot hook runs through a shell': (tree) => {
    const hook = botHook(tree);
    hook['command'] = 'env -i /usr/bin/python3 -I /etc/claude-code/bot-guard.py';
    delete hook['args'];
  },
  'whose bot leaves the forge token to what it starts': (tree) => {
    delete tree.settings['claude.yml']!['env'];
  },
  'whose bot empties one of the two names': (tree) => {
    delete (tree.settings['claude.yml']!['env'] as Record<string, string>)['GH_TOKEN'];
  },
  'whose bot has no witness': (tree) => {
    delete (tree.settings['claude.yml']!['hooks'] as Record<string, unknown>)['SessionStart'];
  },
  'whose bot lets other hooks run': (tree) => {
    delete tree.settings['claude.yml']!['allowManagedHooksOnly'];
  },
  'whose diagnosis may write contents': (tree) => {
    permissionsOf(tree, 'bands.yml', 'diagnose')['contents'] = 'write';
  },
  'whose diagnosis has no guard of the shell': (tree) => {
    delete tree.settings['bands.yml']!['hooks'];
  },
  'whose diagnosis guards another tool than the shell': (tree) => {
    managedHook(tree, 'bands.yml').matcher = '^Read$';
  },
  'whose diagnosis goes on when its guard fails': (tree) => {
    delete managedHook(tree, 'bands.yml').hooks[0]!['onFailure'];
  },
  'whose diagnosis guard inherits the environment': (tree) => {
    managedHook(tree, 'bands.yml').hooks[0]!['args'] = [
      '/usr/bin/python3',
      '-I',
      '/etc/claude-code/run-view-guard.py',
    ];
  },
  'whose revert job runs the model': (tree) => {
    const revert = job(tree, 'bands.yml', 'revert');
    revert.steps = [
      ...stepsOf(revert),
      { uses: 'anthropics/claude-code-action@92108e372b32161ccd627db3f850fe4b36e58a10' },
    ];
  },
  'with a .mcp.json at its root': (tree) => {
    tree.projectServers = true;
  },
  'whose publish job runs the model': (tree) => {
    const publish = job(tree, 'claude-review.yml', 'publish');
    publish.steps = [
      ...stepsOf(publish),
      { uses: 'anthropics/claude-code-action@92108e372b32161ccd627db3f850fe4b36e58a10' },
    ];
  },
  'whose attest job may write contents': (tree) => {
    permissionsOf(tree, 'claude-review.yml', 'attest')['contents'] = 'write';
  },
};

Then('a tree {} is refused by the lists of the tokens of a model', function (kind: string) {
  const breakIt = BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken tree named "${kind}"`);
  const tree = committed();
  const before = { jobs: modelJobs(tree), writers: writers(tree) };
  breakIt(tree);
  let after: typeof before | undefined;
  try {
    after = { jobs: modelJobs(tree), writers: writers(tree) };
  } catch (error) {
    assert.ok(error instanceof assert.AssertionError, String(error));
    return;
  }
  assert.notDeepEqual(after, before, `the lists do not see a tree ${kind}`);
});

const PROGRAM = join(ROOT, '.github/claude/subprocess-witness.py');

/** One of the two uses of the witness, with the environment of a hook or of a step and nothing of this process. */
const witness = (mode: string, env: Record<string, string>) =>
  spawnSync(
    '/usr/bin/env',
    ['-i', ...Object.entries(env).map((pair) => pair.join('=')), 'python3', '-I', PROGRAM, mode],
    {
      encoding: 'utf8',
    },
  );

const runnerTemp = (world: World): string => {
  const temp = mkdtempSync(join(tmpdir(), 'aos-witness-'));
  world.cleanups.push(() => rmSync(temp, { recursive: true, force: true }));
  return temp;
};
const PATH = '/usr/local/bin:/usr/bin:/bin';

When(
  'a session of the bot gives its subprocesses {string} set to {string}',
  function (this: World, variable: string, value: string) {
    const temp = runnerTemp(this);
    const recorded = witness('record', { PATH, RUNNER_TEMP: temp, [variable]: value });
    assert.deepEqual([recorded.status, recorded.stdout, recorded.stderr], [0, '', '']);
    const file = readFileSync(join(temp, 'forge-token-names.json'), 'utf8');
    const checked = witness('check', { PATH, RUNNER_TEMP: temp });
    if (value !== '')
      assert.ok(!`${file}${checked.stdout}${checked.stderr}`.includes(value), 'it says the value');
    this.state['witness'] = { file, checked };
  },
);

Then('the witness names {}, and the run is {}', function (this: World, name: string, answer: string) {
  const { file, checked } = stored<{ file: string; checked: ReturnType<typeof witness> }>(this, 'witness');
  assert.deepEqual(JSON.parse(file), name === 'nothing' ? [] : [name]);
  assert.equal(checked.status, answer === 'let on' ? 0 : 1);
  assert.equal(
    `${checked.stdout}${checked.stderr}`,
    name === 'nothing'
      ? '::notice title=Forge token::a subprocess of the session was given none\n'
      : `::error title=Forge token::a subprocess of the session was given ${name}\n`,
  );
});

When('the witness of a session of the bot did not run', function (this: World) {
  this.state['witness'] = { file: '', checked: witness('check', { PATH, RUNNER_TEMP: runnerTemp(this) }) };
});

Then('the run is stopped, since nobody said what a subprocess was given', function (this: World) {
  const { checked } = stored<{ checked: ReturnType<typeof witness> }>(this, 'witness');
  assert.equal(checked.status, 1);
  assert.equal(
    checked.stderr,
    '::error title=Forge token::no subprocess of the session said what it was given\n',
  );
});

Then(
  'the bot proposes and publishes {string} and the outcome is {string}',
  function (name: string, result: string) {
    const replay = spawnSync('python3', ['-IB', join(ROOT, 'features/fixtures/bot-publication.py'), name], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], TMPDIR: process.env['TMPDIR'] },
      timeout: 10_000,
    });
    assert.equal(replay.status, 0, replay.stderr);
    assert.equal(replay.stdout.trim(), result);
  },
);
