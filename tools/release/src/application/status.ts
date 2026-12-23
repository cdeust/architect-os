// What is live in each environment, and what a rollback would go back to (journal, §422). It changes nothing.
import { ENVIRONMENTS, standing } from '../domain/channel.js';
import type { Forge } from '../domain/ports.js';
import { faultOf } from '../domain/version.js';
import type { Log } from './apply.js';
import { liveIn } from './plan.js';

/** One line on the log for each environment. True when each live version can be installed and is the recorded one. */
export async function status(forge: Forge, log: Log): Promise<boolean> {
  const versions = await forge.versions();
  let sound = true;
  for (const environment of ENVIRONMENTS) {
    const [live = null, previous = null] = (await liveIn(forge, environment)).reverse();
    const recorded = standing(await forge.records(environment)).at(-1) ?? null;
    const fault = live === null ? null : (faultOf(versions, live)?.message ?? null);
    log('release-status', { environment, live, previous, recorded, fault });
    if (fault !== null || recorded !== live) sound = false;
  }
  return sound;
}
