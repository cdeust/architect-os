import { Given as CucumberGiven, Then as CucumberThen, When as CucumberWhen } from '@cucumber/cucumber';
import { fileURLToPath } from 'node:url';

/** Structural view of the root World (features/support/world.ts); a component cannot import across projects. */
export interface LoopWorld {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

// Instantiation expressions: IDefineStep is generic in the World type
// (node_modules/@cucumber/cucumber/lib/support_code_library_builder/types.d.ts).
export const Given = CucumberGiven<LoopWorld>;
export const When = CucumberWhen<LoopWorld>;
export const Then = CucumberThen<LoopWorld>;

/** The root of this repository. */
export const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
