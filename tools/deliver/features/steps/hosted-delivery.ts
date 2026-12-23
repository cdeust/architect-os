import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAttempt, refuseReplay, requireBuildTarget } from '../../src/infrastructure/hosted-delivery.js';
import type { Target } from '../../src/domain/target.js';
import { runHostedDelivery } from '../../src/main.js';
import { commandOf, commandDependencies, commitTarget, rebindReceiptTarget } from './command.js';
import { ghForge, keyOf, pullText, REPO } from './gh-fixture.js';
import { Then } from './support.js';
import { COMMITTED_TARGET } from './target.js';

const bot = 'delivery[bot]';

Then('hosted delivery with {string} leaves {string}', async function (kind: string, effect: string) {
  const c = commandOf(this);
  const { git, gh } = c;
  const target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8'));
  target.requires.identity = kind === 'operator target' ? 'operator' : { app: 'delivery' };
  if (kind === 'changed requirement') target.requires.gate = { command: ['never'] };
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
  if (kind === 'occupied work branch')
    git.git(git.work, 'push', '--quiet', git.bare, parent + ':refs/heads/deliver/step');
  if (kind === 'previous failed trial')
    git.git(git.work, 'push', '--quiet', git.bare, reverted + ':refs/heads/' + previous);
  // The passes of a Build have the name of its first one in their branches, whichever is accepted.
  const series = kind === 'accepted after a refused pass';
  const base = series ? 'first' : 'step';
  git.git(
    git.work,
    'push',
    '--quiet',
    git.bare,
    (kind === 'reverted step' ? reverted : stepHead) + ':refs/heads/step/' + base,
  );
  const destination = git.git(c.launcher, 'rev-parse', 'HEAD').trim();
  const from = (tree: string, ...parents: string[]) =>
    git
      .git(c.launcher, 'commit-tree', tree, ...parents.flatMap((sha) => ['-p', sha]), '-m', 'Another merge')
      .trim();
  // What others merged since the Build started; and a history that lost the commit of the launcher.
  const forward = from(destination + '^{tree}', destination);
  const live = kind === 'moved main' ? forward : kind === 'rewritten main' ? parent : destination;
  git.git(c.launcher, 'push', '--quiet', '--force', git.bare, live + ':refs/heads/main');
  // Where the refused pass before the accepted one started, before the files of the destination.
  const start = series ? from(git.git(git.work, 'mktree').trim()) : parent;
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
  const moved = {
    'revert during CI': ['step/step', reverted],
    'moved main during CI': ['main', forward],
    'rewritten main during CI': ['main', commit],
    'main removed during CI': ['main', ''],
  }[kind];
  // A branch of the launcher answers to no name of the remote, whatever it is called.
  if (kind === 'main removed during CI') git.git(c.launcher, 'branch', '--quiet', 'undefined', forward);
  if (moved) {
    const [branch, newHead] = moved;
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
  gh.setIdentity(kind === 'wrong application' ? 'other[bot]' : bot);
  gh.hasBranch('deliver/' + base, commit);
  gh.answers('open', '', {
    stdout: JSON.stringify(pullText(1, 'deliver/' + base, commit, kind !== 'ready response', bot)),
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
  gh.answers('run', '123', {
    stdout: kind === 'stale run' ? stale : JSON.stringify(run),
    then: kind === 'partial rerun' ? { [keyOf('run', '123')]: { stdout: stale } } : {},
  });
  const jobs = ['loop / build', 'loop / deliver build / gate'].map((name, i) => ({
    name,
    id: i + 1,
    run_id: run.id,
    run_attempt: run.run_attempt,
    head_sha: run.head_sha,
    status: 'completed',
    runner_name: 'runner',
    conclusion: 'success',
  }));
  const green = JSON.stringify([{ total_count: jobs.length, jobs }]);
  const missing = JSON.stringify([{ total_count: 1, jobs: [jobs[0]] }]);
  gh.answers('attempt', '123/2', {
    stdout: kind === 'stale gate' ? missing : green,
    then: kind === 'changed gate' ? { [keyOf('attempt', '123/2')]: { stdout: missing } } : {},
  });
  if (kind === 'runner unavailable') {
    const file = gh.prefix[1];
    assert.ok(file);
    const reply = JSON.parse(readFileSync(file, 'utf8'))[keyOf('attempt', '42/1')];
    const pages = JSON.parse(reply.stdout);
    const mac = pages[0].jobs.find((job: { name: string }) => job.name === 'gate / gate-macos');
    Object.assign(mac, { runner_name: null, steps: [], conclusion: 'failure' });
    gh.answers('attempt', '42/1', { stdout: JSON.stringify(pages) });
  }
  if (kind === 'red trial CI') gh.hasRun(commit, { id: 42, completed: true, jobs: [] });
  const trial = 'sentinel/gate-1a-' + commit + '-' + base;
  if (['occupied trial', 'publisher run again', 'publisher run again, another trial'].includes(kind))
    git.git(
      git.work,
      'push',
      '--quiet',
      git.bare,
      (kind === 'publisher run again, another trial' ? reverted : commit) + ':refs/heads/' + trial,
    );
  const trialRun = {
    id: 42,
    name: target.requires.ci.workflow,
    head_sha: commit,
    event: 'push',
    head_branch: trial,
    status: 'completed',
  };
  gh.answers('runs', `${commit} ${trial}`, { stdout: JSON.stringify([{ workflow_runs: [trialRun] }]) });
  const hash = kind === 'other build' ? parent : commit;
  const execution = kind === 'other start' ? commit : start;
  const again = kind.startsWith('publisher run again');
  const deps = commandDependencies(c, '', 'launcher');
  Object.assign(deps.env, {
    GH_TOKEN: 'application',
    GITHUB_TOKEN: 'actions',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2',
    BUILD_ATTEMPT: again ? '1' : kind === 'later build' ? '3' : '2',
    BUILD_RESULT: 'success',
    GATE_RESULT: 'success',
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
  assert.equal(code, published ? 0 : 1, kind + ': ' + c.stdout + c.stderr);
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
        : effect === 'trial'
          ? [...(kind === 'main removed during CI' ? [] : ['main']), trial]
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
  if (kind === 'broken launcher') assert.equal(c.stderr, 'BUILD_DELIVERY_TARGET_INVALID\n');
  if (kind === 'runner unavailable') assert.match(c.stderr, /BUILD_DELIVERY_REFUSED/);
  if (kind === 'revert during CI')
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/step/step').trim(), reverted);
  if (moved?.[0] === 'main' && moved[1])
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/main').trim(), moved[1]);
  if (kind === 'missing receipt') assert.match(c.stdout, /reçu d'admission absent/);
  if (kind === 'stale run') assert.match(c.stderr, /BUILD_DELIVERY_REFUSED/);
  if (kind === 'operator target') assert.deepEqual(gh.asked(), []);
  if (kind === 'green jobs') assert.ok(c.stdout.endsWith('\n'));
  // Only the endpoint selects the credential. The PR body links to the Actions attempt.
  const expected = gh
    .asked()
    .map((request) =>
      request.startsWith(`api repos/${REPO}/actions/`) ||
      request.startsWith(`api --paginate --slurp repos/${REPO}/actions/`)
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
    // The attempt that built it, not the one that publishes it again.
    const built = again ? 1 : 2;
    assert.ok(body.includes('https://github.com/cdeust/architect-os/actions/runs/123/attempts/' + built));
    assert.ok(argv.includes('title=' + target.pullRequestTitle.replace('${name}', base)), argv.join('\n'));
    // The files of the destination are not in the change of one pass; they are in the one of its Build.
    assert.equal(body.includes('p0.txt'), series);
    assert.ok(body.includes("Architect OS requested a draft for the owner's decision"));
    assert.ok(body.includes('- Step review does not establish a pull request review or owner approval.'));
    assert.ok(!body.includes("operator's machine"));
    assert.ok(!body.includes("operator's host"));
    assert.equal(git.git(git.bare, 'rev-parse', 'refs/heads/deliver/' + base).trim(), commit);
    assert.equal(gh.asked().filter((call) => call.includes('/attempts/2/jobs?')).length, 2);
    assert.equal(JSON.parse(c.stdout).gate, 'reused');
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
  const env = {
    GH_TOKEN: 'app',
    GITHUB_TOKEN: 'actions',
    GITHUB_RUN_ID: '109',
    GITHUB_RUN_ATTEMPT: '2',
    BUILD_ATTEMPT: '2',
    BUILD_RESULT: 'success',
    GATE_RESULT: 'success',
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
  const attempt = (built: number, again: boolean) => ({
    run: 109,
    attempt: 2,
    hash: commit,
    destination: base,
    delivery: {
      name: 'step-p2',
      until: 'end',
      hosted: { run: 109, attempt: built, step: 'step', start, again },
    },
    branch: 'step/step',
    head: parent,
  });
  assert.deepEqual(buildAttempt(env, restored), attempt(2, false));
  // A later attempt publishes what an earlier one built.
  assert.deepEqual(buildAttempt({ ...env, BUILD_ATTEMPT: '1' }, restored), attempt(1, true));
  for (const name of Object.keys(env)) {
    assert.throws(() => buildAttempt({ ...env, [name]: undefined }, restored), name);
  }
  for (const change of [
    { BUILD_ATTEMPT: '3' },
    { BUILD_ATTEMPT: '0' },
    { EXECUTION_SHA: parent },
    { STEP_HEAD_SHA: 'missing' },
    { BASE_SHA: parent },
    { STEP: 'other' },
    { GATE_RESULT: 'skipped' },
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
    assert.throws(() => buildAttempt({ ...env, ...change }, restored), JSON.stringify(change));
  assert.throws(() =>
    buildAttempt(env, { ...restored, admission: { ...restored.admission, step: 'other' } }),
  );
  assert.throws(refuseReplay, { message: 'BUILD_DELIVERY_REPLAY_FORBIDDEN' });
  const target: Target = JSON.parse(readFileSync(COMMITTED_TARGET, 'utf8'));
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
    { ...target, requires: { ...requires, gate: 'none' as const } },
    { ...target, requires: { ...requires, ci: 'none' as const } },
    { ...target, requires: { ...requires, ci: { ...ci, workflow: 'different' } } },
  ])
    assert.throws(() => requireBuildTarget(bad, REPO), { message: 'BUILD_DELIVERY_TARGET_INVALID' });
});

Then(
  'the forge attests only the two completed jobs naming this run, attempt and launcher commit',
  function () {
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
    const verify = () => gh.forge.verifyBuildJobs(123, 2, run.head_sha);
    const jobs = ['loop / build', 'loop / deliver build / gate', 'another job'].map((name, i) => ({
      name,
      ...(i < 2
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
    for (const index of [0, 1]) {
      for (const rows of [
        jobs.filter((_job, i) => i !== index),
        [...jobs, { ...jobs[index], id: 99 }],
        jobs.map((job, i) => (i === index ? { ...job, conclusion: 'failure' } : job)),
        jobs.map((job, i) => (i === index ? { ...job, conclusion: null } : job)),
        ...[
          { run_id: 124 },
          { run_attempt: 1 },
          { head_sha: 'b'.repeat(40) },
          { status: 'in_progress' },
          ...['run_id', 'run_attempt', 'head_sha', 'status'].map((key) => ({ [key]: undefined })),
        ].map((change) => jobs.map((job, i) => (i === index ? { ...job, ...change } : job))),
      ]) {
        answer(rows);
        assert.throws(verify, { message: 'the forge did not answer: jobs' });
      }
    }
  },
);
