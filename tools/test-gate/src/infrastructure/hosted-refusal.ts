import { z } from 'zod';

import { HOUR_MS, type Refusal } from '../domain/full-pass.js';
import { GitRepository } from './git.js';
import { FULL_THROUGHPUT } from './hosted-lots.js';
import { ANNOUNCEMENT, type Job } from './hosted-job.js';
import { jsonText, parseJson } from './json.js';
import { sha256 } from './replay.js';

/** What `lanes` of the full pass leaves when its estimate refuses it: the named outcome the judge reads. */
export const REFUSAL = 'reports/mutation-full-refusal.json';
const RefusalRecord = z.strictObject({
  reason: z.string().min(1),
  lanes: z.number().int().positive(),
  estimateMs: z.number().int().positive(),
  hourMs: z.literal(HOUR_MS),
  lowerBounds: z.array(z.string().regex(/^[a-z][A-Za-z]*$/)),
  throughput: z.string().regex(/^[a-f0-9]{64}$/),
});
type RefusalRecord = z.infer<typeof RefusalRecord>;
/**
 * A refused pass is held for the operator once per change of what decides it, never every week: its intent stands
 * when the throughput or the estimate changed since the scheduled pass before, which runs every seven days
 * (.github/workflows/mutation-full.yml, its cron, held by features/descriptive/workflows.feature).
 */
const DECIDES = [FULL_THROUGHPUT, 'tools/test-gate/src/domain/full-pass.ts'];
const WEEK_S = 7 * 24 * 60 * 60;
const OBSERVATION = 'reports/mutation-observation.json';

/**
 * The refusal of the full pass by its estimate, left by `lanes` for the judge, with an empty announcement: no lane
 * starts.
 */
export function leaveRefusal(job: Job, plan: Refusal & { readonly throughput: string }): number {
  const { failure, lanes, estimateMs, lowerBounds, throughput } = plan;
  job.workspace.write(
    REFUSAL,
    jsonText({ reason: failure, lanes, estimateMs, hourMs: HOUR_MS, lowerBounds, throughput }),
  );
  job.workspace.write(ANNOUNCEMENT, '[]\n');
  job.out.write(`${failure} -> ${REFUSAL}\n`);
  return 0;
}

/**
 * `hosted-gate refused`, in the judge after it derived the plan again: nothing when its plan was admitted; when its
 * estimate refused it, the refusal by name and red, and, on the scheduled pass of main alone, the dated claim
 * Maintain reads (tools/watch/src/infrastructure/scheduled-needs.ts), written before the judge's report is exported.
 */
export function refusedCommand(job: Job): number {
  const { workspace, out } = job;
  workspace.remove(OBSERVATION);
  const text = workspace.read(REFUSAL);
  if (text === null) {
    out.write('plan du passage complet admis : aucun refus par son estimation\n');
    return 0;
  }
  const refusal = parseJson(RefusalRecord, text);
  if ('failure' in refusal) throw new Error(REFUSAL + ' : ' + refusal.failure);
  const repository = new GitRepository(job.root);
  const output = job.env.GITHUB_OUTPUT;
  if (output !== undefined && scheduledOnMain(job, repository)) claim(job, refusal, output, repository);
  out.write(`porte de test hébergée : ${refusal.reason}\n`);
  return 1;
}

/** Whether the job is the scheduled full pass of main, on the commit it checked out. */
function scheduledOnMain({ env }: Job, repository: GitRepository): boolean {
  return (
    env.GITHUB_ACTIONS === 'true' &&
    env.GITHUB_JOB === 'mutation-full' &&
    env.GITHUB_EVENT_NAME === 'schedule' &&
    env.GITHUB_WORKFLOW_REF === 'cdeust/architect-os/.github/workflows/mutation-full.yml@refs/heads/main' &&
    /^[1-9][0-9]{0,31}$/.test(String(env.GITHUB_RUN_ID)) &&
    /^[1-9][0-9]{0,31}$/.test(String(env.GITHUB_RUN_ATTEMPT)) &&
    env.GITHUB_SHA === repository.commits().head
  );
}

/** The dated claim of the refused pass, and its digest in the output of the step. */
function claim(job: Job, refusal: RefusalRecord, output: string, repository: GitRepository): void {
  const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: commit } = job.env;
  const { now } = job;
  const changed = repository.lastChanged(DECIDES);
  const body =
    JSON.stringify({
      version: 1,
      workflow: 'mutation-full.yml',
      job: 'mutation-full',
      run,
      attempt,
      commit,
      kind: 'refused-by-estimate',
      observedUtcDay: now.toISOString().slice(0, 10),
      lanes: refusal.lanes,
      estimateMs: refusal.estimateMs,
      hourMs: refusal.hourMs,
      lowerBounds: refusal.lowerBounds,
      throughput: refusal.throughput,
      standing: changed > now.getTime() / 1000 - WEEK_S,
    }) + '\n';
  job.workspace.append(output, 'mutation_observation_sha256=' + sha256(body) + '\n');
  job.workspace.replace(OBSERVATION, body);
}
