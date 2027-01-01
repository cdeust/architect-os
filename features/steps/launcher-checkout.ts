import assert from 'node:assert/strict';
import { lstatSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stored, Then, When } from './helpers.js';

// Count from features/steps, independently of the sandbox package whose constant is under test.
const EXPECTED = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const SOURCE = join(EXPECTED, 'packages', 'sandbox', 'src', 'step-admission.ts');
const COMPILED = join(EXPECTED, 'packages', 'sandbox', 'dist', 'src', 'step-admission.js');

type Reader = (file: string, worktree: string, authority: string) => unknown;
interface Admission {
  LAUNCHER_CHECKOUT: string;
  readStepAdmission: Reader;
}

async function load(file: string): Promise<Admission> {
  // Check the artifact before the TS loader gets a chance to substitute another extension.
  assert.strictEqual(realpathSync.native(file), file);
  const url = pathToFileURL(file).href;
  assert.strictEqual(import.meta.resolve(url), url);
  return import(url) as Promise<Admission>;
}

const checkoutOf = (admission: Admission) => admission.LAUNCHER_CHECKOUT;

When('the step admission is loaded from its source file and from its compiled file', async function () {
  const source = await load(SOURCE);
  const compiled = await load(COMPILED);
  assert.notStrictEqual(source.readStepAdmission, compiled.readStepAdmission);
  this.state['launcherCheckout'] = { source, compiled };
});

type Readers = { source: Admission; compiled: Admission };

Then('the launcher checkout of the source file is the root of this checkout', function () {
  const { source } = stored<Readers>(this, 'launcherCheckout');
  assert.strictEqual(checkoutOf(source), EXPECTED, `LAUNCHER_CHECKOUT of ${SOURCE}`);
});

Then('the launcher checkout of the compiled file is the root of this checkout', function () {
  const { compiled } = stored<Readers>(this, 'launcherCheckout');
  assert.strictEqual(checkoutOf(compiled), EXPECTED, `LAUNCHER_CHECKOUT of ${COMPILED}`);
});

function privatePath(path: string): string {
  const physical = realpathSync.native(path);
  const stat = lstatSync(physical);
  assert.strictEqual(stat.uid, process.getuid!());
  assert.strictEqual(stat.mode & 0o077, 0);
  return physical;
}

function fixture(root: string): string {
  const file = join(root, 'fixture.json');
  writeFileSync(file, '{ "fixture": true }\n', { flag: 'wx', mode: 0o600 });
  assert.strictEqual(privatePath(file), file);
  return file;
}

Then(
  'both readers refuse the checkout authority but read the identical JSON from a separate authority',
  function () {
    const { source, compiled } = stored<Readers>(this, 'launcherCheckout');
    // A writable or foreign ancestor would cause the same refusal even with packages as the root.
    for (let dir = EXPECTED; ; dir = dirname(dir)) {
      const { uid, mode } = lstatSync(dir);
      assert.ok(uid === process.getuid!() || uid === 0, dir);
      assert.ok((mode & 0o022) === 0 || (mode & 0o1000) !== 0, dir);
      if (dirname(dir) === dir) break;
    }

    using inside = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
    using outside = mkdtempDisposableSync(join(tmpdir(), 'launcher-authority-'));
    using tree = mkdtempDisposableSync(join(tmpdir(), 'launcher-worktree-'));
    const negativeRoot = privatePath(inside.path);
    const positiveRoot = privatePath(outside.path);
    const worktree = privatePath(tree.path);
    assert.strictEqual(dirname(negativeRoot), EXPECTED);
    assert.strictEqual(dirname(positiveRoot), dirname(worktree));
    assert.notStrictEqual(positiveRoot, worktree);
    assert.ok(!positiveRoot.startsWith(EXPECTED + sep));
    assert.ok(!worktree.startsWith(EXPECTED + sep));

    const negativeFile = fixture(negativeRoot);
    const positiveFile = fixture(positiveRoot);
    const expectedObject = { fixture: true };
    assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile));
    for (const reader of [source.readStepAdmission, compiled.readStepAdmission]) {
      assert.throws(
        () => reader(negativeFile, worktree, negativeRoot),
        (error: unknown) => error instanceof Error && error.message === 'STEP_ADMISSION_REQUIRED',
      );
      assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), expectedObject);
    }
  },
);
