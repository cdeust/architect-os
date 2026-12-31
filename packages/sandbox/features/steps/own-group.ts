import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { runInOwnGroup } from '../../src/own-group.js';
import { Then, When } from './helpers.js';

const env = { PATH: '/usr/bin:/bin' };
/** A host that keeps the signals for itself, as a session does, and waits for a command that lasts longer than they. */
const HOST = `
import { runInOwnGroup } from ${JSON.stringify(new URL('../../src/own-group.ts', import.meta.url).href)};
for (const signal of ['SIGINT', 'SIGHUP']) process.on(signal, () => console.log('host got ' + signal));
const answer = runInOwnGroup('/bin/sh', ['-c', 'sleep 1; echo removed'], { cwd: '/', env: ${JSON.stringify(env)} });
console.log('waiting');
console.log(JSON.stringify(await answer));
`;

When('{string} reaches the group of a host that waits for a command', async function (signal: 'SIGINT') {
  const host = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', HOST], {
    detached: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  this.cleanups.push(() => void host.kill('SIGKILL'));
  const said = text(host.stdout);
  await once(host.stdout, 'data');
  process.kill(-host.pid!, signal);
  this.state['host'] = { signal, said: await said };
});
Then('the command ends by itself and the host has what it printed', function () {
  const { signal, said } = this.state['host'] as { signal: string; said: string };
  assert.deepEqual(said.trim().split('\n'), [
    'waiting',
    'host got ' + signal,
    JSON.stringify({ code: 0, stdout: 'removed\n' }),
  ]);
});

Then(
  'a command ended by {string} at its birth is started again and gives its answer',
  async function (signal: string) {
    const directory = mkdtempSync(join(tmpdir(), 'birth-'));
    this.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    // The first process ends as one that the signal of the group reached before its program.
    const script = `echo x >> births; [ $(wc -l < births) -gt 1 ] || kill -${signal.slice(3)} $$; echo removed`;
    assert.deepEqual(await runInOwnGroup('/bin/sh', ['-c', script], { cwd: directory, env }), {
      code: 0,
      stdout: 'removed\n',
    });
    assert.equal(readFileSync(join(directory, 'births'), 'utf8'), 'x\nx\n');
  },
);

Then(
  'the host ends a command that never answers, and has the code, the whole output or the failure of the others',
  async () => {
    const run = (script: string, signal?: AbortSignal) =>
      runInOwnGroup('/bin/sh', ['-c', script], { cwd: '/', env, ...(signal && { signal }) });
    const end = new AbortController();
    const silent = run('trap "" TERM; exec sleep 100', end.signal);
    end.abort();
    await assert.rejects(silent, { name: 'AbortError' });
    assert.deepEqual(await run('pwd; exit 3'), { code: 3, stdout: '/\n' });
    assert.deepEqual(await run('kill -KILL $$'), { code: null, stdout: '' });
    const { stdout } = await run('head -c 3000000 /dev/zero');
    assert.equal(stdout.length, 3_000_000);
    await assert.rejects(runInOwnGroup('/nowhere', [], { cwd: '/', env }), { code: 'ENOENT' });
  },
);
