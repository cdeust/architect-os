// Exercise the installed cucumber-js with only the tiny feature and step file created here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const cli = fileURLToPath(new URL('../../node_modules/@cucumber/cucumber/bin/cucumber-js', import.meta.url));
const display = new URL('../../tools/test-gate/cucumber-shard-summary.mjs', import.meta.url).href;
const dir = mkdtempSync(join(tmpdir(), 'shard-display-'));
const run = (args) => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', timeout: 30_000 });
try {
  writeFileSync(
    join(dir, 'steps.cjs'),
    `const {Given} = require(${JSON.stringify(require.resolve('@cucumber/cucumber'))}); Given('collection succeeds', () => {}); Given('collection fails', () => { throw Error('ordinary fixture failure'); });`,
  );
  function collect(file, scenarios, expected) {
    writeFileSync(
      join(dir, 'tiny.feature'),
      `Feature: Collection\n${scenarios.map(([name, step]) => `Scenario: ${name}\n Given ${step}\n`).join('')}`,
    );
    const result = run([cli, '--require', 'steps.cjs', '--format', `message:${file}`, 'tiny.feature']);
    assert.equal(result.status, expected, result.error?.message ?? result.stderr + result.stdout);
  }
  function inspect(file, level, counts, names = []) {
    const summary = `${file}.md`;
    const result = run([
      '--input-type=module',
      '-e',
      `import {publishCucumberSummary} from ${JSON.stringify(display)}; await publishCucumberSummary(process.argv[1], process.argv[2]);`,
      file,
      summary,
    ]);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    const md = readFileSync(join(dir, summary), 'utf8');
    assert.ok(result.stdout.includes(`::${level} title=Cucumber shard::${counts}`), result.stdout);
    assert.ok(md.includes(`<pre>${counts}`), md);
    for (const name of names) {
      assert.ok(result.stdout.includes(name), result.stdout);
      assert.ok(md.includes(name), md);
    }
    if (level === 'notice') assert.ok(!md.includes('unavailable'));
    if (counts.includes('unavailable'))
      assert.ok(!md.includes('failed: 0') && !result.stdout.includes('failed: 0'));
  }
  collect('green.ndjson', [['Routine success', 'collection succeeds']], 0);
  inspect('green.ndjson', 'notice', 'failed: 0 | undefined: 0');
  const failing = Array.from({ length: 9 }, (_, index) => [
    `Routine failure ${index + 1}`,
    'collection fails',
  ]);
  collect('red.ndjson', [...failing, ['Unimplemented routine', 'collection has no definition']], 1);
  inspect('red.ndjson', 'warning', 'failed: 9 | undefined: 1', [
    ...failing.map(([name]) => `failed: ${name}`),
    'undefined: Unimplemented routine',
  ]);
  inspect('missing.ndjson', 'warning', 'Scenario diagnostics unavailable');
  writeFileSync(
    join(dir, 'torn.ndjson'),
    readFileSync(join(dir, 'green.ndjson'), 'utf8').trimEnd().split('\n').slice(0, -1).join('\n'),
  );
  inspect('torn.ndjson', 'warning', 'Scenario diagnostics unavailable');
  writeFileSync(join(dir, 'corrupt.ndjson'), '{');
  inspect('corrupt.ndjson', 'warning', 'Scenario diagnostics unavailable');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
