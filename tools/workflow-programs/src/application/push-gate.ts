// The job `test` of pipeline-after-merge.yml: the gate of a push on each commit that the chain merged, since a merge with
// the token of a workflow starts no run (docs/design/journal/407.md). A commit that has its run is left: this job runs
// again when one of its answers was lost (docs/design/journal/445.md).
// Sources: https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event,
// https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
import { coversCommit } from '#workflow-programs/domain/gate-run.js';
import type { Decide, Forge, Log } from '#workflow-programs/domain/ports.js';
import { records } from '#workflow-programs/application/reading.js';

/** What a job after the merge acts with. */
export interface AfterMerge {
  readonly forge: Forge;
  readonly repository: string;
  readonly log: Log;
  /** The decisions that `rattle/gate_admission` proves. */
  readonly decide: Decide;
}

const workflow = (repository: string): string => `/repos/${repository}/actions/workflows/gate-push.yml`;

/** Whether a run of the push entry of the gate judged, or is judging, the commit. */
export async function hasPushRun(
  sha: string,
  { forge, repository, decide }: Pick<AfterMerge, 'forge' | 'repository' | 'decide'>,
): Promise<boolean> {
  const path = `${workflow(repository)}/runs?branch=main&head_sha=${sha}`;
  for await (const push of records(forge, path, 'workflow_runs'))
    if (coversCommit(push, sha, decide)) return true;
  return false;
}

/** Starts the gate on each of the commits that has no run of it. */
export async function testMerges(commits: readonly string[], context: AfterMerge): Promise<void> {
  const { forge, repository, log } = context;
  for (const sha of commits) {
    if (await hasPushRun(sha, context)) {
      log(`${sha}: its gate runs already`);
      continue;
    }
    await forge.request('POST', `${workflow(repository)}/dispatches`, { ref: 'main', inputs: { sha } });
    log(`${sha}: its gate is started`);
  }
}
