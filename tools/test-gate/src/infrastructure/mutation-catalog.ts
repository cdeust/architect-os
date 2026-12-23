import { loadConfiguration, loadSources } from '@cucumber/cucumber/api';

/**
 * The scenarios of the suite under a profile of cucumber.mjs, `<feature>:<line>`, in the order Cucumber runs them: the
 * default profile is the functional suite, `mutation` the scenarios that may see a mutant. Read from the features
 * themselves, never from what a run says it played.
 */
export async function catalog(root: string, profile: 'default' | 'mutation'): Promise<readonly string[]> {
  const environment = { cwd: root };
  const { runConfiguration } = await loadConfiguration({ profiles: [profile] }, environment);
  const { plan, errors } = await loadSources(runConfiguration.sources, environment);
  if (errors.length > 0 || plan.length === 0)
    throw new Error(`profil Cucumber ${profile} incomplet ou illisible`);
  const scenarios = plan.map(({ uri, location }) => uri + ':' + location.line);
  if (new Set(scenarios).size !== scenarios.length)
    throw new Error('scénario répété sous le profil ' + profile);
  return scenarios;
}
