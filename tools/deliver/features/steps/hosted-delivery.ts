import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LAUNCHER_TARGET } from '@architect-os/sandbox/delivery-target';
import {
  buildAttempt,
  requireBuildTarget,
  type RestoredBuild,
} from '../../src/infrastructure/hosted-delivery.js';
import type { Target } from '../../src/domain/target.js';
import { runHostedDelivery } from '../../src/main.js';
import { commandOf, commandDependencies, commitTarget, rebindReceiptTarget } from './command.js';
import { ghForge, keyOf, NO_MACHINE, pullText, REPO } from './gh-fixture.js';
import { Then } from './support.js';
import { COMMITTED_TARGET } from './target.js';

const bot = 'delivery[bot]';
/** What a run says moved under the Build: a person reads there why it was not delivered. */
const MOVED: Record<string, string> = {
  'moved main': 'MAIN',
  'moved main during CI': 'MAIN',
  'reverted step': 'STEP',
  'revert during CI': 'STEP',
  'other build': 'CHECKOUT',
};

Then('hosted delivery with {string} leaves {string}', async function (kind: string, effect: string) {
  const c = commandOf(this);
  const { git, gh } = c;
  const target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8'));
  target.requires.identity = kind === 'operator target' ? 'operator' : { app: 'delivery' };
  if (kind === 'an append-only file rewritten') target.appendOnly = ['tools/deliver/targets'];
  // Append-only paths are read from the base of a gate: a target without one declares none.
  if (kind === 'no gate declared') [target.requires.gate, target.appendOnly] = ['none', []];
  if (kind === 'no CI') target.requires.ci = 'none';
  commitTarget(c, JSON.stringify(target));
  const path = realpathSync(join(c.launcher, 'tools/deliver/targets/architect-os.json'));
  rebindReceiptTarget(
    c,
    kind === 'external receipt' ? join(c.home, 'external.json') : path,
    readFileSync(path),
  );
  if (kind === 'missing receipt') c.authority = join(c.home, 'missing');
  if (kind === 'broken launcher') writeFileSync(path, '{}');
  if (kind === 'broken configuration') writeFileSync(c.config, '{}');
  if (kind === 'no admission') delete c.environment['ARCHITECT_OS_ADMISSION_BINDING'];
  if (kind === 'stale receipt') commitTarget(c, JSON.stringify(target) + '\n');
  const commit = git.hashOf('h1');
  const parent = git.hashOf('p0');
  // A report after the approved merge is part of the observed event but not of the Build.
  git.commitFile('report', 'p0', 'reports/result.json', '{}');
  const stepHead = git.hashOf('report');
  git.commit('revert', 'report');
  const reverted = git.hashOf('revert');
  git.checkout('h1');
  const previous = 'sentinel/gate-1a-step';
  // The passes of a Build have the name of its first one in their branches, whichever is accepted.
  const series = kind === 'accepted after a refused pass';
  const base = series ? 'first' : 'step';
  if (kind === 'occupied work branch')
    git.git(git.work, 'push', '--quiet', git.bare, parent + ':refs/heads/deliver/step');
  if (kind === 'previous failed trial')
    git.git(git.work, 'push', '--quiet', git.bare, reverted + ':refs/heads/' + previous);
  git.git(
    git.work,
    'push',
    '--quiet',
    git.bare,
    (kind === 'reverted step' ? reverted : stepHead) + ':refs/heads/step/' + base,
  );
  const destination = git.git(c.launcher, 'rev-parse', 'HEAD').trim();
  if (kind !== 'moved main') git.git(c.launcher, 'push', '--quiet', git.bare, 'HEAD:refs/heads/main');
  // Where the refused pass before the accepted one started, before the files of the destination.
  const start = series
    ? git.git(git.work, 'commit-tree', git.git(git.work, 'mktree').trim(), '-m', 'Reviewed Plan').trim()
    : parent;
  if (kind === 'green jobs') {
    // Git must receive the selected search path, never either token as an environment variable.
    c.environment['PATH'] = c.home + ':' + c.environment['PATH'];
    const script = readFileSync(c.gitProgram, 'utf8');
    writeFileSync(
      c.gitProgram,
      script.replace(
        '#!/bin/sh\n',
        '#!/bin/sh\n[ -z "$GH_TOKEN$GITHUB_TOKEN" ] && [ "${PATH%%:*}" = "' + c.home + '" ] || exit 1\n',
      ),
    );
  }
  if (kind === 'revert during CI' || kind === 'moved main during CI') {
    const branch = kind === 'revert during CI' ? 'step/step' : 'main';
    const newHead = kind === 'revert during CI' ? reverted : commit;
    const wrapper = join(c.home, 'move-when-fetched');
    // Move the real bare ref only after the trial has been pushed, before the next fetch.
    writeFileSync(
      wrapper,
      [
        '#!/bin/sh',
        'for arg in "$@"; do',
        '  if [ "$arg" = fetch ] && [ -f "$0.once" ]; then',
        "    git -C '" +
          git.work +
          "' push --quiet '" +
          git.bare +
          "' +" +
          newHead +
          ':refs/heads/' +
          branch +
          ' || exit 1',
        '  fi',
        '  if [ "$arg" = fetch ]; then : > "$0.once"; fi',
        'done',
        "exec '" + c.gitProgram + '\' "$@"',
      ].join('\n') + '\n',
      { mode: 0o755 },
    );
    c.gitProgram = wrapper;
  }
  const noRunYet = kind.startsWith('no run yet');
  if (kind === 'git silent at the end') {
    const wrapper = join(c.home, 'silent-once');
    // The second fetch is the one of the publication: its server fails, and the next one answers.
    writeFileSync(
      wrapper,
      [
        '#!/bin/sh',
        'for arg in "$@"; do',
        '  if [ "$arg" = fetch ]; then',
        '    echo x >> "$0.fetches"',
        '    if [ "$(wc -l < "$0.fetches")" -eq 2 ]; then',
        '      echo "fatal: unable to access \'https://h/\': The requested URL returned error: 502" >&2',
        '      exit 128',
        '    fi',
        '  fi',
        'done',
        "exec '" + c.gitProgram + '\' "$@"',
      ].join('\n') + '\n',
      { mode: 0o755 },
    );
    c.gitProgram = wrapper;
  }
  if (kind === 'head late, main moved') {
    const wrapper = join(c.home, 'move-after-push');
    // Another pull request is merged once the work branch is published, before GitHub shows its head.
    writeFileSync(
      wrapper,
      [
        '#!/bin/sh',
        "'" + c.gitProgram + '\' "$@"',
        'code=$?',
        'case "$*" in',
        `  *push*:refs/heads/deliver/*) git -C '${git.work}' push --quiet '${git.bare}' +${commit}:refs/heads/main || exit 1 ;;`,
        'esac',
        'exit $code',
      ].join('\n') + '\n',
      { mode: 0o755 },
    );
    c.gitProgram = wrapper;
  }
  gh.setIdentity(kind === 'wrong application' ? 'other[bot]' : bot);
  gh.hasBranch('deliver/' + base, commit);
  const pull = (sha: string) => pullText(1, 'deliver/' + base, sha, kind !== 'ready response', bot);
  const shown = { stdout: JSON.stringify([pull(commit)]) };
  gh.answers('open', '', {
    stdout: JSON.stringify(pull(kind === 'head late, main moved' ? parent : commit)),
    then: kind === 'head late, main moved' ? { [keyOf('pulls', 'deliver/' + base)]: shown } : {},
  });
  const run = {
    id: 123,
    run_attempt: 2,
    head_branch: 'main',
    head_sha: destination,
    path: '.github/workflows/loop-stage.yml',
    status: 'in_progress',
    event: 'workflow_run',
  };
  const stale = JSON.stringify({ ...run, run_attempt: 3 });
  const answering = { stdout: JSON.stringify(run) };
  // The servers of GitHub fail for the second question, the one of the publication.
  const failing = { exit: 1, stdout: '{"status":"502"}', then: { [keyOf('run', '123')]: answering } };
  gh.answers('run', '123', {
    stdout: kind === 'stale run' ? stale : answering.stdout,
    then:
      kind === 'partial rerun'
        ? { [keyOf('run', '123')]: { stdout: stale } }
        : kind === 'Build jobs unread at the end'
          ? { [keyOf('run', '123')]: failing }
          : {},
  });
  const job = {
    name: 'loop / build',
    id: 1,
    run_id: run.id,
    run_attempt: run.run_attempt,
    head_sha: run.head_sha,
    status: 'completed',
    runner_name: 'runner',
    conclusion: 'success',
  };
  const listing = (conclusion: string) =>
    JSON.stringify([{ total_count: 1, jobs: [{ ...job, conclusion }] }]);
  const green = listing('success');
  const cancelled = listing('cancelled');
  gh.answers('attempt', '123/2', {
    stdout: kind === 'stale Build' ? cancelled : green,
    then: kind === 'changed Build' ? { [keyOf('attempt', '123/2')]: { stdout: cancelled } } : {},
  });
  if (['no Linux runner', 'no macOS runner', 'cancelled trial'].includes(kind)) {
    const file = gh.prefix[1];
    assert.ok(file);
    const reply = JSON.parse(readFileSync(file, 'utf8'))[keyOf('attempt', '42/1')];
    const pages = JSON.parse(reply.stdout);
    const name = kind === 'no macOS runner' ? 'gate / gate-macos' : 'gate / gate-linux';
    const job = pages[0].jobs.find((found: { name: string }) => found.name === name);
    Object.assign(job, { runner_name: null, steps: [], conclusion: 'cancelled' });
    gh.answers('annotations', String(job.id), { stdout: kind === 'cancelled trial' ? '[]' : NO_MACHINE });
    // Once read, a person has started a second attempt, which found a machine.
    const second = { id: 42, head_sha: commit, status: 'completed', run_attempt: 2 };
    gh.answers('attempt', '42/1', {
      stdout: JSON.stringify(pages),
      then: {
        [keyOf('run', '42')]: { stdout: JSON.stringify(second) },
        [keyOf('attempt', '42/2')]: { stdout: reply.stdout },
      },
    });
  }
  const pending = { 'macOS still queued': 'gate / gate-macos', 'Linux still running': 'gate / gate-linux' }[
    kind
  ];
  if (pending) {
    const file = gh.prefix[1];
    assert.ok(file);
    const done = JSON.parse(readFileSync(file, 'utf8'))[keyOf('jobs', '42')];
    const reply = JSON.parse(done.stdout);
    const job = reply.jobs.find((found: { name: string }) => found.name === pending);
    Object.assign(job, { runner_name: null, steps: [], conclusion: null });
    gh.answers('jobs', '42', {
      stdout: JSON.stringify(reply),
      then: { [keyOf('jobs', '42')]: { stdout: done.stdout } },
    });
  }
  if (kind === 'red trial CI') gh.hasRun(commit, { id: 42, completed: true, jobs: [] });
  const trial = 'sentinel/gate-1a-' + commit + '-' + base;
  if (kind === 'occupied trial' || kind === 'trial of the job before')
    git.git(
      git.work,
      'push',
      '--quiet',
      git.bare,
      (kind === 'occupied trial' ? parent : commit) + ':refs/heads/' + trial,
    );
  const listed = {
    stdout: JSON.stringify({
      workflow_runs: [
        {
          id: 42,
          name: target.requires.ci.workflow,
          head_sha: commit,
          event: 'push',
          head_branch: trial,
          status: pending ? 'in_progress' : 'completed',
        },
      ],
    }),
  };
  // The run is missing at the first two questions, where the branch is asked for.
  const missing2 = { stdout: '{"workflow_runs":[]}', then: { [keyOf('runs', commit)]: listed } };
  const missing1 = { ...missing2, then: { [keyOf('runs', commit)]: missing2 } };
  gh.answers('runs', commit, noRunYet ? missing1 : listed);
  const seen = { stdout: JSON.stringify([{ ref: 'refs/heads/' + trial, object: { sha: commit } }]) };
  const unread = { exit: 1, stdout: '{"status":"502"}', then: { [keyOf('refs', trial)]: seen } };
  const late = { ...unread, exit: 0, stdout: '[]' };
  gh.answers(
    'refs',
    trial,
    { 'no run yet, GitHub silent': unread, 'no run yet, branch late': late }[kind] ?? seen,
  );
  const hash = kind === 'other build' ? parent : commit;
  const execution = kind === 'other start' ? commit : start;
  const deps = commandDependencies(c, '', 'launcher');
  Object.assign(deps.env, {
    DELIVERY_UNTIL: effect === 'waited' ? 'ci' : 'end',
    GH_TOKEN: 'application',
    GITHUB_TOKEN: 'actions',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2',
    STAGE_ATTEMPT: '1',
    BUILD_RESULT: 'success',
    BUILD_SHA: hash,
    BASE_SHA: destination,
    GITHUB_SHA: destination,
    STEP_HEAD_SHA: stepHead,
    EXECUTION_SHA: execution,
    STEP: base,
    GITHUB_REPOSITORY: REPO,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_run',
    GITHUB_WORKFLOW_REF: REPO + '/.github/workflows/loop-stage.yml@refs/heads/main',
  });
  assert.ok(c.record.admission_sha256);
  const code = await runHostedDelivery(deps, {
    build: { step: base, start },
    admission: {
      step: 'step',
      worktree: git.work,
      approved_sha256: kind === 'other approved SHA' ? 'a'.repeat(64) : c.record.admission_sha256,
    },
    result: { step: 'step', parent: kind === 'other parent' ? commit : parent, commit: hash },
  });
  const published = effect === 'published';
  assert.equal(code, published || effect === 'waited' ? 0 : 1, kind + ': ' + c.stdout + c.stderr);
  if (kind === 'previous failed trial')
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/' + previous).trim(), reverted);
  const remote = git
    .git(git.bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
    .trim()
    .split('\n');
  assert.deepEqual(
    remote.filter(
      (name) => name !== 'step/' + base && !(kind === 'previous failed trial' && name === previous),
    ),
    published
      ? ['deliver/' + base, 'main']
      : effect === 'stopped'
        ? ['deliver/' + base, 'main', trial]
        : effect === 'trial' || effect === 'waited'
          ? ['main', trial]
          : ['main'],
  );
  assert.equal(gh.created().length, published || kind === 'ready response' ? 1 : 0);
  if (kind === 'ready response') {
    assert.equal(JSON.parse(c.stdout).reason, 'la forge ne confirme pas le brouillon demandé');
    assert.equal(JSON.parse(c.stdout).pullRequest, undefined);
  }
  if (kind === 'occupied work branch') {
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/deliver/step').trim(), parent);
    assert.equal(JSON.parse(c.stdout).reason, 'push refusé');
  }
  assert.equal(
    gh.asked().some((call) => call.includes('rerun-failed-jobs')),
    false,
  );
  if (['no admission', 'broken configuration'].includes(kind))
    assert.equal(c.stderr, 'BUILD_DELIVERY_CONTEXT_INVALID\n');
  if (['broken launcher', 'operator target', 'no CI'].includes(kind))
    assert.equal(c.stderr, 'BUILD_DELIVERY_TARGET_INVALID\n');
  const moved = MOVED[kind];
  if (moved) assert.ok(c.stderr.endsWith(`\nBUILD_DELIVERY_${moved}_MOVED\n`), c.stderr);
  if (kind === 'an append-only file rewritten')
    assert.equal(JSON.parse(c.stdout).reason, "un fichier en ajout seul a changé ailleurs qu'à sa fin");
  if (kind === 'Linux still running' || kind === 'no Linux runner')
    assert.deepEqual(JSON.parse(c.stdout).ci, { run: 42, attempts: 1, polls: 2 });
  if (noRunYet) {
    assert.deepEqual(JSON.parse(c.stdout).ci, { run: 42, attempts: 1, polls: 3 });
    assert.ok(c.stderr.includes('\naucun run pour le moment\n'));
    assert.equal(c.stderr.includes("la forge n'a pas répondu"), kind === 'no run yet, GitHub silent');
  }
  assert.equal(
    c.stderr.includes("le dépôt distant n'a pas répondu"),
    ['git silent at the end', 'Build jobs unread at the end'].includes(kind),
  );
  if (effect === 'waited') assert.equal(JSON.parse(c.stdout).outcome, 'ready');
  if (kind === 'occupied trial') {
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/' + trial).trim(), parent);
    assert.equal(JSON.parse(c.stdout).reason, "push de la branche d'essai refusé");
  }
  if (kind === 'revert during CI')
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/step/step').trim(), reverted);
  if (kind === 'moved main during CI' || kind === 'head late, main moved')
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/main').trim(), commit);
  if (kind === 'cancelled trial') assert.equal(JSON.parse(c.stdout).reason, 'CI arrêtée sans verdict');
  if (kind === 'missing receipt') assert.match(c.stdout, /reçu d'admission absent/);
  if (kind === 'stale run') assert.ok(c.stderr.endsWith('\nBUILD_DELIVERY_REFUSED\n'), c.stderr);
  if (kind === 'operator target') assert.deepEqual(gh.asked(), []);
  if (kind === 'green jobs') assert.ok(c.stdout.endsWith('\n'));
  // Only the endpoint selects the credential. The PR body links to the Actions attempt.
  const expected = gh
    .asked()
    .map((request) =>
      request.startsWith(`api repos/${REPO}/actions/`) ||
      request.startsWith(`api --paginate --slurp repos/${REPO}/actions/`) ||
      request.startsWith(`api --paginate --slurp repos/${REPO}/check-runs/`) ||
      request === `api ${keyOf('refs', trial)}`
        ? 'GITHUB_TOKEN PATH'
        : 'GH_TOKEN PATH',
    );
  assert.deepEqual(gh.environments(), expected);
  if (published) {
    const argv = gh.createdArguments();
    assert.deepEqual(
      argv.filter((field) => field.startsWith('draft=')),
      ['draft=true'],
    );
    assert.equal(argv[argv.indexOf('draft=true') - 1], '-F');
    const body = argv.find((field) => field.startsWith('body='));
    assert.ok(body);
    assert.ok(body.includes('https://github.com/cdeust/architect-os/actions/runs/123/attempts/1)'));
    assert.ok(argv.includes('title=' + target.pullRequestTitle.replace('${name}', base)), argv.join('\n'));
    // The files of the destination are not in the change of one pass; they are in the one of its Build.
    assert.equal(body.includes('p0.txt'), series);
    // The accepted pages stay in the folder of the Step, whichever pass is delivered.
    assert.ok(body.includes(`/commits/${start}/steps/_review/${base})`), body);
    assert.ok(body.includes("Architect OS requested a draft for the owner's decision"));
    assert.ok(body.includes('- Step review does not establish a pull request review or owner approval.'));
    assert.ok(!body.includes("operator's machine"));
    assert.ok(!body.includes("operator's host"));
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/deliver/' + base).trim(), commit);
    // The jobs of the Build are checked where the delivery starts and where it publishes; its waits read branches alone.
    assert.equal(gh.asked().filter((call) => call.includes('/runs/123/attempts/2/jobs?')).length, 2);
    assert.equal(JSON.parse(c.stdout).gate, 'trial');
    assert.equal(JSON.parse(c.stdout).base, destination);
  }
});

Then('every hosted publication binding is required', function () {
  const commit = '1'.repeat(40),
    parent = '2'.repeat(40),
    base = '0123456789abcdef'.repeat(2) + 'abcdef09';
  // The second pass of a Build: its first one started two commits before.
  const start = '3'.repeat(40);
  const restored = {
    build: { step: 'step', start },
    admission: { step: 'step-p2', worktree: '/synthetic', approved_sha256: 'a'.repeat(64) },
    result: { step: 'step-p2', commit, parent },
  };
  const target: Target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8'));
  const attempt = (given: Record<string, string | undefined>, from: RestoredBuild) =>
    buildAttempt(given, from, target);
  const env = {
    DELIVERY_UNTIL: 'end',
    GH_TOKEN: 'app',
    GITHUB_TOKEN: 'actions',
    GITHUB_RUN_ID: '109',
    GITHUB_RUN_ATTEMPT: '3',
    STAGE_ATTEMPT: '2',
    BUILD_RESULT: 'success',
    BUILD_SHA: commit,
    BASE_SHA: base,
    GITHUB_SHA: base,
    STEP_HEAD_SHA: parent,
    EXECUTION_SHA: start,
    STEP: 'step',
    GITHUB_REPOSITORY: REPO,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_run',
    GITHUB_WORKFLOW_REF: REPO + '/.github/workflows/loop-stage.yml@refs/heads/main',
  };
  assert.deepEqual(attempt(env, restored), {
    stage: { run: 109, attempt: 3, commit: base, branch: 'main' },
    hash: commit,
    delivery: {
      name: 'step-p2',
      until: 'end',
      hosted: { run: 109, attempt: 2, step: 'step', start },
    },
    branch: 'step/step',
    head: parent,
  });
  assert.equal(attempt({ ...env, STAGE_ATTEMPT: '3' }, restored).delivery.hosted.attempt, 3);
  const direct = { ...restored, admission: { ...restored.admission, provider: 'openai' as const } };
  const selected = { ...env, AOS_STAGE_PROVIDER: 'openai' };
  assert.equal(attempt(selected, direct).stage.provider, 'openai');
  assert.throws(() => attempt(selected, restored));
  assert.throws(() => attempt(env, direct));
  assert.throws(() => attempt({ ...env, AOS_STAGE_PROVIDER: 'google' }, restored));
  assert.equal(attempt({ ...env, AOS_STAGE_PROVIDER: 'anthropic' }, restored).stage.provider, undefined);
  for (const name of Object.keys(env)) {
    assert.throws(() => attempt({ ...env, [name]: undefined }, restored), name);
  }
  for (const change of [
    { DELIVERY_UNTIL: 'other' },
    { STAGE_ATTEMPT: '4' },
    { STAGE_ATTEMPT: '10' },
    { STAGE_ATTEMPT: '0' },
    { STAGE_ATTEMPT: '1.5' },
    { STAGE_ATTEMPT: 'first' },
    { EXECUTION_SHA: parent },
    { STEP_HEAD_SHA: 'missing' },
    { BASE_SHA: parent },
    { STEP: 'other' },
    { BUILD_RESULT: 'failure' },
    { GH_TOKEN: ' actions ' },
    { GITHUB_TOKEN: ' app ' },
    { GH_TOKEN: ' ' },
    { GITHUB_TOKEN: ' ' },
    { GITHUB_RUN_ID: '0' },
    { GITHUB_RUN_ID: '01' },
    { GITHUB_RUN_ID: '09' },
    { GITHUB_RUN_ID: '1a' },
    { GITHUB_RUN_ID: ' 1' },
    { GITHUB_RUN_ID: '9e1' },
    { GITHUB_RUN_ID: '1.0' },
    { GITHUB_RUN_ID: '9007199254740992' },
    ...['g'.repeat(40), '0'.repeat(39), 'f'.repeat(41), '!' + base, base + '!'].map((sha) => ({
      GITHUB_SHA: sha,
      BASE_SHA: sha,
    })),
  ])
    assert.throws(() => attempt({ ...env, ...change }, restored), JSON.stringify(change));
  assert.throws(() => attempt(env, { ...restored, admission: { ...restored.admission, step: 'other' } }));
  target.requires.identity = { app: 'delivery' };
  requireBuildTarget(target, REPO);
  const requires = target.requires;
  assert.ok(requires.ci !== 'none');
  const ci = requires.ci;
  for (const bad of [
    { ...target, repository: 'other/name' },
    { ...target, destination: 'other' },
    { ...target, remote: 'fork' },
    { ...target, requires: { ...requires, identity: 'operator' as const } },
    { ...target, requires: { ...requires, ci: 'none' as const } },
    { ...target, requires: { ...requires, ci: { ...ci, workflow: 'different' } } },
  ])
    assert.throws(() => requireBuildTarget(bad, REPO), { message: 'BUILD_DELIVERY_TARGET_INVALID' });
});

Then('the forge attests only the completed Build naming this run, attempt and launcher commit', function () {
  const gh = ghForge(this);
  const run = {
    id: 123,
    run_attempt: 2,
    head_branch: 'main',
    head_sha: 'a'.repeat(40),
    path: '.github/workflows/loop-stage.yml',
    status: 'in_progress',
    event: 'workflow_run',
  };
  const stage = { run: 123, attempt: 2, commit: run.head_sha, branch: 'main' };
  const verify = () => gh.forge.verifyBuildJobs(stage);
  const jobs = ['loop / build', 'another job'].map((name, i) => ({
    name,
    ...(i === 0
      ? { run_id: run.id, run_attempt: run.run_attempt, head_sha: run.head_sha, status: 'completed' }
      : { status: 'in_progress' }),
    id: i + 1,
    runner_name: 'runner',
    conclusion: 'success',
  }));
  const answer = (rows: unknown[]) =>
    gh.answers('attempt', '123/2', { stdout: JSON.stringify([{ total_count: rows.length, jobs: rows }]) });
  answer(jobs);
  for (const field of Object.keys(run)) {
    gh.answers('run', '123', { stdout: JSON.stringify({ ...run, [field]: undefined }) });
    assert.throws(verify, { message: 'the forge did not answer: run' });
  }
  gh.answers('run', '123', { stdout: JSON.stringify(run) });
  assert.doesNotThrow(verify);
  const verifyOpenAI = () => gh.forge.verifyBuildJobs({ ...stage, provider: 'openai' });
  const openai = { ...jobs[0], id: 8, name: 'loop / build openai' };
  const inactive = { ...jobs[0], runner_name: null, conclusion: 'skipped' };
  const active = [openai, jobs[1]!];
  const error = { message: 'the forge did not answer: jobs' };
  assert.throws(verifyOpenAI, error);
  answer([...jobs, { ...openai, conclusion: 'skipped' }]);
  assert.doesNotThrow(verify);
  assert.throws(verifyOpenAI, error);
  answer([...jobs, openai]);
  assert.throws(verify, error);
  assert.throws(verifyOpenAI, error);
  answer([...active, inactive]);
  assert.doesNotThrow(verifyOpenAI);
  assert.throws(verify, error);
  for (const rows of [
    active,
    [...active, inactive, { ...inactive, id: 9 }],
    [...active, { ...inactive, run_attempt: 1 }],
    [...active, { ...inactive, status: 'in_progress' }],
    [...active, { ...inactive, conclusion: 'failure' }],
    [...active, { ...inactive, head_sha: 'f'.repeat(40) }],
    [...active, { ...inactive, run_id: 124 }],
    [inactive, { ...openai, run_attempt: 1 }],
    [inactive],
  ]) {
    answer(rows);
    assert.throws(verifyOpenAI, error);
  }
  const [build, ...others] = jobs;
  for (const rows of [
    others,
    [...jobs, { ...build, id: 99 }],
    ...[
      { conclusion: 'failure' },
      { conclusion: null },
      { run_id: 124 },
      { run_attempt: 1 },
      { head_sha: 'b'.repeat(40) },
      { status: 'in_progress' },
      ...['run_id', 'run_attempt', 'head_sha', 'status'].map((key) => ({ [key]: undefined })),
    ].map((change) => [{ ...build, ...change }, ...others]),
  ]) {
    answer(rows);
    assert.throws(verify, error);
  }
});

const FOREIGN = 'someone/snakes';

/** The description of a repository the launcher does not own: its branch, its CI and its application are its own. */
function foreignTarget(): Target {
  const own: Target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8'));
  const requires = {
    ...own.requires,
    gate: 'none' as const,
    ci: { workflow: 'Tests', jobs: ['test'] },
    identity: { app: 'theirs' },
  };
  return { ...own, repository: FOREIGN, destination: 'aos', appendOnly: [], requires };
}

Then('a Build of another repository is bound to the branch and the workflow of that repository', function () {
  const target = foreignTarget();
  const [commit, parent, base] = ['1', '2', '4'].map((digit) => digit.repeat(40)) as [string, string, string];
  const restored = {
    build: { step: 'step', start: parent },
    admission: { step: 'step', worktree: '/synthetic', approved_sha256: 'a'.repeat(64) },
    result: { step: 'step', commit, parent },
  };
  const env = {
    DELIVERY_UNTIL: 'ci',
    GH_TOKEN: 'app',
    GITHUB_TOKEN: 'actions',
    GITHUB_RUN_ID: '109',
    GITHUB_RUN_ATTEMPT: '1',
    STAGE_ATTEMPT: '1',
    BUILD_RESULT: 'success',
    BUILD_SHA: commit,
    BASE_SHA: base,
    GITHUB_SHA: base,
    STEP_HEAD_SHA: parent,
    EXECUTION_SHA: parent,
    STEP: 'step',
    GITHUB_REPOSITORY: FOREIGN,
    GITHUB_REF: 'refs/heads/aos',
    GITHUB_EVENT_NAME: 'workflow_run',
    GITHUB_WORKFLOW_REF: FOREIGN + '/.github/workflows/loop-stage.yml@refs/heads/aos',
  };
  assert.deepEqual(buildAttempt(env, restored, target).stage, {
    run: 109,
    attempt: 1,
    commit: base,
    branch: 'aos',
  });
  for (const change of [
    { GITHUB_REPOSITORY: REPO },
    { GITHUB_REF: 'refs/heads/main' },
    { GITHUB_WORKFLOW_REF: REPO + '/.github/workflows/loop-stage.yml@refs/heads/aos' },
    { GITHUB_WORKFLOW_REF: FOREIGN + '/.github/workflows/loop-stage.yml@refs/heads/main' },
    { GITHUB_WORKFLOW_REF: FOREIGN + '/.github/workflows/loop-entry.yml@refs/heads/aos' },
  ])
    assert.throws(() => buildAttempt({ ...env, ...change }, restored, target), JSON.stringify(change));
  requireBuildTarget(target, FOREIGN);
  for (const bad of [
    { ...target, remote: 'fork' },
    { ...target, requires: { ...target.requires, identity: 'operator' as const } },
    { ...target, requires: { ...target.requires, ci: 'none' as const } },
  ])
    assert.throws(() => requireBuildTarget(bad, FOREIGN), { message: 'BUILD_DELIVERY_TARGET_INVALID' });
  assert.throws(() => requireBuildTarget(target, REPO), { message: 'BUILD_DELIVERY_TARGET_INVALID' });
});

Then('the forge of another repository attests the Build under the job that calls the launcher', function () {
  const gh = ghForge(this, 'Tests', { repository: FOREIGN, destination: 'aos' });
  const stage = { run: 123, attempt: 1, commit: 'a'.repeat(40), branch: 'aos' };
  const run = {
    id: 123,
    run_attempt: 1,
    head_branch: 'aos',
    head_sha: stage.commit,
    path: '.github/workflows/loop-stage.yml',
    status: 'in_progress',
    event: 'workflow_run',
  };
  const job = (name: string, id: number) => ({
    name,
    id,
    run_id: 123,
    run_attempt: 1,
    head_sha: stage.commit,
    status: 'completed',
    conclusion: 'success',
    runner_name: 'runner',
  });
  const answer = (...rows: object[]) =>
    gh.answers('attempt', '123/1', { stdout: JSON.stringify([{ total_count: rows.length, jobs: rows }]) });
  const verify = () => gh.forge.verifyBuildJobs(stage);
  gh.answers('run', '123', { stdout: JSON.stringify(run) });
  answer(job('loop / loop / build', 1));
  assert.equal(verify(), undefined);
  const jobs = { message: 'the forge did not answer: jobs' };
  // The name a job has in the launcher's own repository is the one of a job the target wrote itself.
  answer(job('loop / build', 1));
  assert.throws(verify, jobs);
  answer(job('loop / loop / build', 1), job('loop / loop / build openai', 2));
  assert.throws(verify, jobs);
  answer(job('loop / loop / build', 1));
  gh.answers('run', '123', { stdout: JSON.stringify({ ...run, head_branch: 'main' }) });
  assert.throws(verify, { message: 'the forge did not answer: run' });
});

/**
 * The delivery reads the receipt of the admission before the forge: one it refuses is absent, and one it takes is then
 * compared with the target, whose branch the receipt of this fixture does not name.
 */
Then(
  'the delivery of a Build of another repository, whose receipt names {string}, stops for {string}',
  async function (named: string, reason: string) {
    const c = commandOf(this);
    const { git } = c;
    const text = JSON.stringify(foreignTarget());
    const places: Record<string, string> = {
      'the description beside the launcher': join(c.home, 'target.json'),
      'the description of the launcher': join(realpathSync(c.launcher), LAUNCHER_TARGET),
    };
    for (const path of Object.values(places)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    rebindReceiptTarget(c, realpathSync(places[named]!), Buffer.from(text), FOREIGN);
    const [commit, parent] = [git.hashOf('h1'), git.hashOf('p0')];
    const deps = commandDependencies(c, '', 'launcher');
    Object.assign(deps.env, {
      RUNNER_TEMP: c.home,
      DELIVERY_UNTIL: 'end',
      GH_TOKEN: 'application',
      GITHUB_TOKEN: 'actions',
      GITHUB_RUN_ID: '123',
      GITHUB_RUN_ATTEMPT: '1',
      STAGE_ATTEMPT: '1',
      BUILD_RESULT: 'success',
      BUILD_SHA: commit,
      BASE_SHA: parent,
      GITHUB_SHA: parent,
      STEP_HEAD_SHA: parent,
      EXECUTION_SHA: parent,
      STEP: 'step',
      GITHUB_REPOSITORY: FOREIGN,
      GITHUB_REF: 'refs/heads/aos',
      GITHUB_EVENT_NAME: 'workflow_run',
      GITHUB_WORKFLOW_REF: FOREIGN + '/.github/workflows/loop-stage.yml@refs/heads/aos',
    });
    const code = await runHostedDelivery(deps, {
      build: { step: 'step', start: parent },
      admission: { step: 'step', worktree: git.work, approved_sha256: c.record.admission_sha256! },
      result: { step: 'step', parent, commit },
    });
    assert.equal(code, 1);
    assert.equal((JSON.parse(c.stdout) as { reason: string }).reason, reason, c.stderr);
  },
);
