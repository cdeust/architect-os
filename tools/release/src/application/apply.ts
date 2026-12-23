// The changes of a plan, once its versions were tried and production authorised (journal, §422). A version is live, then
// seen from outside, then recorded: a run stopped on the way can be started again.
import { standing, type Change } from '../domain/channel.js';
import type { Forge } from '../domain/ports.js';
import { installable, known, ReleaseRefusal } from '../domain/version.js';
import { liveIn, plan, type Plan, type Request } from './plan.js';

export type Log = (event: string, facts: Readonly<Record<string, unknown>>) => void;

export interface Apply {
  readonly forge: Forge;
  readonly request: Request;
  /** The changes that were tried, and authorised, and from where. */
  readonly decided: Pick<Plan, 'changes' | 'since' | 'approvals'>;
  readonly log: Log;
  /** Waits before the address users follow is read again. */
  readonly pause: () => Promise<void>;
}

/**
 * Users are sent to the version, seen from outside, without a token. GitHub gives no delay for it: the address is read
 * until it is served, each wait says so, and the time limit of the job ends a wait that never does. The version is then
 * live and not recorded, which the next run finds first (`catchUp`).
 */
async function servedToUsers({ forge, pause, log }: Apply, tag: string): Promise<void> {
  while ((await forge.latestForUsers()) !== tag) {
    log('release-not-served', { tag });
    await pause();
  }
}

/** Users follow the mark of GitHub. A run stopped between the mark and its record left one behind: it comes first. */
async function catchUp(input: Apply, records: readonly Change[]): Promise<void> {
  const {
    forge,
    request: { environment, run },
    log,
  } = input;
  const recorded = standing(records);
  const tag = (await liveIn(forge, environment)).at(-1);
  if (tag === undefined || tag === recorded.at(-1)) return;
  const change: Change = { tag, reason: recorded.includes(tag) ? 'rollback' : 'deploy' };
  await servedToUsers(input, tag);
  await forge.record(environment, known(await forge.versions(), tag), change, run);
  log('release-caught-up', { environment, ...change });
}

/**
 * Decides again: an authorisation may come days later, and what was tried may no longer be what is due. False when it
 * is live already, which is what the second attempt of a run finds. GitHub keeps an approval for as long as the run,
 * so it is good once: it is given after the plan, and any change of production after that plan, this one or a rollback
 * of it, has the owner asked again.
 */
async function stillDue(input: Apply, records: readonly Change[]): Promise<boolean> {
  const { forge, request, decided } = input;
  const again = await plan(forge, request);
  if (again.changes.length === 0) return false;
  if (JSON.stringify(again.changes) !== JSON.stringify(decided.changes))
    throw new ReleaseRefusal('PLAN_CHANGED');
  if (!again.authorise) return true;
  if (again.approvals <= decided.approvals) throw new ReleaseRefusal('PRODUCTION_NOT_AUTHORISED');
  if (records.length !== decided.since) throw new ReleaseRefusal('AUTHORISATION_USED');
  return true;
}

export async function apply(input: Apply): Promise<void> {
  const { forge, request, decided, log } = input;
  const { environment, run } = request;
  const records = await forge.records(environment);
  await catchUp(input, records);
  if (!(await stillDue(input, records))) return log('release-nothing-due', { environment });
  for (const change of decided.changes) {
    const versions = await forge.versions();
    const version = installable(versions, change.tag);
    const left = (await liveIn(forge, environment)).at(-1);
    if (environment === 'production') {
      await forge.recommend(version);
      await servedToUsers(input, change.tag);
      if (change.reason === 'rollback') await forge.withdraw(known(versions, left!));
    }
    await forge.record(environment, version, change, run);
    log('release-live', { environment, ...change, commit: version.commit, left: left ?? null });
  }
}
