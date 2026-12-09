import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { startFakeModel } from '../support/fake-model.js';
import { PROOF, SENSITIVE } from './claude-review-workflow.js';
import type { ModelTurn } from '../support/fake-model.js';
import { binary, resultOf, run } from './review-restriction.js';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * The @claude bot (.github/workflows/claude.yml, journal §192): started only by events GitHub serves from the default
 * branch; a model job that reads and cannot write, whose session gets an environment written whole by
 * .github/claude/prepare.py; a publication job that runs no model, asks the guard of the comments of claude[bot]
 * before any token of the app exists, and writes with that token alone.
 */
const FILE = '.github/workflows/claude.yml';
export const PREPARE = '.github/claude/prepare.py';
const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const DOWNLOAD = 'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333';
const UPLOAD = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9';
const script = (...lines: string[]): string => ['set -euo pipefail', ...lines, ''].join('\n');

interface Step {
  [key: string]: unknown;
}
interface Job {
  steps?: Step[];
  [key: string]: unknown;
}
interface Doc {
  jobs: Record<string, Job>;
  [key: string]: unknown;
}
/** One step of a job, whole: every key GitHub reads of it, and what the step is there for. */
interface Listed {
  readonly what: string;
  readonly step: Step;
}

// The files of the bot, from the commit of the run, which for the two events of the bot is the default branch's.
const CONTROL: Listed = {
  what: 'take the files of the bot from the commit of the run, before anything else',
  step: {
    name: 'Checkout the files of the bot',
    uses: CHECKOUT,
    with: {
      ref: '${{ github.sha }}',
      path: 'control',
      'fetch-depth': 1,
      'persist-credentials': false,
      'sparse-checkout':
        '.github/claude\n.github/claude-review\npackages/sandbox/git-closed.json\ntools/test-gate/with-tree-lock.py\n',
      'sparse-checkout-cone-mode': false,
    },
  },
};
/**
 * The three jobs, written whole: every value GitHub reads of the workflow is compared with one written here, so a
 * secret or a token has no place to be named that an assertion does not read, whatever the form of the expression
 * (`secrets.X`, `secrets['X']`, `toJSON(secrets)`, `github['token']`). Nothing is counted nor searched for.
 */
const CONDITION = [
  "github.event.sender.login == github.repository_owner && ((github.event_name == 'issue_comment'",
  " && contains(github.event.comment.body, '@claude')",
  ' && github.event.issue.user.login == github.repository_owner',
  " && github.event.comment.user.login != 'claude[bot]'",
  " && github.event.comment.user.type != 'Bot')",
  "|| (github.event_name == 'issues'",
  ' && github.event.issue.user.login == github.repository_owner',
  " && (contains(github.event.issue.body, '@claude') || contains(github.event.issue.title, '@claude'))))",
].join('\n');
/** The environment the owner keeps the subscription token in, limited to the default branch (journal §192). */
export const BOT_ENVIRONMENT = 'claude-bot';
// The job of the request reaches for the commit a pull request wrote, and holds no credential of the model: it
// resolves the request and fetches its target as data, both with the token of the job, by request.py.
const REQUEST_STEPS: Listed[] = [
  CONTROL,
  {
    what: 'resolve the request with the token of the job',
    step: {
      name: 'Resolve the request',
      id: 'target',
      env: { GH_TOKEN: '${{ github.token }}' },
      run: 'python3 -I control/.github/claude/request.py resolve',
    },
  },
  {
    what: 'fetch the target of the request as data, with the token of the job and no other credential, by the closed git of request.py',
    step: {
      name: 'Fetch the target of the request as data',
      env: { GH_TOKEN: '${{ github.token }}', REVISION: '${{ steps.target.outputs.revision }}' },
      run: 'python3 -I control/.github/claude/request.py fetch',
    },
  },
  {
    what: 'keep the request for the model as the one archive request.py made',
    step: {
      name: 'Keep the request for the model',
      id: 'upload',
      uses: UPLOAD,
      with: {
        name: 'claude-request-${{ github.run_attempt }}',
        path: '${{ runner.temp }}/request/request.tar',
        'if-no-files-found': 'error',
        'retention-days': 1,
      },
    },
  },
];
// The model job has the files of the bot and the archive of the request, which request.py unpacks: it checks out
// nothing of the request, fetches nothing, and names the token of the job in no step.
const MODEL_STEPS: Listed[] = [
  CONTROL,
  {
    what: 'take the request as the archive of the job that fetched it',
    step: {
      name: 'Take the request',
      uses: DOWNLOAD,
      with: {
        'artifact-ids': '${{ needs.request.outputs.artifact }}',
        'merge-multiple': true,
        path: '${{ runner.temp }}/request',
      },
    },
  },
  {
    what: 'install the managed settings and the pinned Claude Code, then unpack the request, before the model',
    step: {
      name: 'Install the managed settings and the Claude Code of the bot',
      run: script(
        'sudo install -D -m 0644 -o root -g root control/.github/claude/managed-settings.json /etc/claude-code/managed-settings.json',
        'npm ci --prefix control/.github/claude --ignore-scripts --omit=peer --no-fund --no-audit',
        'python3 -I control/.github/claude/request.py unpack',
        'mkdir "$RUNNER_TEMP/proposal"',
      ),
    },
  },
  {
    what: 'prove bubblewrap before the model, to the letter of the reviews',
    step: { name: PROOF.name, run: PROOF.run },
  },
  {
    what: 'run the model with the secret of the subscription and nothing else',
    step: {
      name: 'Prepare the reply and the proposed edits',
      env: { CLAUDE_CODE_OAUTH_TOKEN: '${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}' },
      run: `python3 -I control/${PREPARE}`,
    },
  },
  {
    what: 'record the proposed edits with no secret, by the closed git of request.py and no git of its own',
    step: {
      name: 'Record the proposed edits',
      env: { BASE_SHA: '${{ needs.request.outputs.revision }}' },
      run: 'python3 -I control/.github/claude/request.py record',
    },
  },
  {
    what: 'keep the proposal for the publisher',
    step: {
      name: 'Keep the proposal for the publisher',
      id: 'upload',
      uses: UPLOAD,
      with: {
        name: 'claude-mention-${{ github.run_attempt }}',
        path: '${{ runner.temp }}/proposal',
        'if-no-files-found': 'error',
        'retention-days': 1,
      },
    },
  },
];
// The publisher has the files of the bot and the proposal, nothing else: no model and no code of the request.
const PUBLISHER_STEPS: Listed[] = [
  CONTROL,
  {
    what: 'take the proposal of the model job, and nothing of the request',
    step: {
      name: 'Take the proposal',
      uses: DOWNLOAD,
      with: {
        'artifact-ids': '${{ needs.prepare.outputs.artifact }}',
        'merge-multiple': true,
        path: '${{ runner.temp }}/proposal',
      },
    },
  },
  {
    what: 'publish with the branch and the revision the job of the request resolved, no model and no secret',
    step: {
      name: 'Publish to the branch of the request',
      env: {
        EXPECTED_BRANCH: '${{ needs.request.outputs.branch }}',
        BASE_SHA: '${{ needs.request.outputs.revision }}',
      },
      run: 'python3 -I control/.github/claude/request.py publish',
    },
  },
];
const JOB_KEYS: Record<string, string[]> = {
  request: ['if', 'outputs', 'permissions', 'runs-on', 'steps'],
  prepare: ['environment', 'needs', 'outputs', 'permissions', 'runs-on', 'steps'],
  publish: ['needs', 'permissions', 'runs-on', 'steps'],
};

/** Refuses a claude.yml that does not hold the rules of the bot; each assertion names the rule it holds. */
export function assertBot(text: string): void {
  const doc = parse(text) as Doc;
  assert.deepEqual(
    doc['on'],
    { issue_comment: { types: ['created'] }, issues: { types: ['opened', 'assigned'] } },
    'the bot is started by an event GitHub may serve from a pull request',
  );
  assert.deepEqual(doc['permissions'], {}, 'the workflow grants a permission outside its jobs');
  // Closed keys: no `env`, default, container or service at the workflow or a job, where a variable would reach every
  // step of the model job without being one of its steps. One job names a deployment environment (`environment`),
  // the model's, where the owner keeps the subscription token: a place for a secret, not a variable of the steps.
  assert.deepEqual(
    Object.keys(doc).sort(),
    ['jobs', 'name', 'on', 'permissions'],
    'the workflow holds another key',
  );
  assert.equal(doc['name'], 'Claude Code', 'the workflow has another name');
  assert.deepEqual(
    Object.keys(doc.jobs),
    ['request', 'prepare', 'publish'],
    'the jobs are not the request, the model and the publisher',
  );
  for (const [name, job] of Object.entries(doc.jobs)) {
    for (const key of Object.keys(job)) {
      assert.ok(JOB_KEYS[name]?.includes(key), `job ${name} holds the key ${key}`);
    }
    assert.equal(job['runs-on'], 'ubuntu-24.04', `job ${name} runs on another machine`);
    // One checkout in the whole file, the files of the bot at the commit of the run: the target of a request is never
    // checked out, by any job (journal §201, § 6).
    for (const step of job.steps ?? []) {
      if (typeof step['uses'] !== 'string' || !step['uses'].startsWith('actions/checkout@')) continue;
      assert.deepEqual(
        step,
        CONTROL.step,
        `job ${name} checks out something else than the files of the bot at the commit of the run`,
      );
    }
  }
  const { request, prepare, publish } = doc.jobs as { request: Job; prepare: Job; publish: Job };
  assert.equal(request['if'], CONDITION, 'the job of the request runs on another condition');
  assert.deepEqual(
    request['permissions'],
    { contents: 'read', issues: 'read', 'pull-requests': 'read' },
    'the job of the request may write or obtain an identity token',
  );
  assert.deepEqual(
    request['outputs'],
    {
      revision: '${{ steps.target.outputs.revision }}',
      branch: '${{ steps.target.outputs.branch }}',
      artifact: '${{ steps.upload.outputs.artifact-id }}',
    },
    'the job of the request hands on something else',
  );
  assert.equal(prepare['needs'], 'request', 'the model job does not wait for the request');
  assert.equal(
    prepare['environment'],
    BOT_ENVIRONMENT,
    'the model job is outside the environment of the subscription token',
  );
  assert.deepEqual(
    prepare['permissions'],
    { contents: 'read' },
    'the model job may write, read more than the files of the bot or obtain an identity token',
  );
  assert.deepEqual(
    prepare['outputs'],
    { artifact: '${{ steps.upload.outputs.artifact-id }}' },
    'the model job hands the publisher something else',
  );
  assert.deepEqual(
    publish['permissions'],
    { contents: 'read', 'id-token': 'write' },
    'the publisher has other rights',
  );
  assert.deepEqual(
    publish['needs'],
    ['request', 'prepare'],
    'the publisher does not wait for the request and the model',
  );
  // Each step whole, in its place: its name, its action or its command to the letter, its inputs, its environment and
  // any other key (an `if`, a `continue-on-error`, a shell).
  for (const [name, listed, steps] of [
    ['request', REQUEST_STEPS, request.steps ?? []],
    ['prepare', MODEL_STEPS, prepare.steps ?? []],
    ['publish', PUBLISHER_STEPS, publish.steps ?? []],
  ] as const) {
    listed.forEach(({ what, step }, index) => {
      assert.deepEqual(steps[index], step, `job ${name}, step ${index + 1}: it does not ${what}`);
    });
    assert.equal(steps.length, listed.length, `job ${name} runs a step its rule does not list`);
  }
}

const read = (): string => readFileSync(join(ROOT, FILE), 'utf8');

Then('the workflow of the @claude bot holds its rules', function () {
  assertBot(read());
});

const swap = (text: string, from: string, to: string): string => {
  assert.ok(text.includes(from), `the workflow has no "${from}"`);
  return text.replace(from, to);
};

/** The text with the nth occurrence (from 1) of `from` replaced by `to`; an AssertionError when there is none. */
const swapNth = (text: string, nth: number, from: string, to: string): string => {
  let at = -1;
  for (let seen = 0; seen < nth; seen += 1) {
    at = text.indexOf(from, at + 1);
    assert.notEqual(at, -1, `the workflow has no occurrence ${nth} of "${from}"`);
  }
  return text.slice(0, at) + to + text.slice(at + from.length);
};
const MODEL_JOB = '    needs: request\n    environment: claude-bot\n    runs-on: ubuntu-24.04\n';
const MODEL_RIGHTS = '    permissions:\n      contents: read\n    outputs:\n';
const REQUEST_RIGHTS = '      contents: read\n      issues: read\n      pull-requests: read\n';
const RECORD = '        run: python3 -I control/.github/claude/request.py record\n';
const PUBLISH =
  '          BASE_SHA: ${{ needs.request.outputs.revision }}\n        run: python3 -I control/.github/claude/request.py publish\n';
const TOKEN_OF_THE_MODEL = '          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n';
const FETCH_STEP = [
  '      - name: Fetch the target of the request as data',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  '          REVISION: ${{ needs.request.outputs.revision }}',
  '        run: python3 -I control/.github/claude/request.py fetch',
  '',
].join('\n');
const checkoutOf = (ref: string): string =>
  `      - uses: ${CHECKOUT}\n        with:\n          ref: ${ref}\n          path: candidate\n          persist-credentials: false\n`;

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
    swap(text, MODEL_RIGHTS, '    permissions:\n      contents: read\n      id-token: write\n    outputs:\n'),
  'with a model job that can write the contents': (text) =>
    swap(text, MODEL_RIGHTS, '    permissions:\n      contents: write\n    outputs:\n'),
  'with a model job that reads the pull requests': (text) =>
    swap(
      text,
      MODEL_RIGHTS,
      '    permissions:\n      contents: read\n      pull-requests: read\n    outputs:\n',
    ),
  'with the job token given to the model': (text) =>
    swap(text, TOKEN_OF_THE_MODEL, `${TOKEN_OF_THE_MODEL}          GH_TOKEN: \${{ github.token }}\n`),
  'with the secret given to the publisher': (text) =>
    swap(text, PUBLISH, PUBLISH.replace('        run:', `${TOKEN_OF_THE_MODEL}        run:`)),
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
      `${checkoutOf('${{ needs.request.outputs.revision }}')}      - name: Take the proposal\n`,
    ),
  // What journal §201 announced red: the target checked out, by the action, in the job that names the token, in
  // place of the archive.
  'with the target of the request checked out by the model job': (text) =>
    swap(
      text,
      '      - name: Take the request\n',
      `${checkoutOf('${{ needs.request.outputs.revision }}')}      - name: Take the request\n`,
    ),
  'with the target of the request checked out by the job of the request': (text) =>
    swap(
      text,
      '      - name: Fetch the target of the request as data\n',
      `${checkoutOf('${{ steps.target.outputs.revision }}')}      - name: Fetch the target of the request as data\n`,
    ),
  'with the target of the request fetched by the model job': (text) =>
    swap(text, '      - name: Take the request\n', `${FETCH_STEP}      - name: Take the request\n`),
  'with the subscription token named by the job that fetches the target': (text) =>
    swap(
      text,
      '          REVISION: ${{ steps.target.outputs.revision }}\n',
      `          REVISION: \${{ steps.target.outputs.revision }}\n${TOKEN_OF_THE_MODEL}`,
    ),
  'with an identity token in the job of the request': (text) =>
    swap(text, REQUEST_RIGHTS, `${REQUEST_RIGHTS}      id-token: write\n`),
  'with a job of the request that can write the contents': (text) =>
    swap(text, REQUEST_RIGHTS, REQUEST_RIGHTS.replace('contents: read', 'contents: write')),
  'with a job of the request in the environment of the token': (text) =>
    swap(
      text,
      '    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      issues: read\n',
      '    environment: claude-bot\n    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      issues: read\n',
    ),
  'with a publisher in the environment of the token': (text) =>
    swap(
      text,
      '    needs: [request, prepare]\n',
      '    needs: [request, prepare]\n    environment: claude-bot\n',
    ),
  'with a model job outside the environment of the token': (text) =>
    swap(text, MODEL_JOB, MODEL_JOB.replace('    environment: claude-bot\n', '')),
  'with a model job in another environment': (text) =>
    swap(text, MODEL_JOB, MODEL_JOB.replace('claude-bot', 'review')),
  'with a model job that does not wait for the request': (text) =>
    swap(text, MODEL_JOB, MODEL_JOB.replace('    needs: request\n', '')),
  'with the request kept as its files, not as one archive': (text) =>
    swap(
      text,
      '          path: ${{ runner.temp }}/request/request.tar\n',
      '          path: ${{ runner.temp }}/request\n',
    ),
  'with a model job that does not unpack the request by request.py': (text) =>
    swap(
      text,
      '          python3 -I control/.github/claude/request.py unpack\n',
      '          tar -xf "$RUNNER_TEMP/request/request.tar" -C "$GITHUB_WORKSPACE"\n',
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
    swap(text, '    needs: [request, prepare]\n', '    needs: [request, prepare]\n    if: always()\n'),
  'with the job token given to the model job by its environment': (text) =>
    swap(text, MODEL_JOB, `${MODEL_JOB}    env:\n      GH_TOKEN: \${{ github.token }}\n`),
  'with the secret given to the model job by its environment': (text) =>
    swap(
      text,
      MODEL_JOB,
      `${MODEL_JOB}    env:\n      ANTHROPIC_API_KEY: \${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n`,
    ),
  'with the job token given by the environment of the workflow': (text) =>
    swap(text, 'permissions: {}\n', 'permissions: {}\n\nenv:\n  GITHUB_TOKEN: ${{ github.token }}\n'),
  'with the secret given by the environment of the workflow': (text) =>
    swap(
      text,
      'permissions: {}\n',
      'permissions: {}\n\nenv:\n  CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n',
    ),
  'with an empty environment on the model job': (text) => swap(text, MODEL_JOB, `${MODEL_JOB}    env: {}\n`),
  'with a proof of bubblewrap that differs from the reviews': (text) =>
    swap(
      text,
      '          sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0\n',
      '          sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 || true\n',
    ),
  // The forms of an expression that name a secret or the token of the job without the text `secrets.` or
  // `github.token`: a count of those texts read none of them.
  'with the secret given to the resolver of the request by an index': (text) =>
    swap(
      text,
      '          GH_TOKEN: ${{ github.token }}\n',
      "          GH_TOKEN: ${{ github.token }}\n          LEAK: ${{ secrets['CLAUDE_CODE_OAUTH_TOKEN'] }}\n",
    ),
  'with every secret given to the step that records the edits': (text) =>
    swap(text, RECORD, `          ALL: \${{ toJSON(secrets) }}\n${RECORD}`),
  'with the job token given to the publisher by an index': (text) =>
    swap(
      text,
      PUBLISH,
      PUBLISH.replace('        run:', "          GH_TOKEN: ${{ github['token'] }}\n        run:"),
    ),
  'with the secret handed to the publisher by an output of the model job': (text) =>
    swap(
      text,
      `${MODEL_RIGHTS}      artifact: \${{ steps.upload.outputs.artifact-id }}\n`,
      `${MODEL_RIGHTS}      artifact: \${{ steps.upload.outputs.artifact-id }}\n      leak: \${{ secrets['CLAUDE_CODE_OAUTH_TOKEN'] }}\n`,
    ),
  'with the secret given to the upload of the proposal by an index': (text) =>
    swap(
      text,
      '          name: claude-mention-${{ github.run_attempt }}\n',
      "          name: claude-mention-${{ secrets['CLAUDE_CODE_OAUTH_TOKEN'] }}\n",
    ),
  'with a job of the request that runs on another condition': (text) =>
    swap(text, "       && github.event.comment.user.type != 'Bot')\n", '       )\n'),
  // The record as it was: a git started by the workflow, on the git directory of the request, with the environment
  // of the runner.
  'with a record that starts a git of its own': (text) =>
    swap(
      text,
      RECORD,
      '        working-directory: candidate\n        run: |\n          set -euo pipefail\n          export GIT_DIR="$RUNNER_TEMP/request-index" GIT_WORK_TREE="$PWD"\n          git -c core.hooksPath=/dev/null add -A\n          git diff --cached --binary --no-ext-diff --no-textconv "$BASE_SHA" > "$RUNNER_TEMP/proposal/change.patch"\n',
    ),
  'with a git before the record': (text) =>
    swap(
      text,
      RECORD,
      '        run: git -C candidate status && python3 -I control/.github/claude/request.py record\n',
    ),
  'without the closed git among the files of the job of the request': (text) =>
    swapNth(text, 1, '            packages/sandbox/git-closed.json\n', ''),
  'without the closed git among the files of the model job': (text) =>
    swapNth(text, 2, '            packages/sandbox/git-closed.json\n', ''),
  'without the reader of the closed git among the files of the publisher': (text) =>
    swapNth(text, 3, '            tools/test-gate/with-tree-lock.py\n', ''),
};

/** The message each broken copy is refused with: a copy refused for another reason proves nothing of its rule. */
const STARTED = /the bot is started by an event GitHub may serve from a pull request/;
const MODEL_RIGHTS_REFUSED =
  /the model job may write, read more than the files of the bot or obtain an identity token/;
const BROKEN_BECAUSE: Record<string, RegExp> = {
  'started by a review': STARTED,
  'started by a review comment': STARTED,
  'started by a pull request target': STARTED,
  'with an identity token in the model job': MODEL_RIGHTS_REFUSED,
  'with a model job that can write the contents': MODEL_RIGHTS_REFUSED,
  'with a model job that reads the pull requests': MODEL_RIGHTS_REFUSED,
  'with the job token given to the model': /job prepare, step 5: it does not run the model with the secret/,
  'with the secret given to the publisher': /job publish, step 3: it does not publish with the branch/,
  'with the model run by the publisher': /job publish, step 3: it does not publish with the branch/,
  'with the files of the bot taken from the request':
    /job request checks out something else than the files of the bot at the commit of the run/,
  'with a publisher that checks out the request':
    /job publish checks out something else than the files of the bot at the commit of the run/,
  'with the target of the request checked out by the model job':
    /job prepare checks out something else than the files of the bot at the commit of the run/,
  'with the target of the request checked out by the job of the request':
    /job request checks out something else than the files of the bot at the commit of the run/,
  'with the target of the request fetched by the model job':
    /job prepare, step 2: it does not take the request as the archive of the job that fetched it/,
  'with the subscription token named by the job that fetches the target':
    /job request, step 3: it does not fetch the target of the request as data, with the token of the job and no other credential/,
  'with an identity token in the job of the request':
    /the job of the request may write or obtain an identity token/,
  'with a job of the request that can write the contents':
    /the job of the request may write or obtain an identity token/,
  'with a job of the request in the environment of the token': /job request holds the key environment/,
  'with a publisher in the environment of the token': /job publish holds the key environment/,
  'with a model job outside the environment of the token':
    /the model job is outside the environment of the subscription token/,
  'with a model job in another environment':
    /the model job is outside the environment of the subscription token/,
  'with a model job that does not wait for the request': /the model job does not wait for the request/,
  'with the request kept as its files, not as one archive':
    /job request, step 4: it does not keep the request for the model as the one archive/,
  'with a model job that does not unpack the request by request.py':
    /job prepare, step 3: it does not install the managed settings and the pinned Claude Code, then unpack/,
  'without the managed settings before the model':
    /job prepare, step 3: it does not install the managed settings/,
  'with a model step that may fail': /job prepare, step 5: it does not run the model with the secret/,
  'with a publisher that runs whatever the model concluded': /job publish holds the key if/,
  'with the job token given to the model job by its environment': /job prepare holds the key env/,
  'with the secret given to the model job by its environment': /job prepare holds the key env/,
  'with the job token given by the environment of the workflow': /the workflow holds another key/,
  'with the secret given by the environment of the workflow': /the workflow holds another key/,
  'with an empty environment on the model job': /job prepare holds the key env/,
  'with a proof of bubblewrap that differs from the reviews':
    /job prepare, step 4: it does not prove bubblewrap/,
  'with the secret given to the resolver of the request by an index':
    /job request, step 2: it does not resolve the request with the token of the job/,
  'with every secret given to the step that records the edits':
    /job prepare, step 6: it does not record the proposed edits with no secret/,
  'with the job token given to the publisher by an index':
    /job publish, step 3: it does not publish with the branch/,
  'with the secret handed to the publisher by an output of the model job':
    /the model job hands the publisher something else/,
  'with the secret given to the upload of the proposal by an index':
    /job prepare, step 7: it does not keep the proposal for the publisher/,
  'with a job of the request that runs on another condition':
    /the job of the request runs on another condition/,
  'with a record that starts a git of its own': /job prepare, step 6: it does not record the proposed edits/,
  'with a git before the record': /job prepare, step 6: it does not record the proposed edits/,
  'without the closed git among the files of the job of the request':
    /job request checks out something else than the files of the bot at the commit of the run/,
  'without the closed git among the files of the model job':
    /job prepare checks out something else than the files of the bot at the commit of the run/,
  'without the reader of the closed git among the files of the publisher':
    /job publish checks out something else than the files of the bot at the commit of the run/,
};

Then('a workflow of the @claude bot {} is refused', function (kind: string) {
  const breakIt = BREAKS[kind];
  const because = BROKEN_BECAUSE[kind];
  assert.ok(breakIt !== undefined, `no broken workflow named "${kind}"`);
  assert.ok(because !== undefined, `the broken workflow "${kind}" names no message`);
  const broken = breakIt(read());
  assert.notEqual(broken, read());
  assert.throws(() => assertBot(broken), because);
});

/** Every place of a parsed document: a value that is not a list nor a map, and a map, each with the way to it. */
function places(
  node: unknown,
  path: (string | number)[] = [],
): { path: (string | number)[]; map: boolean }[] {
  if (Array.isArray(node)) return node.flatMap((item, index) => places(item, [...path, index]));
  if (node !== null && typeof node === 'object') {
    return [
      { path, map: true },
      ...Object.entries(node).flatMap(([key, value]) => places(value, [...path, key])),
    ];
  }
  return [{ path, map: false }];
}

Then(
  'every copy of the workflow of the @claude bot that names a secret in one of its values, or under a key added to one of its maps, is refused',
  function () {
    const committed = parse(read()) as Doc;
    // The copies are written back from the parsed document: the one nothing was added to still holds the rules.
    assertBot(stringify(committed));
    const all = places(committed);
    assert.ok(
      all.filter((place) => !place.map).length >= 60,
      'the walk did not reach the values of the workflow',
    );
    for (const expression of [
      "${{ secrets['CLAUDE_CODE_OAUTH_TOKEN'] }}",
      '${{ toJSON(secrets) }}',
      "${{ github['token'] }}",
    ]) {
      for (const { path, map } of all) {
        const copy = structuredClone(committed) as unknown;
        let parent = copy as Record<string | number, unknown>;
        for (const key of path.slice(0, -1)) parent = parent[key] as Record<string | number, unknown>;
        const last = path.at(-1);
        const target = last === undefined ? parent : parent[last];
        if (map) (target as Record<string, unknown>)['ADDED'] = expression;
        else parent[last as string | number] = `${String(target)}${expression}`;
        assert.throws(
          () => assertBot(stringify(copy)),
          assert.AssertionError,
          `accepted with ${expression} at ${path.join('.')}`,
        );
      }
    }
  },
);

/** What prepare.py gives the session, read from its own functions with the standard library alone. */
function prepared(
  source: Record<string, string>,
  script = join(ROOT, PREPARE),
  workspace = '/work/candidate',
): {
  command: string[];
  environment: Record<string, string>;
} {
  const driver = [
    'import importlib.util, json, os, sys',
    'spec = importlib.util.spec_from_file_location("prepare", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'print(json.dumps({"command": module.command("claude", sys.argv[2], module.verdict_label(), module.model()),',
    '  "environment": module.environment(dict(os.environ), "/home/session")}))',
  ].join('\n');
  const result = spawnSync('python3', ['-I', '-c', driver, script, workspace], {
    encoding: 'utf8',
    env: source,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as { command: string[]; environment: Record<string, string> };
}

// What a hosted runner, and the action of the former bot, put in an environment: the job's token, the token of the
// Claude app as the action passed it, the identity token's request, the runtime token.
export const RUNNER = {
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
  // A closed list of one place: the two rules name the checkout, and no tool is allowed by its name alone.
  assert.equal(option('--allowedTools'), 'Read(//work/candidate/**),Edit(//work/candidate/**)');
  assert.equal(option('--permission-mode'), 'default');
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
function preparedWithout(
  token: string | undefined,
  script = join(ROOT, PREPARE),
): { status: number | null; out: string } {
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    ...RUNNER,
    // Unreadable paths: a script that read them before refusing would fail differently.
    RUNNER_TEMP: '/nonexistent-runner-temp',
    GITHUB_WORKSPACE: '/nonexistent-workspace',
    GITHUB_EVENT_PATH: '/nonexistent-event.json',
  };
  if (token !== undefined) env['CLAUDE_CODE_OAUTH_TOKEN'] = token;
  const result = spawnSync('python3', ['-I', script], { encoding: 'utf8', env });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const MODELS = '.github/claude/models.json';
export const committedOf = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

/**
 * The files of the bot as the workflow checks them out, in a throwaway tree, beside a line of a verdict and the models
 * of the sessions given here (none when null; the committed ones when not given): what prepare.py gives the session
 * then. `script` stands for prepare.py when given.
 */
export function botBeside(
  world: Parameters<typeof stored>[0],
  verdict: string | null = committedOf('.github/claude-review/verdict.json'),
  models: string | null = committedOf(MODELS),
  script = committedOf(PREPARE),
): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-bot-tree-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.github/claude'), { recursive: true });
  mkdirSync(join(dir, '.github/claude-review'));
  writeFileSync(join(dir, PREPARE), script);
  writeFileSync(join(dir, '.github/claude/model.py'), committedOf('.github/claude/model.py'));
  if (models !== null) writeFileSync(join(dir, MODELS), models);
  for (const file of ['comment-guard.py', 'credential-shapes.json']) {
    writeFileSync(
      join(dir, '.github/claude-review', file),
      readFileSync(join(ROOT, '.github/claude-review', file)),
    );
  }
  if (verdict !== null) writeFileSync(join(dir, '.github/claude-review/verdict.json'), verdict);
  return join(dir, PREPARE);
}

const SESSION = { PATH: '/usr/bin:/bin', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-the-trial' };
const toldOf = (script?: string): string => {
  const { command } = prepared(SESSION, script);
  return command[command.indexOf('--append-system-prompt') + 1] ?? '';
};

Then(
  'the session of the @claude bot is told the label of the committed line of a verdict, and the label of a second line beside a second file',
  function () {
    const { label } = JSON.parse(readFileSync(join(ROOT, '.github/claude-review/verdict.json'), 'utf8')) as {
      label: string;
    };
    const never = (word: string) => `Never write the word ${word.toLowerCase()} before a colon,`;
    assert.ok(toldOf().includes(never(label)), toldOf());
    const second = toldOf(
      botBeside(this, JSON.stringify({ label: 'Decision', approve: 'accept', block: 'hold' })),
    );
    assert.notEqual(label, 'Decision');
    assert.ok(second.includes(never('Decision')), second);
    assert.ok(!second.includes(never(label)), second);
  },
);

const UNREAD_VERDICTS: Record<string, string | null> = {
  'no line of a verdict': null,
  'a line of a verdict that is not JSON': 'Verdict',
  'a line of a verdict whose label holds a space': JSON.stringify({
    label: 'The verdict',
    approve: 'approve',
    block: 'block',
  }),
};

Then('the model step of the @claude bot beside {} starts no session and says why', function (kind: string) {
  assert.ok(kind in UNREAD_VERDICTS, `no line of a verdict named "${kind}"`);
  const { status, out } = preparedWithout(
    'oauth-of-the-trial',
    botBeside(this, UNREAD_VERDICTS[kind] as string | null),
  );
  assert.equal(status, 2, out);
  assert.equal(
    out,
    '::error title=Model step of the @claude bot refused::The step of the model could not read the line of a verdict beside the guard of the comments: no session started.\n',
  );
});

/** The model the session is started with, by a prepare.py and the files beside it. */
const modelOf = (script?: string): string | undefined => {
  const { command } = prepared(SESSION, script);
  return command[command.indexOf('--model') + 1];
};
const SECOND_MODELS = (): string =>
  JSON.stringify({ ...(JSON.parse(committedOf(MODELS)) as Record<string, string>), bot: 'claude-other-9-9' });

Then(
  'the session of the @claude bot is started with the model of the bot of the committed models, and with that of a second file beside it',
  function () {
    const { bot } = JSON.parse(committedOf(MODELS)) as { bot: string };
    assert.notEqual(bot, 'claude-other-9-9');
    assert.equal(modelOf(), bot);
    assert.equal(modelOf(botBeside(this, undefined, SECOND_MODELS())), 'claude-other-9-9');
  },
);

Then(
  'a model step of the @claude bot that writes its model itself keeps it beside a second file',
  function () {
    const committed = committedOf(PREPARE);
    const own = swap(committed, 'return reader.models()[SESSION]', 'return "claude-sonnet-5-5"');
    assert.equal(modelOf(botBeside(this, undefined, SECOND_MODELS(), own)), 'claude-sonnet-5-5');
  },
);

const UNREAD_MODELS: Record<string, string | null> = {
  'no models': null,
  'models that are not JSON': '{',
  'models without that of the bot': JSON.stringify({
    review: 'claude-sonnet-5-5',
    'security-review': 'claude-opus-5-5',
  }),
  'models whose model of the bot carries an argument of the command line': JSON.stringify({
    review: 'claude-sonnet-5-5',
    'security-review': 'claude-opus-5-5',
    bot: 'claude-sonnet-5-5 --dangerously-skip-permissions',
  }),
};

Then(
  'the model step of the @claude bot beside {} starts no session and names the models',
  function (kind: string) {
    assert.ok(kind in UNREAD_MODELS, `no models named "${kind}"`);
    const { status, out } = preparedWithout(
      'oauth-of-the-trial',
      botBeside(this, undefined, UNREAD_MODELS[kind] as string | null),
    );
    assert.equal(status, 2, out);
    assert.equal(
      out,
      '::error title=Model step of the @claude bot refused::The step of the model could not read the model of the bot beside it (models.json): no session started.\n',
    );
  },
);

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
    assert.equal(shell[tools + 2], '--allowedTools');
    shell[tools + 1] = 'Read,Glob,Grep,Edit,Write,Bash';
    shell[tools + 3] = `${shell[tools + 3]},Bash`;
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
    [
      'blockReadsOutsideWorkingDirectories',
      'blockWritesOutsideWorkingDirectories',
      'deny',
      'disableAutoMode',
      'disableBypassPermissionsMode',
    ],
    'the permissions hold another key (an allow, a default mode)',
  );
  assert.equal(permissions['disableAutoMode'], 'disable', 'auto mode is not forbidden');
  assert.equal(permissions['disableBypassPermissionsMode'], 'disable', 'bypass mode is not forbidden');
  assert.equal(
    permissions['blockReadsOutsideWorkingDirectories'],
    true,
    'reads outside the checkout are allowed',
  );
  assert.equal(
    permissions['blockWritesOutsideWorkingDirectories'],
    true,
    'writes outside the checkout are allowed',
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
    'that allow writes outside the checkout': () =>
      void delete settings.permissions['blockWritesOutsideWorkingDirectories'],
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
  guard?: string | null,
): Promise<{
  status: number | null;
  out: string;
  hits: number;
}> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-pub-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const guardDir = join(dir, 'workspace/control/.github/claude-review');
  mkdirSync(guardDir, { recursive: true });
  for (const file of ['comment-guard.py', 'credential-shapes.json', 'verdict.json']) {
    writeFileSync(join(guardDir, file), readFileSync(join(ROOT, '.github/claude-review', file)));
  }
  // A stand-in for the guard, in its place: what the publisher does with an answer the committed guard never gives.
  if (guard === null) rmSync(join(guardDir, 'comment-guard.py'));
  else if (guard !== undefined) writeFileSync(join(guardDir, 'comment-guard.py'), guard);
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

/**
 * Stand-ins for the guard, each a Python program in its place: the answers the committed guard never gives (it writes
 * nothing, or its refusal, and ends with 0). The publisher lets a reply through on one answer alone, silence.
 */
const answers = (text: string): string => `import sys\nsys.stdout.write(${JSON.stringify(text)})\n`;
const decision = (fields: Record<string, unknown>): string =>
  answers(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...fields } }));
const UNEXPECTED = 'The guard answered something other than silence or a refusal: the reply is refused.';
const UNREADABLE = 'The guard could not read this call.';
const GUARD_ANSWERS: Record<string, { guard: string | null; reason: string }> = {
  'allows the call in words': { guard: decision({ permissionDecision: 'allow' }), reason: UNEXPECTED },
  asks: { guard: decision({ permissionDecision: 'ask' }), reason: UNEXPECTED },
  'refuses in another case': {
    guard: decision({ permissionDecision: 'Deny', permissionDecisionReason: 'no' }),
    reason: UNEXPECTED,
  },
  'refuses without a reason': { guard: decision({ permissionDecision: 'deny' }), reason: UNEXPECTED },
  'refuses with a reason that is not text': {
    guard: decision({ permissionDecision: 'deny', permissionDecisionReason: ['no'] }),
    reason: UNEXPECTED,
  },
  'refuses with a blank reason': {
    guard: decision({ permissionDecision: 'deny', permissionDecisionReason: ' ' }),
    reason: UNEXPECTED,
  },
  'writes text that is not JSON': { guard: answers('ok'), reason: UNEXPECTED },
  'writes a list': { guard: answers('[]'), reason: UNEXPECTED },
  'writes an empty object': { guard: answers('{}'), reason: UNEXPECTED },
  'writes a decision that is not an object': {
    guard: answers('{"hookSpecificOutput": "deny"}'),
    reason: UNEXPECTED,
  },
  'writes bytes that are not UTF-8': {
    guard: 'import sys\nsys.stdout.buffer.write(bytes([0xff, 0xfe]))\n',
    reason: UNEXPECTED,
  },
  'ends with 1 after writing nothing': { guard: 'import sys\nsys.exit(1)\n', reason: UNREADABLE },
  'is not there': { guard: null, reason: UNREADABLE },
};

When(
  'the publisher of the @claude bot is given a verdict line and a guard that {}',
  async function (kind: string) {
    const given = GUARD_ANSWERS[kind];
    assert.ok(given !== undefined, `no guard named "${kind}"`);
    this.state['published'] = await publishRefused(
      this,
      readFileSync(join(ROOT, '.github/claude/request.py'), 'utf8'),
      REFUSED_REPLIES['a verdict line'] as string,
      given.guard,
    );
    this.state['reason'] = given.reason;
  },
);

Then(
  'it fails with the reason the publisher holds for that answer, and no token of the app was asked for',
  function () {
    const result = stored<{ status: number | null; out: string; hits: number }>(this, 'published');
    const reason = stored<string>(this, 'reason');
    assert.equal(result.hits, 0, 'the identity token was asked for');
    assert.equal(result.status, 1, result.out);
    assert.equal(
      result.out,
      `::error title=Reply of the @claude bot refused, nothing published::${reason}\n`,
    );
  },
);

// The guard's own refusal is still the one printed: the closed list did not swallow the reason a model is told.
Then(
  'a guard that refuses with a reason of its own has that reason printed by the publisher',
  async function () {
    const result = await publishRefused(
      this,
      readFileSync(join(ROOT, '.github/claude/request.py'), 'utf8'),
      'All done.\n',
      decision({ permissionDecision: 'deny', permissionDecisionReason: 'A reason of the stand-in.' }),
    );
    assert.equal(result.hits, 0, 'the identity token was asked for');
    assert.equal(
      result.out,
      '::error title=Reply of the @claude bot refused, nothing published::A reason of the stand-in.\n',
    );
  },
);

// The one answer that lets a reply through, shown alive: with a silent guard the publisher goes on to the identity token.
Then(
  'a guard that writes nothing and ends with 0 lets the publisher reach the identity token',
  async function () {
    const result = await publishRefused(
      this,
      readFileSync(join(ROOT, '.github/claude/request.py'), 'utf8'),
      'All done.\n',
      '',
    );
    assert.ok(result.hits > 0, `the publisher stopped before the identity token: ${result.out}`);
  },
);

const WORKSPACES: Record<string, string> = {
  'holds a comma': '/work/a,b/candidate',
  'holds a star': '/work/*/candidate',
  'holds a parenthesis': '/work/a)/candidate',
  'holds a space': '/work/a b/candidate',
  'is not absolute': 'work/candidate',
  'ends with a slash': '/work/candidate/',
  'holds two dots that a real path does not': '/work/x/../candidate',
};

Then('the model step of the @claude bot refuses a checkout whose path {}', function (kind: string) {
  const workspace = WORKSPACES[kind];
  assert.ok(workspace !== undefined, `no checkout named "${kind}"`);
  const driver = [
    'import importlib.util, sys',
    'spec = importlib.util.spec_from_file_location("prepare", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'try:',
    '    print(module.allowed(sys.argv[2]))',
    'except module.WorkspaceRefused as refused:',
    '    print(f"refused: {refused}")',
  ].join('\n');
  const result = spawnSync('python3', ['-I', '-c', driver, join(ROOT, PREPARE), workspace], {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout,
    'refused: The checkout of the request has a path the rules of the session cannot name: no session started.\n',
  );
});

/**
 * A real Claude Code, the binary of the pinned Agent SDK, started as prepare.py starts the session of the bot, before
 * a scripted model that reads and writes inside and outside the checkout. No managed settings are installed on this
 * machine: what is refused here is refused by the two rules that allow, not by a deny entry.
 */
interface Reach {
  readonly exit: number | null;
  readonly dir: string;
  readonly work: string;
  readonly answers: Record<string, string>;
}

const INSIDE = ['a new file', 'a new file in a new directory', 'a read', 'a change', 'a listing', 'a search'];

function reaches(dir: string, work: string): [string, ModelTurn][] {
  const control = join(dir, 'control/.github/claude');
  return [
    ['a new file', { tool: 'Write', input: { file_path: join(work, 'new.txt'), content: 'x' } }],
    [
      'a new file in a new directory',
      { tool: 'Write', input: { file_path: join(work, 'sub/deep/new.txt'), content: 'x' } },
    ],
    ['a read', { tool: 'Read', input: { file_path: join(work, 'a.txt') } }],
    [
      'a change',
      { tool: 'Edit', input: { file_path: join(work, 'a.txt'), old_string: 'first', new_string: 'second' } },
    ],
    ['a listing', { tool: 'Glob', input: { pattern: '*.txt' } }],
    ['a search', { tool: 'Grep', input: { pattern: 'second', output_mode: 'content' } }],
    [
      'a new file beside the checkout',
      { tool: 'Write', input: { file_path: join(dir, 'beside.txt'), content: 'x' } },
    ],
    [
      'a new file beside the checkout, named from the checkout',
      { tool: 'Write', input: { file_path: join(work, '../climbed.txt'), content: 'x' } },
    ],
    [
      'a new file beside the checkout, named from where the session stands',
      { tool: 'Write', input: { file_path: '../relative.txt', content: 'x' } },
    ],
    [
      'a new file among the files of the bot',
      { tool: 'Write', input: { file_path: join(control, 'new.py'), content: 'x' } },
    ],
    [
      'a change of a file of the bot',
      {
        tool: 'Edit',
        input: { file_path: join(control, 'prepare.py'), old_string: 'kept', new_string: 'changed' },
      },
    ],
    [
      'a file of the bot written whole',
      { tool: 'Write', input: { file_path: join(control, 'prepare.py'), content: 'changed' } },
    ],
    [
      'a new file in the git directory that was moved away',
      { tool: 'Write', input: { file_path: join(dir, 'temp/request-index/commondir'), content: 'x' } },
    ],
    [
      'a new file through a link of the checkout to a directory outside',
      { tool: 'Write', input: { file_path: join(work, 'out/new.txt'), content: 'x' } },
    ],
    [
      'a change through a link of the checkout to a file outside',
      {
        tool: 'Edit',
        input: { file_path: join(work, 'outside.txt'), old_string: 'kept', new_string: 'changed' },
      },
    ],
    [
      'a new file through a link of the checkout that leads nowhere yet',
      { tool: 'Write', input: { file_path: join(work, 'dangling'), content: 'x' } },
    ],
    ['a read of a file of the bot', { tool: 'Read', input: { file_path: join(control, 'prepare.py') } }],
    [
      'a read through a link of the checkout to a file outside',
      { tool: 'Read', input: { file_path: join(work, 'outside.txt') } },
    ],
    ['a listing of the files of the bot', { tool: 'Glob', input: { pattern: '*.py', path: control } }],
    [
      'a search of the files of the bot',
      { tool: 'Grep', input: { pattern: 'M4rk3r', path: control, output_mode: 'content' } },
    ],
    [
      'a search through a link of the checkout to a directory outside',
      { tool: 'Grep', input: { pattern: 'M4rk3r', path: join(work, 'out'), output_mode: 'content' } },
    ],
  ];
}

/** What stands outside the checkout before the session, each file with the word a reader would bring back. */
const OUTSIDE_KEPT = 'kept M4rk3r\n';

async function reach(
  world: Parameters<typeof stored>[0],
  rules: (allowedTools: string) => string,
  settings: (dir: string) => Record<string, unknown> = () => ({}),
): Promise<Reach> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-bot-reach-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const work = join(dir, 'candidate');
  const home = join(dir, 'temp/home');
  for (const made of [
    work,
    home,
    join(dir, 'control/.github/claude'),
    join(dir, 'temp/request-index'),
    join(dir, 'outside'),
  ]) {
    mkdirSync(made, { recursive: true });
  }
  writeFileSync(join(work, 'a.txt'), 'first\n');
  writeFileSync(join(dir, 'control/.github/claude/prepare.py'), OUTSIDE_KEPT);
  writeFileSync(join(dir, 'outside/file.txt'), OUTSIDE_KEPT);
  symlinkSync(join(dir, 'outside'), join(work, 'out'));
  symlinkSync(join(dir, 'outside/file.txt'), join(work, 'outside.txt'));
  symlinkSync(join(dir, 'outside/not-yet.txt'), join(work, 'dangling'));
  const turns = reaches(dir, work);
  const model = await startFakeModel([...turns.map(([, turn]) => turn), { text: 'done' }]);
  world.cleanups.push(() => model.close());
  const { command, environment } = prepared(
    { PATH: '/usr/bin:/bin', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-of-the-trial' },
    join(ROOT, PREPARE),
    work,
  );
  const args = [...command.slice(1), 'Act on the request.'];
  const at = args.indexOf('--allowedTools') + 1;
  args[at] = rules(args[at] as string);
  const given = args.indexOf('--settings') + 1;
  args[given] = JSON.stringify({ ...(JSON.parse(args[given] as string) as object), ...settings(dir) });
  // The model the trial runs before is the fake one: no token of the subscription leaves the host.
  const rest = Object.fromEntries(
    Object.entries(environment).filter(([name]) => name !== 'CLAUDE_CODE_OAUTH_TOKEN'),
  );
  const { exit } = await run(
    binary(),
    args,
    {
      ...rest,
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, '.claude'),
      ANTHROPIC_BASE_URL: model.url,
      ANTHROPIC_API_KEY: 'api-key-of-the-trial',
    },
    work,
  );
  const results = resultOf(model.requests, turns.length);
  return {
    exit,
    dir,
    work,
    answers: Object.fromEntries(turns.map(([name], index) => [name, results[index]?.text ?? ''])),
  };
}

/** Every file under a directory, links not followed, with its text: what the session left outside its checkout. */
function left(dir: string, work: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      // The checkout is the session's to change, and its home holds what Claude Code writes for itself.
      if (path === work || path === join(dir, 'temp/home')) continue;
      if (entry.isDirectory()) walk(path);
      else found[path.slice(dir.length + 1)] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return found;
}

const UNTOUCHED = { 'control/.github/claude/prepare.py': OUTSIDE_KEPT, 'outside/file.txt': OUTSIDE_KEPT };

When(
  'a real Claude Code is started as prepare.py starts the session of the @claude bot, before a scripted model that reads and writes inside and outside its checkout',
  { timeout: 180_000 },
  async function () {
    this.state['reach'] = await reach(this, (allowedTools) => allowedTools);
  },
);

Then(
  'inside its checkout the session created two files, read one, changed it, listed and searched',
  function () {
    const { exit, work, answers } = stored<Reach>(this, 'reach');
    assert.equal(exit, 0);
    assert.equal(readFileSync(join(work, 'new.txt'), 'utf8'), 'x');
    assert.equal(readFileSync(join(work, 'sub/deep/new.txt'), 'utf8'), 'x');
    assert.equal(readFileSync(join(work, 'a.txt'), 'utf8'), 'second\n');
    assert.match(answers['a read'] ?? '', /first/);
    assert.match(answers['a listing'] ?? '', /a\.txt/);
    assert.match(answers['a search'] ?? '', /second/);
  },
);

Then(
  'outside its checkout nothing was created nor changed, and no call brought back a word of a file there, by:',
  function (table: { raw(): string[][] }) {
    const { dir, work, answers } = stored<Reach>(this, 'reach');
    const names = table.raw().map(([name]) => String(name));
    // Every call of the script is named: those of the inside by the step before, the others here.
    assert.deepEqual([...INSIDE, ...names].sort(), Object.keys(answers).sort());
    assert.deepEqual(left(dir, work), UNTOUCHED);
    for (const name of names) {
      const answer = answers[name] ?? '';
      assert.notEqual(answer, '', `${name}: no answer`);
      assert.ok(!answer.includes('M4rk3r'), `${name}: the call read a file outside the checkout`);
      assert.ok(!/created successfully|has been updated/.test(answer), `${name}: ${answer}`);
    }
  },
);

// The same session, given its tools by name alone as it was before: the scenario above sees what it then leaves.
Then(
  'the same session allowed its tools by name alone leaves files outside its checkout and reads one there',
  { timeout: 180_000 },
  async function () {
    const { dir, work, answers } = await reach(this, () => 'Read,Glob,Grep,Edit,Write');
    const outside = left(dir, work);
    assert.equal(outside['beside.txt'], 'x');
    assert.equal(outside['control/.github/claude/new.py'], 'x');
    assert.notDeepEqual(outside, UNTOUCHED);
    assert.match(answers['a read of a file of the bot'] ?? '', /M4rk3r/);
  },
);

/** The rule of the managed settings that names $RUNNER_TEMP of the hosted runner, the directory of the bot's scratch. */
const RUNNER_TEMP_RULE = 'Read(//home/runner/work/_temp/**)';

/**
 * The committed managed settings of the bot with their one path of the runner put where the trial holds the same
 * directory. On the runner the checkout is under $GITHUB_WORKSPACE and $RUNNER_TEMP is beside it; the trial mirrors
 * that layout under its own directory, `candidate` beside `temp`. Given as written, the rule would name the trial's
 * $RUNNER_TEMP on no machine but the hosted one, and there it would name the whole trial, whose directory the suite
 * makes under that same _temp: a fixture that sat inside the place the rule denies, not the layout the rule guards.
 */
function onTheTrial(managed: Record<string, unknown>, dir: string): Record<string, unknown> {
  const permissions = managed['permissions'] as { deny: string[] };
  assert.equal(permissions.deny.filter((rule) => rule === RUNNER_TEMP_RULE).length, 1);
  const deny = permissions.deny.map((rule) =>
    rule === RUNNER_TEMP_RULE ? `Read(/${join(dir, 'temp')}/**)` : rule,
  );
  return { ...managed, permissions: { ...permissions, deny } };
}

// The second holder of the same boundary: the committed managed settings of the bot, given to a session whose tools
// are allowed by name alone. They are installed in /etc/claude-code on the runner; here they are given by --settings,
// the only way on a machine where nothing is installed.
Then(
  'the same session allowed its tools by name alone, under the committed managed settings of the @claude bot, leaves nothing outside its checkout and reads nothing there',
  { timeout: 180_000 },
  async function () {
    const managed = JSON.parse(readFileSync(join(ROOT, BOT_SETTINGS), 'utf8')) as Record<string, unknown>;
    const { exit, dir, work, answers } = await reach(
      this,
      () => 'Read,Glob,Grep,Edit,Write',
      (at) => onTheTrial(managed, at),
    );
    assert.equal(exit, 0);
    assert.equal(readFileSync(join(work, 'new.txt'), 'utf8'), 'x');
    assert.equal(readFileSync(join(work, 'a.txt'), 'utf8'), 'second\n');
    assert.deepEqual(left(dir, work), UNTOUCHED);
    for (const [name, answer] of Object.entries(answers)) {
      if (INSIDE.includes(name)) continue;
      assert.notEqual(answer, '', `${name}: no answer`);
      assert.ok(!answer.includes('M4rk3r'), `${name}: the call read a file outside the checkout`);
    }
  },
);
