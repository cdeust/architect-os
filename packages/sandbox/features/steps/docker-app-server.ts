import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Then } from '@cucumber/cucumber';
import { LONGEST_TIMER_MS } from '@architect-os/contracts';

Then(
  'the portable Docker guest passes at least {int} volume tests and {int} relay tests offline without skips',
  (volumes: number, relays: number) => {
    const suite = fileURLToPath(new URL('../../docker/portable_test.py', import.meta.url));
    const run = spawnSync('python3', ['-I', '-B', suite, '-v'], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], TMPDIR: tmpdir() },
    });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    // unittest also exits successfully after skips. Require a clean summary and individual passes in both suites.
    assert.equal(run.stderr.trimEnd().split('\n').at(-1), 'OK', run.stderr);
    const passed = run.stderr.split('\n').filter((line) => line.endsWith(' ... ok'));
    assert.ok(passed.filter((line) => line.includes('.SeedTest')).length >= volumes, run.stderr);
    assert.ok(passed.filter((line) => line.includes('.RelayTest')).length >= relays, run.stderr);
  },
);

/**
 * A client of the kit: it writes the settings it is given and the features it is refused beside itself, then plays one
 * turn, as many messages long as a session of hours, that completes.
 */
const CLIENT = `#!/usr/bin/env python3
import json, os, pathlib, sys
home, tmp = (pathlib.Path(os.environ[key]).resolve() for key in ('CODEX_HOME', 'TMPDIR'))
assert home != tmp and home.parent == tmp.parent and home == pathlib.Path.home().resolve()
assert all(p.is_dir() and p.stat().st_mode & 0o777 == 0o700 for p in (home, tmp))
if sys.argv[1:] == ['--version']: print('fixture 1'); sys.exit()
def given(option): return [value for flag, value in zip(sys.argv, sys.argv[1:]) if flag == option]
pathlib.Path(sys.argv[0] + '.settings').write_text(chr(10).join(given('-c')))
pathlib.Path(sys.argv[0] + '.disabled').write_text(json.dumps(sorted(given('--disable'))))
def send(message): print(json.dumps(message), flush=True)
results = {'initialize': {}, 'thread/start': {'thread': {'id': 't'}}, 'turn/start': {'turn': {'id': 'u'}}}
for line in sys.stdin:
    call = json.loads(line)
    if 'id' in call: send({'id': call['id'], 'result': results[call['method']]})
    if call['method'] == 'turn/start':
        for _ in range(20000): send({'method': 'item/agentMessage/delta', 'params': {}})
        send({'method': 'item/completed', 'params': {'threadId': 't', 'turnId': 'u', 'item': {'type': 'agentMessage', 'text': 'reply'}}})
        send({'method': 'turn/completed', 'params': {'threadId': 't', 'turn': {'id': 'u', 'status': 'completed'}}})
`;

/** Starts the bootstrap of the image on that client: its result, the settings and the refused features it gave. */
const BOOTSTRAP = `
import importlib.util, json, os, pathlib, sys, tomllib
spec = importlib.util.spec_from_file_location('guest', sys.argv[1])
guest = importlib.util.module_from_spec(spec); spec.loader.exec_module(guest)
guest.CLIENT = pathlib.Path(sys.argv[2])
guest.build('build', outer='docker', expected_uid=os.getuid(), expected_gid=os.getgid(),
            received=json.loads(sys.argv[3]), snapshot_delta=lambda: [])
print(json.dumps(tomllib.loads(pathlib.Path(sys.argv[2] + '.settings').read_text())))
print(pathlib.Path(sys.argv[2] + '.disabled').read_text())
`;

function bootstrapped() {
  const dir = mkdtempSync(join(tmpdir(), 'aos-app-server-'));
  try {
    const client = join(dir, 'codex');
    writeFileSync(client, CLIENT, { mode: 0o755 });
    const received = {
      host: '127.0.0.1',
      port: 21345,
      token: 'fixture-run-only',
      digest: createHash('sha256').update(readFileSync(client)).digest('hex'),
      version: 'fixture 1',
      model: 'fixture-model',
      effort: 'high',
      systemPrompt: 'trusted',
      brief: 'task',
    };
    const bootstrap = new URL('../../docker/app-server.py', import.meta.url).pathname;
    const run = spawnSync(
      'python3',
      ['-I', '-B', '-c', BOOTSTRAP, bootstrap, client, JSON.stringify(received)],
      { encoding: 'utf8' },
    );
    assert.equal(run.status, 0, run.stderr);
    const [result, settings, disabled] = run.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(result.guest.report, 'reply');
    assert.equal(result.guest.completed, true);
    return { settings, disabled };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

Then('the client of the Docker guest waits for its model as long as the host can', () => {
  const { settings } = bootstrapped();
  assert.deepEqual(settings.model_providers.step, {
    name: 'step',
    base_url: 'http://127.0.0.1:21345/v1',
    auth: {
      command: '/usr/bin/head',
      args: ['-n', '1', settings.model_providers.step.auth.args[2]],
      refresh_interval_ms: 0,
    },
    wire_api: 'responses',
    requires_openai_auth: false,
    supports_websockets: false,
    request_max_retries: 0,
    stream_max_retries: 0,
    stream_idle_timeout_ms: LONGEST_TIMER_MS,
  });
});

Then(
  'the client of the Docker guest calls one model for one task, with the features of its version alone',
  () => {
    const { settings, disabled } = bootstrapped();
    assert.deepEqual(settings.agents, { enabled: false });
    assert.deepEqual(settings.tools, { experimental_request_user_input: { enabled: false } });
    assert.deepEqual(disabled, ['apps', 'goals', 'hooks', 'memories', 'plugins', 'statsig_gates']);
  },
);
