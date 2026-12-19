// A display over the shard's Messages stream, not the gate-linux decisions or its artifact.
import { appendFileSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { getWorstTestStepResult, TestStepResultStatus } from '@cucumber/messages';

const checked = (value) => {
  if (!value) throw new Error('incomplete Cucumber shard');
  return value;
};
const clean = (name) => name.replace(/\s+/gu, ' ').replace(/\p{C}/gu, '�').trim();
const markup = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Keep names, declared step ids, live attempts and the two result sets, not event bodies or attachments.
async function readSummary(path) {
  const names = new Map(),
    cases = new Map(),
    active = new Map(),
    completed = new Set();
  const found = { FAILED: new Map(), UNDEFINED: new Map() };
  let run,
    finish,
    nonPassing = false;
  const input = createReadStream(path, 'utf8');
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      checked(!finish);
      const {
        pickle,
        testCase,
        testRunStarted,
        testCaseStarted,
        testStepFinished,
        testCaseFinished,
        testRunFinished,
      } = JSON.parse(line);
      if (testRunStarted) {
        checked(!run);
        run = checked(testRunStarted.id);
      }
      if (pickle) {
        checked(typeof pickle.name === 'string');
        names.set(checked(pickle.id), clean(pickle.name));
      }
      if (testCase)
        cases.set(checked(testCase.id), {
          pickle: checked(testCase.pickleId),
          steps: testCase.testSteps.map((step) => checked(step.id)),
        });
      if (testCaseStarted) {
        checked(run && !active.has(testCaseStarted.id) && !completed.has(testCaseStarted.id));
        const { pickle, steps } = checked(cases.get(testCaseStarted.testCaseId));
        checked(steps.length && names.has(pickle));
        active.set(checked(testCaseStarted.id), { pickle, remaining: new Set(steps), statuses: new Set() });
      }
      if (testStepFinished) {
        const attempt = checked(active.get(testStepFinished.testCaseStartedId));
        const status = testStepFinished.testStepResult.status;
        checked(
          attempt.remaining.delete(testStepFinished.testStepId) &&
            Object.hasOwn(TestStepResultStatus, status),
        );
        attempt.statuses.add(status);
      }
      if (testCaseFinished) {
        const id = testCaseFinished.testCaseStartedId;
        const { pickle, remaining, statuses } = checked(active.get(id));
        checked(!remaining.size);
        const { status } = getWorstTestStepResult([...statuses].map((status) => ({ status })));
        if (Object.hasOwn(found, status)) found[status].set(pickle, names.get(pickle));
        if (status !== 'PASSED') nonPassing = true;
        active.delete(id);
        completed.add(id);
      }
      if (testRunFinished) {
        checked(
          run && run === testRunFinished.testRunStartedId && typeof testRunFinished.success === 'boolean',
        );
        finish = testRunFinished;
      }
    }
    checked(finish && !active.size && completed.size);
    // A hook-only failure or nonpassing status other than these two is not a green 0/0.
    checked(found.FAILED.size || found.UNDEFINED.size || (finish.success && !nonPassing));
    return [found.FAILED, found.UNDEFINED];
  } finally {
    lines.close();
    input.destroy();
  }
}

export async function publishCucumberSummary(path, summaryPath) {
  const report = await readSummary(path).catch(() => undefined);
  const text = report
    ? `failed: ${report[0].size} | undefined: ${report[1].size}`
    : 'Scenario diagnostics unavailable';
  const names =
    report?.flatMap((set, i) =>
      [...set.values()].map((name) => `${i === 0 ? 'failed' : 'undefined'}: ${name}`),
    ) ?? [];
  if (summaryPath) {
    try {
      appendFileSync(
        summaryPath,
        `## Cucumber shard\n\n<pre>${[text, ...names].map(markup).join('\n')}</pre>\n\nCollection only; gate-linux judges the reports.\n`,
      );
    } catch {
      /* The annotation is still available. */
    }
  }
  const level = !report || names.length ? 'warning' : 'notice';
  const escaped = [text, ...names].join('\n').replaceAll('%', '%25').replaceAll('\n', '%0A');
  process.stdout.write(`::${level} title=Cucumber shard::${escaped}\n`);
}
