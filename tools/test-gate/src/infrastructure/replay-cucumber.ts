import type * as cucumber from '@cucumber/cucumber/api';
import type { IRunEnvironment } from '@cucumber/cucumber/api';

/**
 * Scenarios `<feature>:<line>` as Cucumber takes them, one path for each feature with every line of it: Cucumber looks
 * for the files of each path it is given, so the paths grow with the features and not with the scenarios.
 */
export function byFeature(locations: readonly string[]): string[] {
  const paths = new Map<string, string>();
  for (const location of locations) {
    const line = location.lastIndexOf(':');
    const feature = location.slice(0, line);
    paths.set(feature, (paths.get(feature) ?? feature) + location.slice(line));
  }
  return [...paths.values()];
}

/** Runs the scenarios `args` name and no other. `begun` is called when they begin, every step file loaded. */
export async function runReplayCucumber(
  args: readonly string[],
  stderr: { write(text: string): unknown },
  engine: Pick<typeof cucumber, 'loadConfiguration' | 'loadSources' | 'runCucumber'>,
  environment: IRunEnvironment = {},
  discover = false,
  begun: () => void = () => {},
): Promise<number> {
  const refuse = (issue: string) => {
    stderr.write('AOS_REPLAY_SELECTION: ' + issue + '\n');
    return 2;
  };
  const [profile, report, ...locations] = args;
  if (!profile || !report || locations.length === 0) return refuse('arguments de rejeu invalides');
  const prepared = await (async () => {
    const { runConfiguration } = await engine.loadConfiguration(
      {
        profiles: [profile],
        provided: { paths: byFeature(locations), format: ['message:' + report] },
      },
      environment,
    );
    if (runConfiguration.sources.shard || (runConfiguration.plugins?.specifiers.length ?? 0) !== 0)
      return null;
    const sources = await engine.loadSources(runConfiguration.sources, environment);
    return { runConfiguration, ...sources };
  })().catch(() => undefined);
  if (prepared === undefined) return refuse('précontrôle Cucumber impossible');
  if (prepared === null) return refuse('profil de rejeu invalide');

  const { plan, errors, runConfiguration } = prepared;
  const expected = new Set(locations);
  const actual = new Set(plan.map(({ uri, location }) => uri + ':' + location.line));
  const extra = [...actual].find((location) => !expected.has(location));
  const missing = [...expected].find((location) => !actual.has(location));
  if (errors.length !== 0) return refuse('sources de rejeu illisibles');
  if (extra !== undefined) return refuse('scénario de rejeu inattendu : ' + extra);
  if (missing !== undefined) return refuse('scénario de rejeu manquant : ' + missing);
  if (actual.size !== plan.length) return refuse('scénario de rejeu répété');
  const { retry, dryRun, failFast, parallel } = runConfiguration.runtime;
  if (retry !== 0 || dryRun || failFast || parallel !== 0) return refuse('profil de rejeu invalide');

  const formats = runConfiguration.formats.files;
  if (Object.keys(formats).length !== 1 || formats[report] !== 'message')
    return refuse('rapport Messages de rejeu invalide');
  if (discover) runConfiguration.runtime.failFast = true;
  stderr.write('AOS_REPLAY_PLAN_VALID\n');
  try {
    const { success } = await engine.runCucumber(runConfiguration, environment, ({ testRunStarted }) => {
      if (testRunStarted !== undefined) begun();
    });
    return success ? 0 : 1;
  } catch (error) {
    stderr.write('AOS_REPLAY_EXECUTION: ' + String(error) + '\n');
    return 1;
  }
}
