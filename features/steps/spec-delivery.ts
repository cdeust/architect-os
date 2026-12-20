import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STEP_ARTIFACT_MAX_BYTES } from '@architect-os/contracts';
import { readSpecStage } from '../../tools/plan/src/application/spec-stage.js';
import { packPlanStage, readPlanStage } from '../../tools/plan/src/application/plan-stage.js';
import { reviewedPlanExample } from '../../tools/plan/features/steps/plan-stage.js';
import { ROOT, Then } from './helpers.js';

const step = 'clsx-set';
const folder = 'steps/_review/' + step;

// Use the actual producer and consumer of the three blobs. The Git writer never needs to interpret a model reply.
function reviewedFiles() {
  const { expected, plan, form } = reviewedPlanExample();
  const spec = expected.spec;
  readSpecStage(expected, spec, form);
  const files = packPlanStage(expected, plan, form);
  readPlanStage(expected, files, form);
  return { spec, plan: files };
}

function publish(stage: string, trial: string, result: string) {
  const kind = stage.toLowerCase();
  const code = stage.toUpperCase() + '_';
  const delivery = kind === 'plan' ? { STAGE: 'plan' } : {};
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'spec-remote-')));
  const origin = join(dir, 'origin.git');
  const repo = join(dir, 'trusted');
  const source = join(dir, 'author');
  const packet = join(dir, 'packet');
  const output = join(dir, 'outputs');
  const gitAt = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const git = (...args: string[]) => gitAt(source, ...args);
  const remote = (...args: string[]) => gitAt(origin, ...args);
  const refs = () => remote('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads');
  try {
    mkdirSync(source);
    git('init', '-q', '-b', 'main');
    git('init', '-q', '--bare', '-b', 'main', origin);
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('commit', '--allow-empty', '-qm', 'main');
    const main = git('rev-parse', 'HEAD');
    git('push', '-q', origin, 'HEAD:refs/heads/main');
    // Like a main-only Actions checkout: the accepted intent is initially absent.
    function checkout() {
      git('clone', '-q', '--depth=1', 'file://' + origin, repo);
      gitAt(repo, 'config', 'protocol.allow', 'never');
      gitAt(repo, 'config', 'protocol.file.allow', 'always');
      gitAt(repo, 'config', 'url.' + origin + '.insteadOf', 'https://github.com/cdeust/architect-os');
      gitAt(repo, 'config', 'filter.unavailable.required', 'true');
    }
    checkout();
    const intent = join(source, folder, 'intent.md');
    mkdirSync(join(source, folder), { recursive: true });
    if (trial === 'linked intent') symlinkSync('../../untrusted', intent);
    else writeFileSync(intent, trial === 'empty intent' ? '' : 'accepted\n');
    if (trial === 'occupied path') writeFileSync(join(source, folder, 'SPEC.md'), 'old');
    const addReport = (parent: string) => {
      mkdirSync(join(source, parent, 'reports'), { recursive: true });
      writeFileSync(join(source, parent, 'reports/pass.json'), '{}');
    };
    if (trial === 'report in review') addReport(folder);
    if (trial === 'existing execution') addReport('steps/' + step);
    // Reading the step as Git objects must not materialize links or require a checkout filter.
    writeFileSync(join(source, '.gitattributes'), '* filter=unavailable\n');
    symlinkSync('../untrusted', join(source, 'unrelated'));
    git('add', '.');
    if (trial === 'executable intent') git('update-index', '--chmod=+x', folder + '/intent.md');
    git('commit', '-qm', 'accepted intent');
    const reviewed = reviewedFiles();
    const files = kind === 'plan' ? reviewed.plan : reviewed.spec;
    if (kind === 'plan') {
      for (const [file, bytes] of Object.entries(reviewed.spec)) {
        const name = file.slice(folder.length + 1);
        if (trial === 'missing ' + name) continue;
        if (trial === 'linked ' + name) symlinkSync('../../untrusted', join(source, file));
        else if (trial === 'oversized Define' && name === 'define.json')
          writeFileSync(join(source, file), Buffer.alloc(STEP_ARTIFACT_MAX_BYTES + 1, 32));
        else writeFileSync(join(source, file), bytes);
      }
      if (trial === 'other file') writeFileSync(join(source, folder, 'notes'), 'unapproved');
      git('add', '.');
      if (trial === 'executable receipt') git('update-index', '--chmod=+x', folder + '/define-review.json');
      git('commit', '-qm', 'accepted Spec');
    }
    const report = () => {
      mkdirSync(join(source, 'reports', step), { recursive: true });
      writeFileSync(join(source, 'reports', step, 'pass.json'), '{}');
      git('add', '.');
      git('commit', '-qm', 'report');
    };
    if (trial.startsWith('reports ')) {
      for (const [file, bytes] of Object.entries(files)) writeFileSync(join(source, file), bytes);
      git('add', '.');
      git('commit', '-qm', 'previous Spec');
      const previous = git('rev-parse', 'HEAD');
      if (trial === 'reports before revert') report();
      git('revert', '--no-edit', previous);
    }
    const execution = git('rev-parse', 'HEAD');
    if (trial === 'reports after revert') report();
    const branch = kind + '/' + step + '/' + execution;
    const base = 'step/' + step;
    const commit = () => {
      git('add', '.');
      git('commit', '-qm', 'advance');
    };
    if (trial === 'advanced outside step') {
      writeFileSync(join(source, 'change.txt'), 'later');
      commit();
    }
    if (trial === 'advanced inside step') {
      writeFileSync(join(source, folder, 'notes.md'), 'later');
      commit();
    }
    if (trial === 'execution after merge') {
      addReport('steps/' + step);
      commit();
    }
    if (trial === 'folded change') {
      mkdirSync(join(source, 'Steps', '_review', step.toUpperCase()), { recursive: true });
      writeFileSync(join(source, 'Steps', '_review', step.toUpperCase(), 'extra'), 'later');
      commit();
    }
    if (['changed intent', 'reverted intent', 'merged change'].includes(trial)) {
      if (trial === 'merged change') git('checkout', '-qb', 'side');
      writeFileSync(intent, 'replacement\n');
      commit();
      if (trial === 'reverted intent') git('revert', '--no-edit', 'HEAD');
      if (trial === 'merged change') {
        git('checkout', '-q', 'main');
        git('merge', '--no-ff', '-qm', 'merge', 'side');
      }
    }
    if (trial === 'reverted Define') {
      writeFileSync(join(source, folder, 'define.json'), 'replacement\n');
      commit();
      git('revert', '--no-edit', 'HEAD');
    }
    if (trial === 'unrelated step') {
      git('checkout', '-q', '--detach', main);
      git('commit', '--allow-empty', '-qm', 'other first parent');
      git('merge', '--no-ff', '-qm', 'second parent only', execution);
    }
    if (trial === 'reset step') git('checkout', '-q', '--detach', main);
    const tip = git('rev-parse', 'HEAD');
    if (trial !== 'missing step') git('push', '-q', origin, 'HEAD:refs/heads/' + base);
    if (trial === 'occupied proposal') git('push', '-q', origin, 'HEAD:refs/heads/' + branch);
    // Run the same preflight as the decision job before a packet or model exists.
    const preflight: Record<string, string> = {
      original: '',
      'empty intent': 'PATH_OCCUPIED',
      'oversized Define': 'PATH_OCCUPIED',
      'missing spec.md': 'PATH_OCCUPIED',
      'missing define.json': 'PATH_OCCUPIED',
      'missing define-review.json': 'PATH_OCCUPIED',
      'linked spec.md': 'PATH_OCCUPIED',
      'linked define.json': 'PATH_OCCUPIED',
      'executable receipt': 'PATH_OCCUPIED',
      'other file': 'PATH_OCCUPIED',
      'reverted Define': 'BASE_DIVERGED',
      'advanced outside step': '',
      'advanced inside step': 'BASE_DIVERGED',
      'reports before revert': '',
      'reports after revert': '',
      'report in review': 'PATH_OCCUPIED',
      'existing execution': 'PATH_OCCUPIED',
      'execution after merge': 'BASE_DIVERGED',
      'missing step': 'STEP_MISSING',
      'reset step': 'BASE_DIVERGED',
      'reverted intent': 'BASE_DIVERGED',
      'merged change': 'BASE_DIVERGED',
      'folded change': 'BASE_DIVERGED',
      'occupied proposal': 'PROPOSAL_EXISTS',
      'occupied path': 'PATH_OCCUPIED',
      'executable intent': 'PATH_OCCUPIED',
      'linked intent': 'PATH_OCCUPIED',
    };
    if (Object.hasOwn(preflight, trial)) {
      const before = refs();
      const checked = spawnSync(process.execPath, [join(ROOT, 'scripts/check-spec-base.mjs')], {
        encoding: 'utf8',
        cwd: repo,
        env: { ...process.env, ...delivery, GITHUB_TOKEN: 'fixture', STEP: step, EXECUTION_SHA: execution },
      });
      assert.equal(checked.status, preflight[trial] ? 1 : 0, checked.stderr);
      assert.equal(checked.stderr.trim(), preflight[trial] ? code + preflight[trial] : '');
      assert.equal(refs(), before);
    }
    if (trial === 'raced step')
      writeFileSync(
        join(origin, 'hooks', 'post-receive'),
        '#!/bin/sh\ngit update-ref refs/heads/' + base + ' ' + main + '\n',
        { mode: 0o700 },
      );
    if (trial === 'rejected push')
      writeFileSync(join(origin, 'hooks', 'update'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    mkdirSync(join(packet, folder), { recursive: true });
    for (const [file, bytes] of Object.entries(files)) writeFileSync(join(packet, file), bytes);
    const page = join(packet, folder, kind + '.md');
    const names =
      kind === 'plan' ? 'plan.md policy.json reviewed-plan.json' : 'define-review.json define.json spec.md';
    const digest = () =>
      execFileSync(
        '/bin/bash',
        ['-ec', 'set -euo pipefail\nsha256sum ' + names + " | sha256sum | cut -d' ' -f1"],
        { cwd: join(packet, folder), encoding: 'utf8' },
      ).trim();
    let expectedDigest = digest();
    if (trial === 'stale digest') writeFileSync(page, 'different\n');
    if (trial === 'swapped package') {
      for (const path of Object.keys(files)) unlinkSync(join(packet, path));
      for (const [path, bytes] of Object.entries(reviewed.spec)) writeFileSync(join(packet, path), bytes);
    }
    if (trial === 'missing file') unlinkSync(page);
    if (trial === 'extra file') writeFileSync(join(packet, folder, 'notes'), 'extra');
    if (trial === 'extra directory') mkdirSync(join(packet, 'other'));
    if (trial === 'extra review') mkdirSync(join(packet, 'steps', '_review', 'second'));
    if (trial === 'extra peer') mkdirSync(join(packet, 'steps', 'second'));
    if (trial === 'linked review') {
      const path = join(packet, 'steps', '_review');
      renameSync(path, join(dir, 'target'));
      symlinkSync(join(dir, 'target'), path);
    }
    if (trial === 'linked file' || trial === 'linked folder' || trial === 'linked root') {
      const path = trial === 'linked file' ? page : trial === 'linked folder' ? join(packet, folder) : packet;
      renameSync(path, join(dir, 'target'));
      symlinkSync(join(dir, 'target'), path);
    }
    if (trial === 'hard link') linkSync(page, join(dir, 'target'));
    if (trial === 'executable file') chmodSync(page, 0o755);
    if (trial === 'invalid utf8') writeFileSync(page, Buffer.from([0xff, 10]));
    if (trial === 'oversized file') writeFileSync(page, 'x'.repeat(STEP_ARTIFACT_MAX_BYTES) + '\n');
    if (trial === 'missing LF') writeFileSync(page, 'missing LF');
    const run = (lose = false) => {
      writeFileSync(output, '');
      return spawnSync(process.execPath, [join(ROOT, 'scripts/prepare-spec.mjs')], {
        encoding: 'utf8',
        cwd: repo,
        env: {
          ...process.env,
          GITHUB_TOKEN: 'fixture',
          GITHUB_OUTPUT: lose ? dir : output,
          EXECUTION_SHA: trial === 'invalid parent' ? 'HEAD' : execution,
          STEP: trial === 'invalid name' ? '../bad' : step,
          ...delivery,
          ...(trial === 'original' && kind === 'spec'
            ? { SPEC_DIRECTORY: packet }
            : { STAGE_DIRECTORY: packet }),
          FILES_SHA256: trial === 'missing digest' ? '' : expectedDigest,
        },
      });
    };
    if (trial === 'lost response' || trial === 'changed retry' || trial === 'retry') {
      const first = run(trial === 'lost response');
      assert.equal(first.status, trial === 'lost response' ? 1 : 0, first.stderr);
      assert.equal(remote('rev-parse', branch + '^'), execution);
      if (trial === 'lost response') {
        assert.equal(first.stderr.trim(), code + 'OUTPUT_FAILED');
        renameSync(repo, join(dir, 'earlier-checkout'));
        checkout();
      }
      if (trial === 'changed retry') {
        writeFileSync(page, 'changed\n');
        expectedDigest = digest();
      }
    }
    const before = refs();
    const answer = run();
    if (result === 'proposal') {
      assert.equal(answer.status, 0, answer.stderr);
      const head = remote('rev-parse', branch);
      assert.equal(
        readFileSync(output, 'utf8'),
        'name=' + step + '\nhead=' + head + '\nbase=' + tip + '\nbranch=' + branch + '\n',
      );
      assert.equal(remote('show', '-s', '--format=%P', head), execution);
      assert.equal(remote('rev-parse', base), tip);
      assert.equal(remote('rev-parse', 'main'), main);
      assert.equal(refs().split('\n').length, 3);
      assert.deepEqual(
        remote('diff', '--name-status', execution, head).split('\n'),
        Object.keys(files)
          .sort()
          .map((file) => 'A\t' + file),
      );
      for (const [file, bytes] of Object.entries(files)) {
        assert.match(remote('ls-tree', head, '--', file), /^100644 blob /);
        assert.deepEqual(
          execFileSync('git', ['cat-file', 'blob', head + ':' + file], { cwd: origin }),
          Buffer.from(bytes),
        );
      }
      if (trial === 'lost response' || trial === 'retry') assert.equal(refs(), before);
    } else {
      assert.equal(answer.status, 1, answer.stderr);
      assert.equal(answer.stderr.trim(), code + result);
      assert.equal(readFileSync(output, 'utf8'), '');
      if (trial === 'raced step') {
        assert.equal(remote('rev-parse', base), main);
        assert.equal(remote('rev-parse', branch + '^'), execution);
      } else assert.equal(refs(), before);
    }
    assert.equal(gitAt(repo, 'worktree', 'list', '--porcelain').split('worktree ').length, 2);
    assert.equal(gitAt(repo, 'status', '--porcelain'), '');
    assert.equal(gitAt(repo, 'rev-parse', 'HEAD'), main);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

Then(/^publishing (Spec|Plan) with "([^"]+)" leaves "([^"]+)" on the Git remote$/, publish);
