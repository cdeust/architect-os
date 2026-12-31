import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { parse } from 'yaml';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOREIGN, FOREIGN_APP, FOREIGN_BRANCH } from '../support/foreign-target.js';
import { ROOT, Then } from './helpers.js';

const ready =
  '# Intent: Keep a verified commit\nAuthor: Fixture\nStatus: ready\n\n## Problem\nA step can be repeated.\n\n## Proposed outcome\nKeep the same SHA.\n\n## Affected users and systems\nEngineers.\n\n## Constraints\nLow.\n';

Then('a hosted intent with {string} leaves {string} on the Git remote', (trial: string, result: string) => {
  const letters = { 'long name': 27, 'name too long': 28 }[trial];
  const name = letters ? 'demo-' + 'a'.repeat(letters) : 'demo';
  const dir = mkdtempSync(join(tmpdir(), 'intent-remote-'));
  const origin = join(dir, 'origin.git');
  const repo = join(dir, 'checkout');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  try {
    mkdirSync(repo);
    git('init', '-q', '-b', 'main');
    git('init', '--bare', '-q', origin);
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    if (
      ['folded directory', 'occupied path', 'review alias', 'review occupied', 'review file'].includes(trial)
    ) {
      if (trial === 'review file') {
        mkdirSync(join(repo, 'steps'));
        writeFileSync(join(repo, 'steps', '_review'), 'keep');
      } else {
        const parent = trial.startsWith('review') ? 'steps/_review' : 'steps';
        const folded = trial === 'folded directory' || trial === 'review alias';
        const step = join(repo, parent, folded ? 'DEMO' : 'demo');
        mkdirSync(step, { recursive: true });
        writeFileSync(join(step, 'existing'), 'keep');
      }
      git('add', 'steps');
    }
    git('commit', '--allow-empty', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('push', '-q', origin, 'HEAD:refs/heads/main');
    if (['moved main', 'occupied step', 'occupied intent'].includes(trial)) {
      git('commit', '--allow-empty', '-qm', 'other');
      const branch =
        trial === 'moved main' ? 'main' : trial === 'occupied step' ? 'step/demo' : 'intent/demo';
      git('push', '-q', origin, 'HEAD:refs/heads/' + branch);
      git('checkout', '-q', '--detach', base);
    }
    if (trial === 'rejected push')
      writeFileSync(join(origin, 'hooks', 'update'), '#!/bin/sh\ntest "$1" != refs/heads/intent/demo\n', {
        mode: 0o700,
      });
    let intent = ready;
    if (trial === 'draft') intent = ready.replace('ready', 'draft');
    if (trial === 'above 64 KiB') intent += 'a'.repeat(65_536);
    const [kind = '', provider] = trial.split(' ');
    const grant = [
      'granted',
      'unproven',
      'paid',
      'expired',
      'wrong-idp',
      'wrong-svc',
      'missing-idp',
      'missing-svc',
    ].includes(kind);
    if (kind === 'provider' || kind === 'offline' || grant)
      intent = ready.replace('Status: ready', 'Status: ready\nProvider: ' + provider);
    // Exercise the job's actual entry. Only the local bare repository can be contacted.
    git('config', 'protocol.allow', 'never');
    git('config', 'protocol.file.allow', 'always');
    // The missing remote distinguishes early rejection from a refusal after the first Git query.
    const offline = kind === 'offline' || (grant && kind !== 'granted');
    const remote = offline ? join(dir, 'missing.git') : origin;
    git('config', 'url.' + remote + '.insteadOf', 'https://github.com/cdeust/architect-os');
    const event = join(dir, 'event.json');
    const output = join(dir, 'outputs');
    writeFileSync(
      event,
      JSON.stringify({
        inputs: {
          step: trial === 'invalid name' ? '../demo' : name,
          intent,
        },
      }),
    );
    const run = () => {
      writeFileSync(output, '');
      const admission = grant
        ? [
            '--experimental-test-module-mocks',
            '--disable-warning=ExperimentalWarning',
            '--import',
            new URL('../fixtures/planning-admission.mjs', import.meta.url).href,
          ]
        : [];
      return spawnSync(
        process.execPath,
        ['--import', import.meta.resolve('tsx'), ...admission, join(ROOT, 'scripts/prepare-intent.mjs')],
        {
          cwd: repo,
          encoding: 'utf8',
          env: {
            ...process.env,
            AOS_OPENAI_GRANT: '',
            GRANT_CASE: kind,
            // Only the parsed Intent can select the route, even with a conflicting job environment.
            AOS_STAGE_PROVIDER: provider === 'anthropic' ? 'openai' : 'anthropic',
            GITHUB_TOKEN: 'fixture',
            GITHUB_SHA: base,
            GITHUB_EVENT_PATH: event,
            GITHUB_OUTPUT: output,
          },
        },
      );
    };
    const refs = () => git('ls-remote', '--heads', origin);
    const before = refs();
    const answer = run();
    assert.equal(answer.stdout, kind === 'granted' || kind === 'unproven' ? 'checked policy\n' : '');
    if (result === 'unchanged') {
      assert.equal(refs(), before);
      assert.equal(answer.status, 1);
      const failures: Record<string, string> = {
        'provider openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'provider google': 'PROVIDER_RUNNER_UNAVAILABLE',
        'provider unknown': 'FIELD_VALUE_UNKNOWN',
        'offline openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'unproven openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'paid openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'expired openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'wrong-idp openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'wrong-svc openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'missing-idp openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'missing-svc openai': 'PROVIDER_RUNNER_UNAVAILABLE',
        'offline anthropic': 'GIT_FAILED',
        draft: 'FIELD_VALUE_NOT_ACCEPTED',
        'invalid name': 'REF_INVALID',
        'name too long': 'REF_INVALID',
        'occupied step': 'REF_OCCUPIED',
        'occupied intent': 'REF_OCCUPIED',
        'moved main': 'BASE_MOVED',
        'folded directory': 'PATH_OCCUPIED',
        'review occupied': 'PATH_OCCUPIED',
        'review file': 'PATH_OCCUPIED',
        'review alias': 'PATH_OCCUPIED',
        'occupied path': 'PATH_OCCUPIED',
        'rejected push': 'GIT_FAILED',
      };
      assert.equal(answer.stderr.trim(), 'INTENT_' + failures[trial]);
      assert.equal(readFileSync(output, 'utf8'), '');
    } else {
      assert.equal(answer.status, 0, answer.stderr);
      const head = git('ls-remote', '--heads', origin, 'refs/heads/intent/' + name).split('\t')[0]!;
      const expected = 'name=' + name + '\nhead=' + head + '\n';
      assert.equal(readFileSync(output, 'utf8'), expected);
      assert.equal(git('rev-parse', head + '^'), base);
      assert.equal(git('diff', '--name-status', base, head), 'A\tsteps/_review/' + name + '/intent.md');
      assert.equal(
        execFileSync('git', ['show', head + ':steps/_review/' + name + '/intent.md'], {
          cwd: repo,
          encoding: 'utf8',
        }),
        intent,
      );
      assert.deepEqual(
        refs().split('\n').sort(),
        [
          base + '\trefs/heads/main',
          base + '\trefs/heads/step/' + name,
          head + '\trefs/heads/intent/' + name,
        ].sort(),
      );
      if (trial === 'retry') {
        const second = run();
        assert.equal(second.status, 0, second.stderr);
        assert.equal(readFileSync(output, 'utf8'), expected);
      }
    }
    assert.equal(git('worktree', 'list', '--porcelain').split('worktree ').length, 2);
    assert.equal(git('status', '--porcelain'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const publishers = ['artifact', 'spec', 'intent', 'plan artifact', 'plan'] as const;
function publisher(operation: (typeof publishers)[number]) {
  return (trial: string, last: string, result: string) => {
    // The same job of another repository: its name, its default branch and its application are its own.
    const own = !trial.startsWith('foreign');
    const [repository, branch, application] = own
      ? ['cdeust/architect-os', 'main', 'aos-livraison-cdeust']
      : [FOREIGN, FOREIGN_BRANCH, FOREIGN_APP];
    const metadata = operation.endsWith('artifact');
    const kind = operation.startsWith('plan') ? 'plan' : operation === 'intent' ? 'intent' : 'spec';
    const generated = kind !== 'intent';
    const parent = 'c'.repeat(40);
    const workflow = parse(readFileSync(join(ROOT, '.github/workflows/stage-delivery.yml'), 'utf8'));
    const stub = readFileSync(join(ROOT, 'features/fixtures/intent-delivery.sh'), 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'intent-publication-'));
    try {
      const read = (name: string) =>
        existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '';
      const jq = execFileSync('/bin/sh', ['-c', 'command -v jq'], { encoding: 'utf8' }).trim();
      symlinkSync(jq, join(dir, 'jq'));
      const script = metadata ? workflow.jobs.prepare.steps[7].run : workflow.jobs.publish.steps[2].run;
      const run = spawnSync('/bin/bash', ['-ec', stub + '\n' + script], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: dir,
          CASE: trial,
          GITHUB_EVENT_NAME: generated ? 'workflow_run' : 'workflow_dispatch',
          BASE_SHA: generated ? 'd'.repeat(40) : 'a'.repeat(40),
          EXECUTION_SHA: generated ? (trial === 'invalid-execution' ? 'bad' : parent) : '',
          GITHUB_RUN_ID: '42',
          ARTIFACT_ID: trial === 'multiple' ? '7,9' : '7',
          PROPOSAL: generated ? kind + '/demo/' + parent : 'intent/demo',
          KIND: kind,
          STAGE: trial === 'invalid-stage' ? 'intent' : kind === 'plan' ? 'plan' : '',
          GITHUB_REPOSITORY: repository,
          GITHUB_REPOSITORY_OWNER: repository.split('/')[0],
          DEFAULT_BRANCH: branch,
          APPLICATION: trial === 'no-application' ? '' : application,
          GITHUB_SERVER_URL: 'https://github.com',
          GITHUB_SHA: 'a'.repeat(40),
          HEAD_SHA: trial === 'sha' ? 'bad' : 'b'.repeat(40),
          GITHUB_STEP_SUMMARY: 'summary',
          STEP: trial === 'step' ? '../demo' : 'demo',
          GH_TOKEN: trial === 'no-token' ? '' : 'fixture',
          APP_SLUG:
            trial === 'app' || trial === 'foreign-app'
              ? 'aos-livraison-other'
              : trial === 'no-application'
                ? ''
                : application,
        },
      });
      assert.ifError(run.error);
      assert.notEqual(run.status, null);
      const success = result === 'success';
      assert.equal(run.status === 0, success, run.stderr + run.stdout);
      const calls = metadata
        ? ['artifact']
        : [
            generated ? 'commit' : 'main',
            'step',
            kind,
            'list',
            ...(['retry', 'closed'].includes(trial) ? [] : ['post']),
            'verify',
          ];
      assert.ok(last === 'none' || calls.includes(last));
      assert.deepEqual(read('calls').split('\n').filter(Boolean), calls.slice(0, calls.indexOf(last) + 1));
      assert.equal(
        read('summary'),
        success && !metadata
          ? '[Review ' +
              kind +
              ' #8](https://github.com/' +
              repository +
              '/pull/8) at ' +
              'b'.repeat(40) +
              '.\n'
          : '',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

// Cucumber resolves matches before invoking a callback. Leave the witness publisher to its own definition.
for (const kind of publishers)
  Then(`the ${kind} publisher with {string} stops after {string} with result {string}`, publisher(kind));
