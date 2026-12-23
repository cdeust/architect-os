import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { commonTokens, declareFactoryPlugin, PluginKind, type Injector } from '@stryker-mutator/api/plugin';
import {
  DryRunStatus,
  MutantRunStatus,
  type DryRunOptions,
  type DryRunResult,
  type MutantRunResult,
  type TestRunner,
} from '@stryker-mutator/api/test-runner';
import { strykerPlugins as cucumberPlugins } from '@stryker-mutator/cucumber-runner';
import { FIRST_RUN, FIRST_RUN_TIMES } from './first-run.js';
import { inventoryIgnorer } from './mutation-lot-ignorer.js';
import { gateReportPath } from './report-paths.js';

/**
 * The Cucumber runner of Stryker, kept for its first run alone: it says which scenarios ran which mutant, and how long
 * each took. A mutant is answered at once and unread: the gate runs each one itself, on its own text
 * (mutant-judge.ts).
 */
export function firstRunOnly(
  runner: Pick<Required<TestRunner>, 'init' | 'dryRun'>,
  record: (times: { elapsedMs: number; scenarios: Record<string, number> }) => void,
): TestRunner {
  return {
    capabilities: () => ({ reloadEnvironment: true }),
    init: async () => runner.init(),
    async dryRun(options: DryRunOptions): Promise<DryRunResult> {
      const started = performance.now();
      const result = await runner.dryRun(options);
      if (result.status === DryRunStatus.Complete)
        record({
          elapsedMs: performance.now() - started,
          scenarios: Object.fromEntries(result.tests.map(({ id, timeSpentMs }) => [id, timeSpentMs])),
        });
      return result;
    },
    mutantRun: async (): Promise<MutantRunResult> => ({ status: MutantRunStatus.Survived, nrOfTests: 0 }),
  };
}

function gateFirstRun(injector: Injector) {
  const path = gateReportPath(process.env, FIRST_RUN_TIMES);
  // The one plugin @stryker-mutator/cucumber-runner declares, its test runner (dist/src/index.js).
  const [cucumber] = cucumberPlugins;
  return firstRunOnly(cucumber!.factory(injector as never) as Required<TestRunner>, (times) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(times));
  });
}
gateFirstRun.inject = [commonTokens.injector] as const;

/** The mutants outside the inventory are not instrumented: what they would cover decides nothing. */
export function readPartIgnorer(root: string, manifest: string) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  return inventoryIgnorer(root, JSON.parse(decoder.decode(readFileSync(manifest))).lots);
}

export const strykerPlugins = [
  declareFactoryPlugin(PluginKind.TestRunner, 'gate-first-run', gateFirstRun as never),
  declareFactoryPlugin(PluginKind.Ignore, 'gate-lots', () =>
    readPartIgnorer(process.cwd(), gateReportPath(process.env, FIRST_RUN)),
  ),
];
