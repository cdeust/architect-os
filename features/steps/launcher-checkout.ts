import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Then, When } from './helpers.js';

// The scenarios of features/repository/launcher-checkout.feature. The expected root is counted from this file, two
// directories above features/steps, never from the sandbox package whose constant is judged. Moving this file
// changes it.
const EXPECTED = realpathSync.native(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const SOURCE = join(EXPECTED, 'packages', 'sandbox', 'src', 'step-admission.ts');
const COMPILED = join(EXPECTED, 'packages', 'sandbox', 'dist', 'src', 'step-admission.js');

type Admission = typeof import('../../packages/sandbox/src/step-admission.js');

async function loadAdmission(file: string): Promise<Admission> {
  // Require the artifact on disk before the TypeScript loader gets a chance to resolve a .js import.
  assert.strictEqual(realpathSync.native(file), file);
  const url = pathToFileURL(file).href;
  assert.strictEqual(import.meta.resolve(url), url);
  return import(url);
}

const checkoutOf = async (file: string): Promise<unknown> => (await loadAdmission(file)).LAUNCHER_CHECKOUT;

When('the step admission is loaded from its source file and from its compiled file', async function () {
  // No catch and no build: an absent compiled file fails here, at load.
  this.state['launcherCheckout'] = { source: await checkoutOf(SOURCE), compiled: await checkoutOf(COMPILED) };
});

const read = (world: { state: Record<string, unknown> }, which: 'source' | 'compiled'): unknown =>
  (world.state['launcherCheckout'] as Record<string, unknown>)[which];

Then('the launcher checkout of the source file is the root of this checkout', function () {
  assert.strictEqual(read(this, 'source'), EXPECTED, `LAUNCHER_CHECKOUT of ${SOURCE}`);
});

Then('the launcher checkout of the compiled file is the root of this checkout', function () {
  assert.strictEqual(read(this, 'compiled'), EXPECTED, `LAUNCHER_CHECKOUT of ${COMPILED}`);
});

function privatePath(path: string): string {
  const physical = realpathSync.native(path);
  const { uid, mode } = statSync(physical);
  assert.strictEqual(uid, process.getuid?.());
  assert.strictEqual(mode & 0o077, 0);
  return physical;
}

function fixture(root: string): string {
  const file = join(root, 'fixture.json');
  writeFileSync(file, '{ "fixture": true }\n', { flag: 'wx', mode: 0o600 });
  assert.strictEqual(privatePath(file), file);
  return file;
}

// An unsafe checkout ancestor would cause the same refusal even with packages as the launcher root.
function checkAncestors(path: string) {
  for (let place = path; ; place = dirname(place)) {
    const { uid, mode } = statSync(place);
    assert.ok(uid === process.getuid?.() || uid === 0, place);
    assert.ok((mode & 0o022) === 0 || (mode & 0o1000) !== 0, place);
    if (dirname(place) === place) return;
  }
}

Then(
  /^the (source|compiled) reader refuses the checkout authority but decodes the identical external JSON$/,
  async function (which: 'source' | 'compiled') {
    const { readStepAdmission: reader } = await loadAdmission(which === 'source' ? SOURCE : COMPILED);
    checkAncestors(EXPECTED);
    const temp = realpathSync.native(tmpdir());
    using negative = mkdtempDisposableSync(join(EXPECTED, '.launcher-authority-'));
    using positive = mkdtempDisposableSync(join(temp, 'launcher-authority-'));
    using work = mkdtempDisposableSync(join(temp, 'launcher-worktree-'));
    const negativeRoot = privatePath(negative.path);
    const positiveRoot = privatePath(positive.path);
    const worktree = privatePath(work.path);
    assert.strictEqual(dirname(negativeRoot), EXPECTED);
    assert.notStrictEqual(negativeRoot, realpathSync.native(join(EXPECTED, 'packages')));
    assert.ok(!positiveRoot.startsWith(EXPECTED + sep));
    assert.ok(!worktree.startsWith(EXPECTED + sep));

    const negativeFile = fixture(negativeRoot);
    const positiveFile = fixture(positiveRoot);
    assert.deepStrictEqual(readFileSync(positiveFile), readFileSync(negativeFile));
    assert.throws(
      () => reader(negativeFile, worktree, negativeRoot),
      (error: unknown) => error instanceof Error && error.message === 'STEP_ADMISSION_REQUIRED',
    );
    assert.deepStrictEqual(reader(positiveFile, worktree, positiveRoot), { fixture: true });
  },
);
