// @ts-check
import './require-run.mjs';
import { deliverDependencies, runHostedDelivery } from '../tools/deliver/src/main.ts';
import { restoreHostedBuild } from './restore-hosted-build.mjs';

export async function publishHostedBuild() {
  const { APP_SLUG, GH_TOKEN } = process.env;
  delete process.env.GH_TOKEN;
  if (APP_SLUG !== 'aos-livraison-cdeust' || !GH_TOKEN || GH_TOKEN === process.env.GITHUB_TOKEN)
    throw Error('BUILD_APP_INVALID');
  // The trusted launcher reconstructs admission with its read token. Neither Git nor a
  // downloaded bundle supplies a credential or a Gate command to the publisher.
  const restored = await restoreHostedBuild();
  const deps = deliverDependencies(process);
  return runHostedDelivery({ ...deps, env: { ...deps.env, GH_TOKEN } }, restored);
}

if (import.meta.main) {
  try {
    process.exitCode = await publishHostedBuild();
  } catch {
    // No raw exception or private admission crosses the process boundary.
    console.error('BUILD_PUBLICATION_FAILED');
    process.exitCode = 1;
  }
}
