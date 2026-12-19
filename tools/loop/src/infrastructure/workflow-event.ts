// What the trusted job believes of the event that woke it (docs/design/journal/336.md): GitHub serves loop-stage.yml
// from the default branch on the completion of loop-entry.yml, a file the pushed branch holds. Of that run, only its
// head commit and its branch are taken, and only for a completed push of this repository's step branch through the
// entry file; everything else is read again from the forge.
import { isStepName } from '@architect-os/sandbox/step-record';
import { z } from 'zod';

/** The file of the entry, as the run of the event names it. */
export const ENTRY_WORKFLOW = '.github/workflows/loop-entry.yml';

/** The fields of a `workflow_run` event the job reads; anything else of the event is ignored. */
function eventSchema() {
  return z.object({
    workflow_run: z.object({
      event: z.string(),
      path: z.string(),
      conclusion: z.string().nullable(),
      head_branch: z.string().nullable(),
      head_sha: z.string(),
      head_repository: z.object({ full_name: z.string() }).nullable(),
    }),
  });
}

/** The step branch and its head the event names, or why the event is refused. */
export function loopEvent(
  raw: unknown,
  repository: string,
): { readonly branch: string; readonly name: string; readonly head: string } | { readonly refusal: string } {
  const parsed = eventSchema().safeParse(raw);
  if (!parsed.success) return { refusal: 'LOOP_EVENT_REFUSED: not a run of a workflow' };
  const run = parsed.data.workflow_run;
  if (run.event !== 'push') return { refusal: 'LOOP_EVENT_REFUSED: not a push' };
  if (run.path !== ENTRY_WORKFLOW) return { refusal: 'LOOP_EVENT_REFUSED: not the entry of the loop' };
  if (run.conclusion !== 'success') return { refusal: 'LOOP_EVENT_REFUSED: the entry did not succeed' };
  if (run.head_repository?.full_name !== repository)
    return { refusal: 'LOOP_EVENT_REFUSED: a head of another repository' };
  if (!/^[0-9a-f]{40}$/.test(run.head_sha)) return { refusal: 'LOOP_EVENT_REFUSED: not a commit' };
  const branch = run.head_branch;
  if (branch === null) return { refusal: 'LOOP_BRANCH_NAME' };
  const name = branch.slice('step/'.length);
  if (!branch.startsWith('step/') || !isStepName(name)) return { refusal: 'LOOP_BRANCH_NAME' };
  return { branch, name, head: run.head_sha };
}
