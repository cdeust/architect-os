import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { ACTIONS, runsTheAction, type RawJob, type RawWorkflow } from './claude-review-workflow.js';
import { ROOT, Then } from './helpers.js';

/**
 * Which forge token a subprocess of a Claude session in CI can see (docs/design/journal/220.md, § 5; the brick
 * `subprocess-token`, gap C-6). The action puts the token it is given in GITHUB_TOKEN and GH_TOKEN of Claude Code
 * (src/entrypoints/run.ts l. 280-281 at 4411a9e9) and gives it by name to its own MCP servers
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

/** No hook; or managed hooks alone, each started by `/usr/bin/env -i` without a shell; else hooks that inherit. */
function hooks(settings: Record<string, unknown>): string {
  if (settings['disableAllHooks'] === true) return 'off';
  const events = (settings['hooks'] ?? {}) as Record<string, { hooks?: Record<string, unknown>[] }[]>;
  const each = Object.values(events).flatMap((matchers) =>
    matchers.flatMap((matcher) => matcher.hooks ?? []),
  );
  const empty = each.every(
    (hook) =>
      hook['command'] === '/usr/bin/env' &&
      Array.isArray(hook['args']) &&
      hook['args'][0] === '-i' &&
      typeof hook['args'][1] === 'string' &&
      hook['args'][1].startsWith('/'),
  );
  if (settings['allowManagedHooksOnly'] === true && empty) return 'managed, empty environment';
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
      { uses: 'anthropics/claude-code-action@4411a9e9b0283becf4b924f7bce360fd7756c78c' },
    ];
  },
  'with a .mcp.json at its root': (tree) => {
    tree.projectServers = true;
  },
  'whose publish job runs the model': (tree) => {
    const publish = job(tree, 'claude-review.yml', 'publish');
    publish.steps = [
      ...stepsOf(publish),
      { uses: 'anthropics/claude-code-action@4411a9e9b0283becf4b924f7bce360fd7756c78c' },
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
