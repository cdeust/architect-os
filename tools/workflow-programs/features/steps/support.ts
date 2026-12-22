import { Given as CucumberGiven, Then as CucumberThen, When as CucumberWhen } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Structural view of the root World (features/support/world.ts); a component cannot import across projects. */
export interface ProgramsWorld {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

// Instantiation expressions: IDefineStep is generic in the World type
// (node_modules/@cucumber/cucumber/lib/support_code_library_builder/types.d.ts).
export const Given = CucumberGiven<ProgramsWorld>;
export const When = CucumberWhen<ProgramsWorld>;
export const Then = CucumberThen<ProgramsWorld>;

/** The value a step stored under `key`; a missing one means the Given/When steps are in the wrong order. */
export function kept<T>(world: ProgramsWorld, key: string): T {
  const value = world.state[key];
  assert.notEqual(value, undefined, `nothing stored under "${key}": a previous step is missing`);
  return value as T;
}

/** A real directory for one scenario, removed after it. */
export function scratchDirectory(world: ProgramsWorld): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'workflow programs-')));
  world.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** A cell that writes a line end as `\n` and an empty value as `(none)`. */
export const cell = (text: string): string => (text === '(none)' ? '' : text.replaceAll('\\n', '\n'));
