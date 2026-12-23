import {
  parseEnvelope,
  Envelope,
  type GherkinDocument,
  type Hook,
  type Location,
  type Pickle,
  type PickleStep,
  type TestCase,
  type TestCaseStarted,
  type TestStepResult,
} from '@cucumber/messages';
import type { Attempt, CucumberRun, ExecutedPickle, StepOutcome } from '../domain/run.js';
import type { ReadFailure } from '../domain/violation.js';
import { identitiesOf } from './gherkin.js';

// Envelope shapes and parseEnvelope: node_modules/@cucumber/messages/dist/esm/src/messages.d.ts and parseEnvelope.d.ts.
// A report whose references do not resolve (a pickle without its document, a test case without its pickle) is not
// a cucumber-js 12.9.0 report: the lookups below then throw, and the throw becomes a ReadFailure.

function hookName(hook: Hook | undefined): string {
  const reference = (hook as Hook).sourceReference;
  return `hook ${reference.uri}:${(reference.location as Location).line}`;
}

function index(envelopes: readonly Envelope[]) {
  const documents = new Map<string, GherkinDocument>();
  const pickles = new Map<string, Pickle>();
  const testCases = new Map<string, TestCase>();
  const hooks = new Map<string, Hook>();
  const started: TestCaseStarted[] = [];
  const willBeRetried = new Map<string, boolean>();
  const results = new Map<string, TestStepResult>();
  const runHooks = new Map<string, { hookId: string; result?: TestStepResult }>();
  for (const envelope of envelopes) {
    const { gherkinDocument, pickle, testCase, hook, testCaseStarted, testCaseFinished, testStepFinished } =
      envelope;
    const { testRunHookStarted, testRunHookFinished } = envelope;
    if (gherkinDocument !== undefined) documents.set(gherkinDocument.uri as string, gherkinDocument);
    if (pickle !== undefined) pickles.set(pickle.id, pickle);
    if (testCase !== undefined) testCases.set(testCase.id, testCase);
    if (hook !== undefined) hooks.set(hook.id, hook);
    if (testCaseStarted !== undefined) started.push(testCaseStarted);
    if (testCaseFinished !== undefined) {
      willBeRetried.set(testCaseFinished.testCaseStartedId, testCaseFinished.willBeRetried);
    }
    if (testStepFinished !== undefined) {
      const { testCaseStartedId, testStepId, testStepResult } = testStepFinished;
      results.set(`${testCaseStartedId} ${testStepId}`, testStepResult);
    }
    if (testRunHookStarted !== undefined) {
      runHooks.set(testRunHookStarted.id, { hookId: testRunHookStarted.hookId });
    }
    if (testRunHookFinished !== undefined) {
      (runHooks.get(testRunHookFinished.testRunHookStartedId) as { result: TestStepResult }).result =
        testRunHookFinished.result;
    }
  }
  return { documents, pickles, testCases, hooks, started, willBeRetried, results, runHooks };
}

/** How a step or a hook ended; it is missing when the report does not say. */
const ended = (result: TestStepResult | undefined): Pick<StepOutcome, 'status' | 'message'> => ({
  status: result?.status ?? 'MISSING',
  message: result?.message,
});

/**
 * The executed pickles of a Cucumber Messages NDJSON report, restricted to the job scope (`inScope` on the uri).
 * A pickle is executed when it has at least one TestCaseStarted. TestRunFinished.success is never read (doc §7.3).
 */
export function parseCucumberReport(
  text: string,
  inScope: (uri: string) => boolean,
  requireComplete = false,
  observeExecution?: (locations: readonly (string | null)[], completed: boolean) => void,
): CucumberRun | ReadFailure {
  try {
    const lines = text.split('\n').filter((line) => line.trim() !== '');
    const envelopes = Array.of<Envelope>();
    let invalid: unknown;
    for (const line of lines) {
      try {
        const envelope = parseEnvelope(line);
        if (!(envelope instanceof Envelope)) throw new Error('enveloppe Messages non objet');
        envelopes.push(envelope);
      } catch (error) {
        if (observeExecution === undefined) throw error;
        // A torn final envelope does not erase earlier scenario starts from a replay.
        invalid = error;
        break;
      }
    }
    let completed = false;
    if (requireComplete || observeExecution !== undefined) {
      const starts = envelopes
        .map(({ testRunStarted }) => testRunStarted)
        .filter((start) => start !== undefined);
      const finishes = envelopes.filter((envelope) => envelope.testRunFinished !== undefined);
      const id = starts[0]?.id;
      const finish = envelopes.at(-1)?.testRunFinished;
      if (requireComplete || finishes.length !== 0) {
        if (!id || starts.length !== 1 || finishes.length !== 1 || finish === undefined) {
          observeExecution?.([null], true);
          return { failure: 'lot Cucumber sans événement de fin unique' };
        }
        if (id !== finish.testRunStartedId) {
          observeExecution?.([null], true);
          return { failure: 'fin Cucumber rattachée à un autre lot' };
        }
        completed = true;
      }
    }
    const { documents, pickles, testCases, hooks, started, willBeRetried, results, runHooks } =
      index(envelopes);
    const byUri = new Map<string, Pickle[]>();
    for (const pickle of pickles.values()) byUri.set(pickle.uri, [...(byUri.get(pickle.uri) ?? []), pickle]);
    const identities = new Map<string, string>();
    for (const [uri, list] of byUri) {
      for (const [id, identity] of identitiesOf(documents.get(uri) as GherkinDocument, list))
        identities.set(id, identity);
    }
    const executed = new Map<string, ExecutedPickle & { readonly attempts: Attempt[] }>();
    const locations: (string | null)[] = [];
    for (const start of started) {
      const testCase = testCases.get(start.testCaseId) as TestCase;
      const pickle = pickles.get(testCase.pickleId) as Pickle;
      const steps: StepOutcome[] = testCase.testSteps.map((step) => ({
        name:
          step.pickleStepId === undefined
            ? hookName(hooks.get(step.hookId as string))
            : `step « ${(pickle.steps.find((pickleStep) => pickleStep.id === step.pickleStepId) as PickleStep).text} »`,
        ...ended(results.get(`${start.id} ${step.id}`)),
      }));
      const line = pickle.location?.line;
      const at = line === undefined ? null : { path: pickle.uri, line };
      const entry = executed.get(pickle.id) ?? {
        id: identities.get(pickle.id) as string,
        at,
        name: pickle.name,
        pickleSteps: pickle.steps.length,
        attempts: [],
      };
      entry.attempts.push({
        attempt: start.attempt,
        willBeRetried: willBeRetried.get(start.id) ?? null,
        steps,
      });
      if (inScope(pickle.uri)) {
        locations.push(at && `${at.path}:${at.line}`);
        executed.set(pickle.id, entry);
      }
    }
    observeExecution?.(locations, completed);
    if (invalid !== undefined) throw invalid;
    return {
      pickles: [...executed.values()],
      runHooks: [...runHooks.values()].map(({ hookId, result }) => ({
        name: hookName(hooks.get(hookId)),
        ...ended(result),
      })),
    };
  } catch (error) {
    return { failure: `rapport Cucumber invalide : ${(error as Error).message}` };
  }
}

/** Parse reports separately so Cucumber IDs and documents from different runners never overwrite one another. */
export function parseCucumberShards(
  reports: readonly (string | null)[],
  inScope: (uri: string) => boolean,
): CucumberRun | ReadFailure {
  if (reports.length === 0) return { failure: 'aucun lot Cucumber' };
  const pickles: CucumberRun['pickles'][number][] = [];
  const runHooks: CucumberRun['runHooks'][number][] = [];
  const seen = new Set<string>();
  for (const [index, text] of reports.entries()) {
    const label = 'lot Cucumber ' + (index + 1);
    if (text === null) return { failure: label + ' absent' };
    const run = parseCucumberReport(text, inScope, true);
    if ('failure' in run) return { failure: label + ' : ' + run.failure };
    for (const pickle of run.pickles) {
      if (seen.has(pickle.id))
        return { failure: label + ' : scénario exécuté plusieurs fois : ' + pickle.id };
      seen.add(pickle.id);
      pickles.push(pickle);
    }
    runHooks.push(...run.runHooks);
  }
  return { pickles, runHooks };
}
