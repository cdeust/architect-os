import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, Then } from './helpers.js';

Then(
  'the workspace under a file size limit fails to replace a receipt with {string}, then replaces it, leaving the old receipt whole and no temporary file',
  function (code: string) {
    const root = mkdtempSync(join(tmpdir(), 'aos-workspace-limit-'));
    try {
      const path = 'reports/receipt/receipt.json';
      const module = pathToFileURL(join(ROOT, 'tools/test-gate/src/infrastructure/workspace.ts')).href;
      // A child under `ulimit -f 2048`: blocks of 512 or 1 024 bytes depending on the shell, so at most 2 MiB, on macOS
      // and Linux alike. Node ignores SIGXFSZ, so the exclusive open succeeds and the write of 4 MiB fails with EFBIG;
      // the next call, in the same process and so under the same temporary name, must then succeed. A shell that cannot
      // set the limit exits non-zero, and the scenario is red, never skipped.
      const script = [
        `const { Workspace } = await import(${JSON.stringify(module)});`,
        `const workspace = new Workspace(${JSON.stringify(root)});`,
        `const { readdirSync, readFileSync } = await import('node:fs');`,
        `const steps = [];`,
        `for (const text of ['old\\n', 'x'.repeat(4 * 1024 * 1024), 'new\\n']) {`,
        `  let code = 'none';`,
        `  try { workspace.replace(${JSON.stringify(path)}, text); } catch (error) { code = error.code; }`,
        `  steps.push([code, readFileSync(workspace.path(${JSON.stringify(path)}), 'utf8').slice(0, 4), readdirSync(workspace.path('reports/receipt'))]);`,
        `}`,
        `process.stdout.write(JSON.stringify(steps));`,
      ].join('\n');
      const result = spawnSync(
        '/bin/sh',
        [
          '-c',
          'ulimit -f 2048 && exec "$0" --import tsx --input-type=module -e "$1"',
          process.execPath,
          script,
        ],
        { cwd: ROOT, encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      // After each call: its error code, the receipt, and what the directory holds.
      assert.deepEqual(JSON.parse(result.stdout), [
        ['none', 'old\n', ['receipt.json']],
        [code, 'old\n', ['receipt.json']],
        ['none', 'new\n', ['receipt.json']],
      ]);
      const receipt = join(root, path);
      assert.ok(lstatSync(receipt).isFile());
      assert.equal(readFileSync(receipt, 'utf8'), 'new\n');
      assert.deepEqual(readdirSync(join(root, 'reports/receipt')), ['receipt.json']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
