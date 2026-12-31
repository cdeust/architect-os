import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';

interface Step {
  if?: unknown;
  run?: string;
  'continue-on-error'?: unknown;
}
interface Workflow {
  jobs: Record<string, { steps?: Step[] }>;
}

const DIRECTORY = join(ROOT, '.github/workflows');
const BUILD = './aos -- npm exec --no -- tsc -b tools/watch';
// An entry of the tool, or npm asked for anything of the watch: npm has several words and options for one script, so a
// command of npm that names the watch starts it, unless it is the build.
const START = /\btools\/watch\/src\/|\bnpm\b.*\bwatch\b/;

/** GitHub reads both extensions. */
const workflowFiles = (names: string[]) => names.filter((name) => /\.ya?ml$/.test(name));
const load = (file: string) => parse(readFileSync(join(DIRECTORY, file), 'utf8')) as Workflow;
const builds = (step: Step) => step.run?.trim() === BUILD;
const starts = (step: Step) => !builds(step) && START.test((step.run ?? '').replace(/\\\n/g, ' '));
const alwaysBuilds = (step: Step) =>
  builds(step) && step.if === undefined && step['continue-on-error'] === undefined;

/** The jobs that start Watch, each one checked. */
function assertBuiltFirst(file: string, { jobs }: Workflow): string[] {
  return Object.entries(jobs).flatMap(([id, { steps = [] }]) => {
    const start = steps.findIndex(starts);
    if (start === -1) return [];
    assert.ok(
      steps.slice(0, start).some(alwaysBuilds),
      `${file}, ${id}: Watch starts without a build before it`,
    );
    return [`${file} ${id}`];
  });
}

const FAULTS: Record<string, (steps: Step[]) => Step[]> = {
  'without its builds': (steps) => steps.filter((step) => !builds(step)),
  'that builds after it starts': (steps) => [
    ...steps.filter((step) => !builds(step)),
    ...steps.filter(builds),
  ],
  'that lets its builds fail': (steps) =>
    steps.map((step) => (builds(step) ? { ...step, 'continue-on-error': true } : step)),
  'that builds on some runs only': (steps) =>
    steps.map((step) => (builds(step) ? { ...step, if: "github.event_name == 'schedule'" } : step)),
};

Then('every hosted job that starts Watch builds it in an earlier step', () => {
  const files = workflowFiles(readdirSync(DIRECTORY));
  const found = files.flatMap((file) => assertBuiltFirst(file, load(file)));
  assert.ok(found.includes('watch.yml watch'), 'the weekly job is not seen');
});

Then(
  'a copy of {string} {string} is refused because Watch is not built first',
  (file: string, fault: string) => {
    const change = FAULTS[fault];
    assert.ok(change, `no fault named ${fault}`);
    const { jobs } = load(file);
    const broken = Object.entries(jobs).map(
      ([id, job]) => [id, { ...job, steps: change(job.steps ?? []) }] as const,
    );
    assert.throws(
      () => assertBuiltFirst(file, { jobs: Object.fromEntries(broken) }),
      /Watch starts without a build before it/,
    );
  },
);

Then('a hosted job that starts Watch by {string} without a build is refused', (run: string) => {
  const steps = [{ run }];
  assert.throws(
    () => assertBuiltFirst('new.yml', { jobs: { new: { steps } } }),
    /Watch starts without a build before it/,
  );
});

Then('a workflow file {string} is one that the rule reads', (name: string) => {
  assert.deepEqual(workflowFiles([name, 'notes.md']), [name]);
});
