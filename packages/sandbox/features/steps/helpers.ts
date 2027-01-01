import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, rmdirSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Given as CucumberGiven, Then as CucumberThen, When as CucumberWhen } from '@cucumber/cucumber';

/** Structural view of the root World (features/support/world.ts); a component cannot import across projects. */
export interface SandboxWorld {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

// Instantiation expressions: step functions get `this: SandboxWorld` (IDefineStep is generic in the World type,
// node_modules/@cucumber/cucumber/lib/support_code_library_builder/types.d.ts).
export const Given = CucumberGiven<SandboxWorld>;
export const When = CucumberWhen<SandboxWorld>;
export const Then = CucumberThen<SandboxWorld>;

/** `packages/sandbox` and the repository root. */
export const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ROOT = resolve(PKG, '..', '..');

/**
 * The installed `packages/sandbox` and its repository, even when the suite runs from Stryker's private copy: the copy
 * has no git history, and the sandbox deliberately cannot read it.
 */
export const INSTALLED_PKG = dirname(
  createRequire(join(PKG, '../../package.json')).resolve('@architect-os/sandbox/require-run'),
);
export const INSTALLED_ROOT = resolve(INSTALLED_PKG, '..', '..');

/** The value a step stored under `key`; a missing one means the Given/When steps are in the wrong order. */
export function stored<T>(world: SandboxWorld, key: string): T {
  const value = world.state[key];
  assert.notEqual(value, undefined, `nothing stored under "${key}": a previous step is missing`);
  return value as T;
}

/** Validation function for `assert.throws` / `assert.rejects`: the message alone must match `pattern`. */
export function messageMatches(pattern: string): (error: unknown) => true {
  return (error) => {
    assert.ok(error instanceof Error, `expected an Error, got ${String(error)}`);
    assert.match(error.message, new RegExp(pattern));
    return true;
  };
}

/** Partial deep match, like a `toMatchObject`: objects by the expected keys, arrays by length and element. */
export function assertMatches(actual: unknown, expected: unknown, path = 'value'): void {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path} is not an array`);
    assert.equal(actual.length, expected.length, `${path} length`);
    expected.forEach((item, i) => assertMatches(actual[i], item, `${path}[${i}]`));
  } else if (typeof expected === 'object' && expected !== null) {
    assert.ok(typeof actual === 'object' && actual !== null, `${path} is not an object`);
    for (const [key, value] of Object.entries(expected)) {
      assertMatches((actual as Record<string, unknown>)[key], value, `${path}.${key}`);
    }
  } else {
    assert.deepEqual(actual, expected, path);
  }
}

/**
 * Whether the file system of `folder` folds case: a probe file made in it under one case is found under the other. An
 * APFS volume does by default (macOS), the file systems of a hosted Linux runner do not; a scenario that names a place by
 * a case variant expects what that file system makes of it, and runs on both without being skipped.
 */
export function foldsCase(folder: string): boolean {
  const probe = mkdtempSync(join(folder, 'CaseProbe-'));
  try {
    return existsSync(join(dirname(probe), basename(probe).toLowerCase()));
  } finally {
    rmdirSync(probe);
  }
}

/**
 * A launcher root (`<checkout>/packages/sandbox`) the system cannot read, made under `folder`: its checkout is a real
 * directory, so the floor of the authority judges it, and `packages` is a regular file, so no call reads the place of
 * the launcher itself (ENOTDIR, for any account, root included, on macOS as on Linux).
 */
export function launcherUnderFile(folder: string): string {
  const checkout = join(folder, 'launcher-under-file');
  mkdirSync(checkout);
  writeFileSync(join(checkout, 'packages'), '');
  return join(checkout, 'packages', 'sandbox');
}

/** The path with the letters of its last component in the other case; it must change. */
export function caseVariant(path: string): string {
  const name = basename(path);
  const swapped = [...name]
    .map((letter) => (letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase()))
    .join('');
  assert.notEqual(swapped, name, `a name without a letter has no case variant: ${path}`);
  return join(dirname(path), swapped);
}

/**
 * A text whose credential shapes are composed at run time, so that no file of the repository holds one
 * (`features/repository/no-credential-shape.feature`): `<anthropic api key>`, `<github token>`, and
 * `<anthropic key cut by a zero-width character>` (escaped as JSON, `\u200b`).
 */
export function withComposedCredentials(text: string): string {
  const anthropic = ['sk', 'ant', 'api03', 'A'.repeat(16)].join('-');
  return text
    .replaceAll('<anthropic api key>', anthropic)
    .replaceAll('<github token>', `${'gh'}p_${'A'.repeat(24)}`)
    .replaceAll(
      '<github token cut by a zero-width character and a combining mark>',
      `${'gh'}p_${'A'.repeat(12)}\\u200b\\u0301${'A'.repeat(12)}`,
    )
    .replaceAll(
      '<anthropic key cut by a zero-width character>',
      `${'sk'}-ant-\\u200bapi03-${'A'.repeat(12)}`,
    );
}

/** Runs `operation` with some functions of the file system replaced, then restores them. */
export async function withFs(replaced: Partial<typeof fs>, operation: () => Promise<unknown>) {
  const spies = Object.entries(replaced).map(([name, fake]) =>
    mock.method(fs, name as 'openSync', fake as never),
  );
  syncBuiltinESMExports();
  try {
    await operation();
  } finally {
    for (const spy of spies) spy.mock.restore();
    syncBuiltinESMExports();
  }
}
