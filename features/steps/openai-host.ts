import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';
import { openaiSandbox, trustedSetup } from './loop-jobs.js';

Then('the OpenAI host check has only read access and probes the scoped sandbox', () => {
  const source = readFileSync(join(ROOT, '.github/workflows/openai-host-check.yml'), 'utf8');
  const doc = parse(source);
  assert.deepEqual(Object.keys(doc.on), ['pull_request']);
  assert.deepEqual(Object.keys(doc.on.pull_request), ['paths']);
  assert.ok(doc.on.pull_request.paths.includes('tools/runtime/check-openai-sandbox.sh'));
  assert.ok(doc.on.pull_request.paths.includes('packages/sandbox/src/openai-qualification.ts'));
  assert.ok(doc.on.pull_request.paths.includes('packages/sandbox/src/responses-*.ts'));
  assert.ok(doc.on.pull_request.paths.includes('packages/sandbox/src/tool-*'));
  assert.deepEqual(doc.permissions, { contents: 'read' });
  assert.doesNotMatch(
    source,
    /\b(?:secrets|id-token|pull_request_target|continue-on-error|environment|sudo)\b/i,
  );
  assert.deepEqual(doc.jobs, {
    offline: {
      name: 'OpenAI host and historical inputs (no inference)',
      'runs-on': 'ubuntu-24.04',
      'timeout-minutes': 15,
      steps: [
        { uses: trustedSetup[0].uses, with: { 'persist-credentials': false, 'fetch-depth': 0 } },
        ...trustedSetup.slice(1),
        { run: './aos -- npm exec --no -- tsc -b tools/plan' },
        {
          name: 'Verify the isolated Linux launcher',
          run: ['./aos -- sh tools/runtime/install-host-packages.sh codebase', openaiSandbox, ''].join('\n'),
        },
        {
          name: 'Play a Build and a Review in the sandbox without any model',
          run: [
            'test "$(git rev-parse HEAD)" = "$GITHUB_SHA"',
            '/usr/bin/env -i PATH="$PATH" HOME="$HOME" USER="$USER" \\',
            '  ARCHITECT_OS_RUNTIME_ROOT="$ARCHITECT_OS_RUNTIME_ROOT" \\',
            '  ./aos -- node --import tsx scripts/check-openai-host.mjs',
            '',
          ].join('\n'),
        },
      ],
    },
  });
  const helper = readFileSync(join(ROOT, 'tools/runtime/check-openai-sandbox.sh'), 'utf8');
  assert.doesNotMatch(helper, /sysctl|--replace|--remove/);
  assert.deepEqual(
    helper.split('\n').filter((s) => s.includes('sudo')),
    ["  /usr/bin/sudo -n /usr/sbin/apparmor_parser --add <<'PROFILE'"],
  );
  assert.ok(
    helper.includes('/usr/bin/bwrap flags=(unconfined) {\n  userns,\n}\nPROFILE\n  probe_namespaces\nfi'),
  );
  assert.ok(helper.includes('--unshare-user --unshare-pid --unshare-net'));
});

Then('the OpenAI launchers refuse a direct tsx invocation before loading their payloads', () => {
  for (const script of [
    'check-mcp-pair',
    'check-openai-host',
    'qualify-openai',
    'prepare-intent',
    'spec-attempt',
    'hosted-spec',
    'run-hosted-build',
  ]) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/' + script + '.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: tmpdir(), TMPDIR: tmpdir() },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 2, script);
    assert.equal(result.stdout, '', script);
    assert.equal(result.stderr, 'aos: RUNTIME_ENTRY_REQUIRED\n', script);
  }
});

/** One trial, in its own process: its log is empty but for the names the trial expects. */
function trialOf(fixture: string, trial: string) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'openai-host-')));
  try {
    const run = spawnSync(
      process.execPath,
      ['--import', 'tsx', `features/fixtures/${fixture}`, trial, temp],
      {
        cwd: ROOT,
        encoding: 'utf8',
      },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, trial + '\n');
    assert.equal(run.stderr, '');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

Then('the direct OpenAI host passes the {string} contract', (trial: string) =>
  trialOf('openai-host.mjs', trial),
);

Then('a session on the OpenAI host passes the {string} trial', (trial: string) =>
  trialOf('openai-session.mjs', trial),
);

Then('a cut request on the OpenAI host passes the {string} trial', (trial: string) =>
  trialOf('openai-retry.mjs', trial),
);

Then('an open stream on the OpenAI host passes the {string} trial', (trial: string) =>
  trialOf('openai-stream.mjs', trial),
);
