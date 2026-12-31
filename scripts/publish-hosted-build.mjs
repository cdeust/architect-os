// @ts-check
import './require-run.mjs';
import { deliverDependencies, runHostedDelivery } from '../tools/deliver/src/main.ts';
// The build of the loop that hosted-build.mjs loads: its source would be another class.
import { BuildDispatchRefusal } from '../tools/loop/dist/src/main.js';
import { jobTarget } from './hosted-target.mjs';
import { restoreHostedBuild } from './restore-hosted-build.mjs';

async function publishHostedBuild() {
  const { APP_SLUG, GH_TOKEN } = process.env;
  delete process.env.GH_TOKEN;
  if (!APP_SLUG || APP_SLUG !== jobTarget().application || !GH_TOKEN || GH_TOKEN === process.env.GITHUB_TOKEN)
    throw Error('BUILD_APP_INVALID');
  // The trusted launcher reconstructs admission with its read token. Neither Git nor a
  // downloaded bundle supplies a credential or a Gate command to the publisher.
  const restored = await restoreHostedBuild();
  const deps = deliverDependencies(process);
  return runHostedDelivery({ ...deps, env: { ...deps.env, GH_TOKEN } }, restored);
}

/**
 * The entry of the job. Its log says why it stopped before Deliver, which names its own stops (BuildDeliveryRefusal). The
 * admission is read again first, so it is the one that sees `main` or the branch of the Step moved during the trial. No
 * other text of an exception crosses the process boundary: it can hold a private admission or a word of the candidate.
 */
export async function runPublisher() {
  try {
    return await publishHostedBuild();
  } catch (error) {
    console.error(error instanceof BuildDispatchRefusal ? error.code : 'BUILD_PUBLICATION_FAILED');
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runPublisher();
