import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Then, When } from './helpers.js';

// The scenario of features/repository/launcher-checkout.feature. The expected root is counted from this file, two
// directories above features/steps, never from the sandbox package whose constant is judged. Moving this file
// changes it.
const EXPECTED = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = join(EXPECTED, 'packages', 'sandbox', 'src', 'step-admission.ts');
const COMPILED = join(EXPECTED, 'packages', 'sandbox', 'dist', 'src', 'step-admission.js');

const checkoutOf = async (file: string): Promise<unknown> =>
  ((await import(pathToFileURL(file).href)) as { LAUNCHER_CHECKOUT: unknown }).LAUNCHER_CHECKOUT;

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
