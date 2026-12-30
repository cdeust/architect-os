// Phase 4 of the delivery: the wait for the run of the trial branch.
import { ciState } from '../domain/ci.js';
import type { CiProgress, CiRun, Clock, Forge, Progress, Repository } from '../domain/ports.js';
import type { CiRequirement } from '../domain/target.js';
import type { Stop } from './options.js';
import { refreshAnswered } from './remote.js';

/** What the wait asks. */
interface CiPorts {
  readonly forge: Forge;
  readonly clock: Clock;
  readonly repository: Repository;
  readonly progress: Progress;
}

/** The CI a target declares, the trial branch whose push starts its run, and what the delivery asked of it. */
export interface Awaited {
  requirement: CiRequirement;
  trial: string;
  asked: CiProgress;
}

/**
 * Phase 4: the run of the workflow of the target for this commit, asked `pollSeconds` apart until it decides. Nothing
 * counts the questions. A fact ends the wait when the verdict can no longer come: the trial branch is not at the commit
 * any more, jobs were stopped for another reason than a missing machine, or the forge refuses to start them again.
 */
export async function awaitCi(
  hash: string,
  { requirement: ci, trial, asked }: Awaited,
  pollSeconds: number,
  { forge, clock, repository, progress }: CiPorts,
): Promise<Stop | undefined> {
  const groups = Object.values(ci.dependencies ?? {});
  const jobNames = groups.some((group) => group.plannedProducers !== undefined)
    ? 'all'
    : [...ci.jobs, ...groups.flatMap((group) => group.producers)];
  let requestedAttempt: number | undefined;
  let unnumberedRerunPending = false;
  let refused: CiRun | undefined;
  for (;;) {
    if (asked.polls > 0) await clock.sleep(pollSeconds);
    asked.polls++;
    const run = forge.run(hash, ci.workflow, trial, jobNames);
    if (run === 'unanswered') {
      progress.waiting("la forge n'a pas répondu");
      continue;
    }
    if (run === undefined) {
      const tip = forge.tipOf(trial);
      if (tip === 'unanswered') {
        progress.waiting("la forge n'a pas répondu");
        continue;
      }
      if (tip !== hash) {
        await refreshAnswered({ repository, clock, progress }, pollSeconds);
        if (repository.remoteHead(trial) !== hash)
          return { phase: 'CI', reason: 'une branche distante a bougé' };
      }
      progress.waiting('aucun run pour le moment');
      continue;
    }
    asked.run = run.id;
    if (asked.attempts === 0) asked.attempts = 1;
    // The forge can still show the completed attempt immediately after accepting the rerun request.
    if (!run.completed) unnumberedRerunPending = false;
    if (unnumberedRerunPending || (run.attempt ?? 0) <= (requestedAttempt ?? Number.NEGATIVE_INFINITY))
      continue;
    const state = ciState(run, ci.jobs, ci.dependencies);
    if (state === 'green') return undefined;
    if (state === 'failed') return { phase: 'CI', reason: 'CI rouge' };
    if (state === 'stopped') return { phase: 'CI', reason: 'CI arrêtée sans verdict' };
    if (state === 'waiting') {
      progress.waiting(
        run.completed ? "le run est fini, un de ses jobs n'a pas encore de résultat" : 'la CI est en cours',
      );
      continue;
    }
    // The forge also refuses a run that somebody has just started again. The attempt read after the refusal tells: the
    // same one, still ended, is a refusal that no other question changes.
    if (refused !== undefined && refused.attempt === run.attempt)
      return { phase: 'CI', reason: 'la forge refuse de relancer la CI' };
    progress.waiting("GitHub n'a pas trouvé de machine, le job doit repartir");
    const answer = forge.rerunFailed(run.id);
    refused = answer === 'refused' ? run : undefined;
    if (answer === 'started') {
      requestedAttempt = run.attempt;
      unnumberedRerunPending = requestedAttempt === undefined;
      asked.attempts++;
    }
  }
}
