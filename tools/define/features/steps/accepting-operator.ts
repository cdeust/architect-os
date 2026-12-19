// The operator of the planning runs of planning-transport.ts (journal §333): at a terminal, accepting the intent of
// each start once it is shown, with the work branch of the step in memory, kept across the runs of a scenario.
import { InMemoryStageReceipts, InMemoryStageRepository } from '@architect-os/sandbox';
import { runSpecPlanning, type ClaudeModelDispatcher } from '../../src/planning.js';
import { typist } from '../../../../packages/sandbox/features/typist.js';

export type { ClaudeModelDispatcher } from '../../src/planning.js';

/**
 * The runs of the Spec bundle at `root` for `config`, with the Node of this process and `model` for the turns, and the
 * operator who accepts each intent; `run` takes the request of `config` unless it is given another.
 */
export function planningRuns(root: string, model: ClaudeModelDispatcher, config: { plan_step: string }) {
  const branch = new InMemoryStageRepository(`step/${config.plan_step}`, { 'README.md': 'target\n' });
  const receipts = new InMemoryStageReceipts();
  const operator = {
    get terminal() {
      return typist({ entries: ['accept\n'] });
    },
    stages: () => ({ repository: branch, receipts }),
  };
  const run = (session: string, resume = false, request: unknown = config) =>
    runSpecPlanning({ node: process.execPath, root }, session, { request, model, resume }, operator);
  return { branch, run };
}
