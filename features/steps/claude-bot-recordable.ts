import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';

/**
 * The rule is the record's own (`unrecordable` of .github/claude/request.py), given the listing of the commit of this
 * checkout: no second copy of what the record refuses.
 */
Then('the record of the @claude bot finds nothing it refuses in the commit of this checkout', function () {
  const listed = execFileSync('git', ['ls-tree', '-r', '-z', 'HEAD'], {
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.ok(listed.length > 0, 'the commit lists no file');
  const driver = [
    'import importlib.util, sys',
    'spec = importlib.util.spec_from_file_location("request", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'sys.modules["request"] = module',
    'spec.loader.exec_module(module)',
    'listed = sys.stdin.buffer.read()',
    // The rule is alive on this listing: one more entry of each kind is refused.
    'assert module.unrecordable(listed + b"100644 blob 0\\td/.gitattributes\\0") is not None',
    'assert module.unrecordable(listed + b"160000 commit 0\\tsub\\0") is not None',
    'print(module.unrecordable(listed))',
  ].join('\n');
  const result = spawnSync('python3', ['-I', '-c', driver, join(ROOT, '.github/claude/request.py')], {
    input: listed,
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
  });
  assert.equal(result.status, 0, result.stderr.toString('utf8'));
  assert.equal(result.stdout.toString('utf8'), 'None\n');
});
