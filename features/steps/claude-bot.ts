import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { startFakeModel } from '../support/fake-model.js';
import { PROOF, SENSITIVE } from './claude-review-workflow.js';
import { binary, run } from './review-restriction.js';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * The @claude bot (.github/workflows/claude.yml, journal §192): started only by events GitHub serves from the default
 * branch; a model job that reads and cannot write, whose session gets an environment written whole by
 * .github/claude/prepare.py; a publication job that runs no model, asks the guard of the comments of claude[bot]
 * before any token of the app exists, and writes with that token alone.
 */
const FILE = '.github/workflows/claude.yml';
const PREPARE = '.github/claude/prepare.py';
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const DOWNLOAD = 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333';
const UPLOAD = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9';
const SECRET = '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}';
const CONTROL = {
  ref: '${{ github.sha }}',
  path: 'control',
  'fetch-depth': 1,
  'persist-credentials': false,
  'sparse-checkout': '.github/claude\n.github/claude-review\n',
  'sparse-checkout-cone-mode': false,
};

interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
  [key: string]: unknown;
}
interface Job {
  permissions?: unknown;
  needs?: unknown;
  steps?: Step[];
  [key: string]: unknown;
}
interface Doc {
  on?: unknown;
  permissions?: unknown;
  jobs: Record<string, Job>;
  [key: string]: unknown;
}

const runs = (step: Step, script: string): boolean => (step.run ?? '').includes(script);

/** Refuses a claude.yml that does not hold the rules of the bot; each assertion names the rule it holds. */
export function assertBot(text: string): void {
  const doc = parse(text) as Doc;
  assert.deepEqual(
    doc.on,
    { issue_comment: { types: ['created'] }, issues: { types: ['opened', 'assigned'] } },
    'the bot is started by an event GitHub may serve from a pull request',
  );
  assert.deepEqual(doc.permissions, {}, 'the workflow grants a permission outside its jobs');
  // Closed keys: no environment, default, container or service at the workflow or a job, where a variable would reach
  // every step of the model job without being one of its steps.
  assert.deepEqual(
    Object.keys(doc).sort(),
    ['jobs', 'name', 'on', 'permissions'],
    'the workflow holds another key',
  );
  const JOB = ['if', 'needs', 'outputs', 'permissions', 'runs-on', 'steps'];
  for (const [name, job] of Object.entries(doc.jobs)) {
    for (const key of Object.keys(job)) assert.ok(JOB.includes(key), `job ${name} holds the key ${key}`);
  }
  // In the whole document, not its steps alone: one secret, one job token, each in its one step (below).
  const whole = JSON.stringify(doc);
  assert.equal(whole.split('secrets.').length - 1, 1, 'a secret is named outside the model step');
  assert.equal(
    whole.split('github.token').length - 1,
    1,
    'the token of the job is named outside the resolver',
  );
  assert.deepEqual(
    Object.keys(doc.jobs),
    ['prepare', 'publish'],
    'the jobs are not the model and the publisher',
  );
  const { prepare, publish } = doc.jobs as { prepare: Job; publish: Job };
  assert.deepEqual(
    prepare.permissions,
    { contents: 'read', issues: 'read', 'pull-requests': 'read' },
    'the model job may write or obtain an identity token',
  );
  assert.deepEqual(
    publish.permissions,
    { contents: 'read', 'id-token': 'write' },
    'the publisher has other rights',
  );
  assert.equal(publish.needs, 'prepare', 'the publisher does not wait for the model');
  assert.equal(publish['if'], undefined, 'the publisher runs on a condition of its own');

  const prepareSteps = prepare.steps ?? [];
  const publishSteps = publish.steps ?? [];
  // The secret of the model: in the one step that runs prepare.py, and nowhere else.
  const secretSteps = [...prepareSteps, ...publishSteps].filter((step) =>
    JSON.stringify(step).includes('secrets.'),
  );
  assert.equal(secretSteps.length, 1, 'a secret is given to more than one step');
  assert.deepEqual(
    secretSteps[0]?.env,
    { CLAUDE_CODE_OAUTH_TOKEN: SECRET },
    'the model step has another environment',
  );
  assert.ok(
    runs(secretSteps[0] as Step, PREPARE),
    'the secret is given to a step that does not run the model',
  );
  assert.equal(
    secretSteps[0],
    prepareSteps.find((step) => runs(step, PREPARE)),
    'the model runs outside its step',
  );
  assert.ok(!publishSteps.some((step) => runs(step, PREPARE)), 'the publisher runs the model');
  // The job's token: to the resolver of the request alone, never to the model.
  const tokenSteps = prepareSteps.filter((step) => JSON.stringify(step).includes('github.token'));
  assert.deepEqual(
    tokenSteps.map((step) => [step.id, step.env, step.run]),
    [['target', { GH_TOKEN: '${{ github.token }}' }, 'python3 -I control/.github/claude/request.py resolve']],
    'the token of the job reaches a step other than the resolver',
  );
  assert.ok(!JSON.stringify(publish).includes('github.token'), 'the publisher holds the token of the job');

  // The files of the bot come from the commit of the run, which for these events is the default branch's.
  const controls = (steps: Step[]) => steps.filter((step) => step.with?.['path'] === 'control');
  for (const [name, steps] of [
    ['prepare', prepareSteps],
    ['publish', publishSteps],
  ] as const) {
    const found = controls(steps);
    assert.equal(found.length, 1, `job ${name} takes the files of the bot from no checkout, or from two`);
    assert.equal(
      steps.indexOf(found[0] as Step),
      0,
      `job ${name} runs something before it has the files of the bot`,
    );
    assert.equal(found[0]?.uses, CHECKOUT, `job ${name} checks out the files of the bot with another action`);
    assert.deepEqual(found[0]?.with, CONTROL, `job ${name} takes the files of the bot from another commit`);
  }
  // The publisher has the files of the bot and the proposal, nothing else: no code of the request runs there.
  assert.deepEqual(
    publishSteps.map((step) => step.uses ?? step.run),
    [CHECKOUT, DOWNLOAD, 'python3 -I control/.github/claude/request.py publish'],
    'the publisher runs another step',
  );
  assert.deepEqual(
    publishSteps[2]?.env,
    {
      EXPECTED_BRANCH: '${{ needs.prepare.outputs.branch }}',
      BASE_SHA: '${{ needs.prepare.outputs.revision }}',
    },
    'the publisher is given another environment',
  );
  // In the model job: the settings and the proof of bubblewrap before the model; the proposal kept after it.
  const at = (found: (step: Step) => boolean, what: string): number => {
    const index = prepareSteps.findIndex(found);
    assert.ok(index >= 0, `the model job has no ${what}`);
    return index;
  };
  const model = at((step) => runs(step, PREPARE), 'model step');
  const settings = at(
    (step) =>
      runs(
        step,
        'sudo install -D -m 0644 -o root -g root control/.github/claude/managed-settings.json /etc/claude-code/managed-settings.json',
      ),
    'installer of the managed settings',
  );
  const proof = at((step) => step.run === PROOF.run, 'proof of bubblewrap, to the letter of the reviews');
  const upload = at((step) => step.uses === UPLOAD, 'upload of the proposal');
  assert.ok(
    settings < model && proof < model && model < upload,
    'the model runs before its settings or its proof',
  );
  assert.ok(
    prepareSteps.every((step) => step['if'] === undefined && step['continue-on-error'] === undefined),
    'a step of the model job may be skipped or may fail',
  );
}

const read = (): string => readFileSync(join(ROOT, FILE), 'utf8');

Then('the workflow of the @claude bot holds its rules', function () {
  assertBot(read());
});

const swap = (text: string, from: string, to: string): string => {
  assert.ok(text.includes(from), `the workflow has no "${from}"`);
  return text.replace(from, to);
};

const BREAKS: Record<string, (text: string) => string> = {
  'started by a review': (text) =>
    swap(
      text,
      '  issues:\n    types: [opened, assigned]\n',
      '  issues:\n    types: [opened, assigned]\n  pull_request_review:\n    types: [submitted]\n',
    ),
  'started by a review comment': (text) =>
    swap(
      text,
      '  issues:\n    types: [opened, assigned]\n',
      '  issues:\n    types: [opened, assigned]\n  pull_request_review_comment:\n    types: [created]\n',
    ),
  'started by a pull request target': (text) =>
    swap(
      text,
      '  issues:\n    types: [opened, assigned]\n',
      '  issues:\n    types: [opened, assigned]\n  pull_request_target:\n',
    ),
  'with an identity token in the model job': (text) =>
    swap(text, '      pull-requests: read\n', '      pull-requests: read\n      id-token: write\n'),
  'with a model job that can write the contents': (text) =>
    swap(text, '      contents: read\n      issues: read\n', '      contents: write\n      issues: read\n'),
  'with the job token given to the model': (text) =>
    swap(
      text,
      '          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n',
      '          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n          GH_TOKEN: ${{ github.token }}\n',
    ),
  'with the secret given to the publisher': (text) =>
    swap(
      text,
      '          BASE_SHA: ${{ needs.prepare.outputs.revision }}\n        run: python3 -I control/.github/claude/request.py publish\n',
      '          BASE_SHA: ${{ needs.prepare.outputs.revision }}\n          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n        run: python3 -I control/.github/claude/request.py publish\n',
    ),
  'with the model run by the publisher': (text) =>
    swap(
      text,
      '        run: python3 -I control/.github/claude/request.py publish\n',
      '        run: python3 -I control/.github/claude/prepare.py && python3 -I control/.github/claude/request.py publish\n',
    ),
  'with the files of the bot taken from the request': (text) =>
    swap(
      text,
      '          ref: ${{ github.sha }}\n          path: control\n',
      '          ref: ${{ steps.target.outputs.revision }}\n          path: control\n',
    ),
  'with a publisher that checks out the request': (text) =>
    swap(
      text,
      '      - name: Take the proposal\n',
      `      - uses: ${CHECKOUT}\n        with:\n          ref: \${{ needs.prepare.outputs.revision }}\n          persist-credentials: false\n      - name: Take the proposal\n`,
    ),
  'without the managed settings before the model': (text) =>
    swap(
      text,
      '          sudo install -D -m 0644 -o root -g root control/.github/claude/managed-settings.json /etc/claude-code/managed-settings.json\n',
      '',
    ),
  'with a model step that may fail': (text) =>
    swap(
      text,
      '      - name: Prepare the reply and the proposed edits\n',
      '      - name: Prepare the reply and the proposed edits\n        continue-on-error: true\n',
    ),
  'with a publisher that runs whatever the model concluded': (text) =>
    swap(text, '    needs: prepare\n', '    needs: prepare\n    if: always()\n'),
  'with the job token given to the model job by its environment': (text) =>
    swap(
      text,
      '    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      issues: read\n',
      '    runs-on: ubuntu-24.04\n    env:\n      GH_TOKEN: ${{ github.token }}\n    permissions:\n      contents: read\n      issues: read\n',
    ),
  'with the secret given to the model job by its environment': (text) =>
    swap(
      text,
      '    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      issues: read\n',
      '    runs-on: ubuntu-24.04\n    env:\n      ANTHROPIC_API_KEY: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n    permissions:\n      contents: read\n      issues: read\n',
    ),
  'with the job token given by the environment of the workflow': (text) =>
    swap(text, 'permissions: {}\n', 'permissions: {}\n\nenv:\n  GITHUB_TOKEN: ${{ github.token }}\n'),
  'with the secret given by the environment of the workflow': (text) =>
    swap(
      text,
      'permissions: {}\n',
      'permissions: {}\n\nenv:\n  CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n',
    ),
  'with an empty environment on the model job': (text) =>
    swap(
      text,
      '    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      issues: read\n',
      '    runs-on: ubuntu-24.04\n    env: {}\n    permissions:\n      contents: read\n      issues: read\n',
    ),
  'with a proof of bubblewrap that differs from the reviews': (text) =>
    swap(
      text,
      '          sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0\n',
      '          sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 || true\n',
    ),
};

/** The message each broken copy is refused with: a copy refused for another reason proves nothing of its rule. */
const BROKEN_BECAUSE: Record<string, RegExp> = {
  'with the job token given to the model job by its environment': /job prepare holds the key env/,
  'with the secret given to the model job by its environment': /job prepare holds the key env/,
  'with the job token given by the environment of the workflow': /the workflow holds another key/,
  'with the secret given by the environment of the workflow': /the workflow holds another key/,
  'with an empty environment on the model job': /job prepare holds the key env/,
  'with a proof of bubblewrap that differs from the reviews': /the model job has no proof of bubblewrap/,
};

Then('a workflow of the @claude bot {} is refused', function (kind: string) {
  const breakIt = BREAKS[kind];
  assert.ok(breakIt !== undefined, `no broken workflow named "${kind}"`);
  const broken = breakIt(read());
  assert.notEqual(broken, read());
  assert.throws(() => assertBot(broken), BROKEN_BECAUSE[kind] ?? assert.AssertionError);
});

/** What prepare.py gives the session, read from its own functions with the standard library alone. */
function prepared(source: Record<string, string>): {
  command: string[];
  environment: Record<string, string>;
} {
  const driver = [
    'import importlib.util, json, os, sys',
    'spec = importlib.util.spec_from_file_location("prepare", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'print(json.dumps({"command": module.command("claude", "/work/candidate"),',
    '  "environment": module.environment(dict(os.environ), "/home/session")}))',
  ].join('\n');
  const result = spawnSync('python3', ['-I', '-c', driver, join(ROOT, PREPARE)], {
    encoding: 'utf8',
    env: source,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as { command: string[]; environment: Record<string, string> };
}

// What a hosted runner, and the action of the former bot, put in an environment: the job's token, the token of the
// Claude app as the action passed it, the identity token's request, the runtime token.
const RUNNER = {
  GITHUB_TOKEN: 'job-token-of-the-trial',
  GH_TOKEN: 'job-token-of-the-trial',
  OVERRIDE_GITHUB_TOKEN: 'app-token-of-the-trial',
  DEFAULT_WORKFLOW_TOKEN: 'job-token-of-the-trial',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'identity-request-of-the-trial',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'http://127.0.0.1:9/identity',
  ACTIONS_RUNTIME_TOKEN: 'runtime-token-of-the-trial',
};

Then('the session of the @claude bot is given the file tools and an environment written whole', function () {
  const { command, environment } = prepared({
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    ...RUNNER,
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-the-trial',
  });
  const option = (name: string): string | undefined => command[command.indexOf(name) + 1];
  assert.equal(option('--tools'), 'Read,Glob,Grep,Edit,Write');
  assert.equal(option('--allowedTools'), 'Read,Glob,Grep,Edit,Write');
  assert.equal(option('--permission-mode'), 'acceptEdits');
  assert.equal(option('--setting-sources'), '');
  for (const flag of [
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--print',
  ]) {
    assert.ok(command.includes(flag), `no ${flag}`);
  }
  assert.ok(
    !command.includes('--mcp-config') && !command.includes('--add-dir'),
    'the session reaches further',
  );
  assert.deepEqual(environment, {
    HOME: '/home/session',
    PATH: '/usr/bin:/bin',
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-the-trial',
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
    ENABLE_TOOL_SEARCH: 'false',
  });
});

/** prepare.py's refusal of a step given no usable token: the exit and the message, run as the job runs it. */
function preparedWithout(token: string | undefined): { status: number | null; out: string } {
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    ...RUNNER,
    // Unreadable paths: a script that read them before refusing would fail differently.
    RUNNER_TEMP: '/nonexistent-runner-temp',
    GITHUB_WORKSPACE: '/nonexistent-workspace',
    GITHUB_EVENT_PATH: '/nonexistent-event.json',
  };
  if (token !== undefined) env['CLAUDE_CODE_OAUTH_TOKEN'] = token;
  const result = spawnSync('python3', ['-I', join(ROOT, PREPARE)], { encoding: 'utf8', env });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const TOKENS: Record<string, string | undefined> = {
  'no token': undefined,
  'an empty token': '',
  'a token padded with a newline': 'oauth-of-the-trial\n',
};

Then('the model step of the @claude bot given {} starts no session and says why', function (kind: string) {
  assert.ok(kind in TOKENS, `no token named "${kind}"`);
  const { status, out } = preparedWithout(TOKENS[kind]);
  assert.equal(status, 2, out);
  assert.match(
    out,
    /^::error title=Model step of the @claude bot refused::The step of the model was given no CLAUDE_CODE_OAUTH_TOKEN/m,
  );
  assert.ok(!out.includes('Traceback'), out);
  for (const value of Object.values(RUNNER)) assert.ok(!out.includes(value), `the refusal echoes ${value}`);
});

interface Probe {
  readonly seen: string;
  readonly offered: string[];
  readonly exit: number | null;
}

/**
 * A real Claude Code, the binary of the pinned Agent SDK, before a scripted model that asks a shell to write its
 * environment to a file: what a subprocess of the session sees. The fake model takes any key, given as
 * ANTHROPIC_API_KEY in place of the subscription's token.
 */
async function probe(
  world: Parameters<typeof stored>[0],
  environment: Record<string, string>,
  args: string[],
): Promise<Probe> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-bot-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const work = join(dir, 'candidate');
  mkdirSync(work);
  mkdirSync(join(dir, 'home'));
  const model = await startFakeModel([
    { tool: 'Bash', input: { command: 'env > seen.env' } },
    { text: 'done' },
  ]);
  world.cleanups.push(() => model.close());
  const { exit } = await run(
    binary(),
    args,
    {
      ...environment,
      HOME: join(dir, 'home'),
      CLAUDE_CONFIG_DIR: join(dir, 'home/.claude'),
      ANTHROPIC_BASE_URL: model.url,
      ANTHROPIC_API_KEY: 'api-key-of-the-trial',
    },
    work,
  );
  const seen = join(work, 'seen.env');
  return {
    seen: existsSync(seen) ? readFileSync(seen, 'utf8') : '',
    offered: (model.requests[0]?.body.tools ?? []).map((tool) => tool.name),
    exit,
  };
}

When(
  'a real Claude Code is started as prepare.py starts the session of the @claude bot, from a runner that holds every token',
  { timeout: 180_000 },
  async function () {
    const { command, environment } = prepared({
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      ...RUNNER,
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-the-trial',
    });
    // The model the trial runs before is the fake one: no token of the subscription leaves the host.
    const rest = Object.fromEntries(
      Object.entries(environment).filter(([name]) => name !== 'CLAUDE_CODE_OAUTH_TOKEN'),
    );
    const args = [...command.slice(1), 'Act on the request.'];
    const session = await probe(this, rest, args);
    // The probe: the same session given a shell, the one subprocess a model could ask for, to see what it inherits.
    const shell = [...args];
    const tools = shell.indexOf('--tools');
    shell[tools + 1] = 'Read,Glob,Grep,Edit,Write,Bash';
    shell[tools + 3] = 'Read,Glob,Grep,Edit,Write,Bash';
    this.state['bot'] = { session, shell: await probe(this, rest, shell) };
  },
);

Then(
  'the model was offered no shell, and the shell of the probe saw no token of the job, of the app or of the model',
  function () {
    const { session, shell } = stored<{ session: Probe; shell: Probe }>(this, 'bot');
    assert.equal(session.exit, 0);
    assert.ok(!session.offered.includes('Bash'), `offered: ${session.offered.join(',')}`);
    assert.equal(session.seen, '', 'a shell ran in the session of the bot');
    assert.equal(shell.exit, 0);
    assert.notEqual(shell.seen, '', 'the probe did not run its shell');
    for (const value of [...Object.values(RUNNER), 'oauth-of-the-trial', 'api-key-of-the-trial']) {
      assert.ok(!shell.seen.includes(value), `a subprocess of the session saw ${value}`);
    }
  },
);

When(
  'a real Claude Code under the scrub of subprocesses is given every token of the runner in its own environment',
  { timeout: 180_000 },
  async function () {
    this.state['scrub'] = await probe(
      this,
      { PATH: '/usr/bin:/bin', ...RUNNER, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' },
      [
        '-p',
        'x',
        '--tools',
        'Bash',
        '--allowedTools',
        'Bash',
        '--permission-mode',
        'acceptEdits',
        '--strict-mcp-config',
      ],
    );
  },
);

Then('a subprocess of the session sees none of these variables:', function (table: { raw(): string[][] }) {
  const probed = stored<Probe>(this, 'scrub');
  assert.equal(probed.exit, 0);
  assert.notEqual(probed.seen, '', 'the probe did not run its shell');
  const names = probed.seen.split('\n').map((line) => line.split('=')[0]);
  for (const [name] of table.raw()) assert.ok(!names.includes(String(name)), `the subprocess saw ${name}`);
  assert.ok(names.includes('PATH'), 'the probe saw no environment at all');
});

/** The managed settings of the bot, held positively: what the session may never do, whatever its arguments say. */
const BOT_SETTINGS = '.github/claude/managed-settings.json';
const BOT_DENIED = ['Bash', 'WebFetch', 'WebSearch', 'NotebookEdit', ...SENSITIVE];

export function assertBotSettings(text: string): void {
  const settings = JSON.parse(text) as Record<string, unknown> & { permissions?: Record<string, unknown> };
  assert.deepEqual(
    Object.keys(settings).sort(),
    ['$schema', 'allowManagedHooksOnly', 'permissions'],
    'the settings hold another key (a hook, an environment)',
  );
  assert.equal(settings['allowManagedHooksOnly'], true, 'a hook of the checkout could run');
  const permissions = settings.permissions ?? {};
  assert.deepEqual(
    Object.keys(permissions).sort(),
    ['blockReadsOutsideWorkingDirectories', 'deny', 'disableAutoMode', 'disableBypassPermissionsMode'],
    'the permissions hold another key (an allow, a default mode)',
  );
  assert.equal(permissions['disableAutoMode'], 'disable', 'auto mode is not forbidden');
  assert.equal(permissions['disableBypassPermissionsMode'], 'disable', 'bypass mode is not forbidden');
  assert.equal(
    permissions['blockReadsOutsideWorkingDirectories'],
    true,
    'reads outside the checkout are allowed',
  );
  const deny = Array.isArray(permissions['deny']) ? (permissions['deny'] as unknown[]) : [];
  for (const rule of BOT_DENIED) assert.ok(deny.includes(rule), `not denied: ${rule}`);
}

Then(
  'the committed managed settings of the @claude bot deny the shell, the web and what a credential sits behind',
  function () {
    assertBotSettings(readFileSync(join(ROOT, BOT_SETTINGS), 'utf8'));
  },
);

Then('managed settings of the @claude bot {} are refused', function (kind: string) {
  const settings = JSON.parse(readFileSync(join(ROOT, BOT_SETTINGS), 'utf8')) as {
    permissions: Record<string, unknown> & { deny: string[] };
  } & Record<string, unknown>;
  const without = (rule: string) => {
    assert.ok(settings.permissions.deny.includes(rule), `the committed settings do not deny ${rule}`);
    settings.permissions.deny = settings.permissions.deny.filter((entry) => entry !== rule);
  };
  const breaks: Record<string, () => void> = {
    'that allow a shell': () => without('Bash'),
    'that allow the web': () => without('WebFetch'),
    'that allow a search of the web': () => without('WebSearch'),
    'that allow a notebook edit': () => without('NotebookEdit'),
    'that let Claude read .git': () => without('Read(.git/**)'),
    'that let Claude read /proc': () => without('Read(//proc/**)'),
    'that let Claude read the temp of the runner': () => without('Read(//home/runner/work/_temp/**)'),
    'that allow auto mode': () => void delete settings.permissions['disableAutoMode'],
    'that allow bypass mode': () => void delete settings.permissions['disableBypassPermissionsMode'],
    'that allow reads outside the checkout': () =>
      void delete settings.permissions['blockReadsOutsideWorkingDirectories'],
    'that let the checkout add hooks': () => void delete settings['allowManagedHooksOnly'],
    'that set an environment': () =>
      void (settings['env'] = { ANTHROPIC_BASE_URL: 'https://example.invalid' }),
    'that allow a tool': () => void (settings.permissions['allow'] = ['Bash(*)']),
  };
  const breakIt = breaks[kind];
  assert.ok(breakIt !== undefined, `no broken settings named "${kind}"`);
  breakIt();
  assert.throws(() => assertBotSettings(JSON.stringify(settings)));
});

/** target() of request.py on an event, with a pull request answered from a table: the target, or the refusal. */
const OWNER_EVENT = {
  repository: { owner: { login: 'o' }, full_name: 'o/r', default_branch: 'main' },
  sender: { login: 'o' },
  issue: { user: { login: 'o' }, state: 'open', number: 3, title: 't' },
};
const PR = {
  state: 'open',
  head: { ref: 'feat/x', sha: 'b'.repeat(40), repo: { full_name: 'o/r' } },
  base: { repo: { full_name: 'o/r', default_branch: 'main' } },
};
const TARGETS: Record<string, { event: unknown; pr?: unknown }> = {
  'an issue of the owner': { event: OWNER_EVENT },
  'a pull request of the owner from a branch of the repository': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, pull_request: { url: 'pulls/3' } } },
    pr: PR,
  },
  'a request sent by another account': { event: { ...OWNER_EVENT, sender: { login: 'x' } } },
  'an issue opened by another account': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, user: { login: 'x' } } },
  },
  'a closed issue': { event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, state: 'closed' } } },
  'an event of another repository': {
    event: { ...OWNER_EVENT, repository: { ...OWNER_EVENT.repository, full_name: 'x/r' } },
  },
  'a pull request from a fork': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, pull_request: { url: 'pulls/3' } } },
    pr: { ...PR, head: { ...PR.head, repo: { full_name: 'x/r' } } },
  },
  'a pull request whose fork was deleted': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, pull_request: { url: 'pulls/3' } } },
    pr: { ...PR, head: { ...PR.head, repo: null } },
  },
  'a pull request whose head is the default branch': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, pull_request: { url: 'pulls/3' } } },
    pr: { ...PR, head: { ...PR.head, ref: 'main' } },
  },
  'a closed pull request': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, pull_request: { url: 'pulls/3' } } },
    pr: { ...PR, state: 'closed' },
  },
  'a pull request whose head is not a commit': {
    event: { ...OWNER_EVENT, issue: { ...OWNER_EVENT.issue, pull_request: { url: 'pulls/3' } } },
    pr: { ...PR, head: { ...PR.head, sha: 'main' } },
  },
};

function targetOf(name: string): string {
  const given = TARGETS[name];
  assert.ok(given !== undefined, `no request named "${name}"`);
  const driver = [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("request", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'sys.modules["request"] = module',
    'spec.loader.exec_module(module)',
    'pr = json.loads(sys.argv[3])',
    'try:',
    '    t = module.target(json.loads(sys.argv[2]), "o/r", "a" * 40, "9", lambda path: pr)',
    '    print(f"{t.branch} {t.revision[:1]} {t.pull_request}")',
    'except ValueError as error:',
    '    print(f"refused: {error}")',
  ].join('\n');
  const result = spawnSync(
    'python3',
    [
      '-I',
      '-c',
      driver,
      join(ROOT, '.github/claude/request.py'),
      JSON.stringify(given.event),
      JSON.stringify(given.pr ?? null),
    ],
    { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' } },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

Then('the publisher of the @claude bot targets {string} for {}', function (wanted: string, name: string) {
  assert.equal(targetOf(name), wanted);
});

Then('the publisher of the @claude bot refuses {}', function (name: string) {
  assert.match(targetOf(name), /^refused: /);
});

/**
 * request.py publish, as the job runs it, with a reply the guard refuses: the identity token's request points at a
 * local stand-in that counts what reaches it and answers 500, so no call can leave the host whatever the script does.
 */
async function publishRefused(
  world: Parameters<typeof stored>[0],
  script: string,
  reply: string,
): Promise<{
  status: number | null;
  out: string;
  hits: number;
}> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-pub-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const guardDir = join(dir, 'workspace/control/.github/claude-review');
  mkdirSync(guardDir, { recursive: true });
  for (const file of ['comment-guard.py', 'credential-shapes.json']) {
    writeFileSync(join(guardDir, file), readFileSync(join(ROOT, '.github/claude-review', file)));
  }
  mkdirSync(join(dir, 'temp/proposal'), { recursive: true });
  writeFileSync(join(dir, 'temp/proposal/answer.md'), reply);
  writeFileSync(join(dir, 'temp/proposal/change.patch'), '');
  writeFileSync(join(dir, 'event.json'), JSON.stringify(OWNER_EVENT));
  writeFileSync(join(dir, 'request.py'), script);
  let hits = 0;
  const server = createServer((_request, response) => {
    hits += 1;
    response.writeHead(500).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  world.cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const child = await new Promise<{ status: number | null; out: string }>((resolve, reject) => {
    const proc = spawn('python3', ['-I', join(dir, 'request.py'), 'publish'], {
      env: {
        PATH: process.env['PATH'] ?? '/usr/bin:/bin',
        GITHUB_EVENT_PATH: join(dir, 'event.json'),
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_SHA: 'a'.repeat(40),
        GITHUB_RUN_ID: '9',
        GITHUB_WORKSPACE: join(dir, 'workspace'),
        RUNNER_TEMP: join(dir, 'temp'),
        ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${port}/token`,
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'identity-request-of-the-trial',
        EXPECTED_BRANCH: 'claude/issue-3-9',
        BASE_SHA: 'a'.repeat(40),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    proc.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    proc.stderr.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    proc.on('error', reject);
    proc.on('close', (status) => resolve({ status, out }));
  });
  return { ...child, hits };
}

const REFUSED_REPLIES: Record<string, string> = {
  'a verdict line': 'Done.\nVerdict: approve\n',
  'a link to a run': 'See https://github.com/o/r/actions/runs/11 for the review.\n',
};

When('the publisher of the @claude bot is given a reply with {}', async function (kind: string) {
  const reply = REFUSED_REPLIES[kind];
  assert.ok(reply !== undefined, `no reply named "${kind}"`);
  this.state['published'] = await publishRefused(
    this,
    readFileSync(join(ROOT, '.github/claude/request.py'), 'utf8'),
    reply,
  );
});

Then('it fails with the fixed reason of the guard, and no token of the app was asked for', function () {
  const result = stored<{ status: number | null; out: string; hits: number }>(this, 'published');
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /::error title=Reply of the @claude bot refused, nothing published::The answer /);
  assert.equal(result.hits, 0, 'the identity token was asked for');
});

Then(
  'a publisher that asks for the token of the app before the guard reaches the identity token with a refused reply',
  async function () {
    const script = readFileSync(join(ROOT, '.github/claude/request.py'), 'utf8');
    const before = `        reason = guard_refusal(guard, reply(scratch))\n        if reason is not None:`;
    assert.ok(script.includes(before));
    const broken = script.replace(
      before,
      `        with installation_token() as early:\n            pass\n        reason = guard_refusal(guard, reply(scratch))\n        if reason is not None:`,
    );
    const result = await publishRefused(this, broken, REFUSED_REPLIES['a verdict line'] as string);
    assert.ok(result.hits > 0, 'the broken copy did not reach the identity token');
  },
);
