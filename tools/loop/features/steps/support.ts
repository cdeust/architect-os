import { Given as CucumberGiven, Then as CucumberThen, When as CucumberWhen } from '@cucumber/cucumber';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decisionsIn, saysNothing } from '@architect-os/contracts';
import { WAIT_TABLE } from '../../src/main.js';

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

/** What the job gives to the adapter of GitHub: the reading of an answer by the committed table. */
export const saysNothingHere = (answer: Response): Promise<boolean> =>
  saysNothing(decisionsIn(readFileSync(new URL(WAIT_TABLE, `file://${REPOSITORY_ROOT}`), 'utf8')), answer);
