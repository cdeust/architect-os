// What GitHub gave in the place of an answer, read by the committed table of `rattle/github_wait`
// (packages/contracts/src/github-answer.ts, docs/design/journal/445.md).
import { saysNothing as readBy } from '@architect-os/contracts';
import { provedIn } from './proved-decisions.js';

/** Whether an answer other than the one asked for says nothing of what was asked: the job may ask again. */
export const saysNothing = (answer: Response): Promise<boolean> => readBy(provedIn('github_wait'), answer);
