import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  baseDefects,
  committedSteps,
  committedTree,
  readErrorBase,
  serializeErrorBase,
  type CommittedStep,
  type ErrorBase,
} from '@architect-os/sandbox';
import { installedWorkspace } from '../support/installed-workspace.js';
import { Given, Then, ROOT, stored } from './helpers.js';

let steps: Map<string, CommittedStep> | undefined;

/**
 * The step folders the commit of HEAD of the installed checkout records, by name, read once per process: never the
 * disk, where a staging folder or an untracked one is no published step (Stryker's copy has no git history).
 */
function committedFolders(): Map<string, CommittedStep> {
  steps ??= new Map(
    committedSteps(committedTree(installedWorkspace, ['steps'])).map((step) => [step.name, step]),
  );
  return steps;
}

/** The outcome of the record of a committed step folder, `undefined` when it has none. */
function outcome(name: string): 'passed' | 'refused' | undefined {
  const record = committedFolders().get(name)?.record;
  if (record === undefined) return undefined;
  return (JSON.parse(record) as { outcome: 'passed' | 'refused' }).outcome;
}

/** The committed step folders with that outcome, in the order of their names. */
const withOutcome = (wanted: 'passed' | 'refused') =>
  [...committedFolders().keys()].sort().filter((name) => outcome(name) === wanted);

const committed = (): ErrorBase => {
  const base = readErrorBase(readFileSync(join(ROOT, 'reflection', 'errors.json'), 'utf8'));
  assert.equal(typeof base, 'object', `the committed base is refused: ${String(base)}`);
  return base as ErrorBase;
};

const entry = (seen: string[]) => ({
  id: 'E-0001',
  class: 'technique' as const,
  phases: ['build' as const],
  tags: [],
  defect: 'a diagram left as it was',
  rule: 'change the diagram with the code',
  foundBy: 'two reviews',
  cause: 'no check',
  seen,
});

/** Every check argv run by at least one committed `steps/<name>/step.json`. */
function committedCheckCommands(): Set<string> {
  const commands = new Set<string>();
  for (const { step: text } of committedFolders().values()) {
    if (text === undefined) continue;
    const step = JSON.parse(text) as { checks?: { command?: string[] }[] };
    for (const check of step.checks ?? []) {
      if (Array.isArray(check.command)) commands.add(JSON.stringify(check.command));
    }
  }
  return commands;
}

const provenanceOf = (steps: readonly string[]) =>
  steps.map((step) => ({
    step,
    promptSha256: 'c'.repeat(64),
    model: 'claude-opus-5-5',
    costUsd: 0.25,
  }));

const COPIES: Record<string, () => unknown> = {
  'an entry seen in the first two refused steps, no check': () => {
    const [first, second] = withOutcome('refused');
    const reflected = [first!, second!];
    return { version: 1, reflected, provenance: provenanceOf(reflected), entries: [entry(reflected)] };
  },
  'an entry seen in the first two refused steps, and its check': () => {
    const [first, second] = withOutcome('refused');
    const reflected = [first!, second!];
    return {
      version: 1,
      reflected,
      provenance: provenanceOf(reflected),
      entries: [
        {
          ...entry(reflected),
          check: { name: 'e-0001', command: ['npx', 'prettier', '--check', '.'], limitSeconds: 300 },
        },
      ],
    };
  },
  'an entry seen in the first two refused steps, with a check no step policy runs': () => {
    const [first, second] = withOutcome('refused');
    const reflected = [first!, second!];
    return {
      version: 1,
      reflected,
      provenance: provenanceOf(reflected),
      entries: [
        {
          ...entry(reflected),
          check: {
            name: 'e-0001',
            command: ['npx', 'cucumber-js', 'features/not-in-any-policy.feature'],
            limitSeconds: 300,
          },
        },
      ],
    };
  },
  'a reflected step that has no step folder': () => ({
    ...committed(),
    reflected: ['absent-step'],
    provenance: provenanceOf(['absent-step']),
  }),
  'a reflected step that passed': () => {
    const step = withOutcome('passed')[0]!;
    return { ...committed(), reflected: [step], provenance: provenanceOf([step]) };
  },
  'an unknown field': () => ({ ...committed(), note: 'x' }),
};

Given('the committed base of errors, read against the step folders of the repository', function () {
  this.state['gateBase'] = readFileSync(join(ROOT, 'reflection', 'errors.json'), 'utf8');
});

Given(
  'a copy of the committed base of errors with {}, read against the step folders of the repository',
  function (defect: string) {
    const copy = COPIES[defect];
    assert.ok(copy, `no copy named "${defect}"`);
    this.state['gateBase'] = `${JSON.stringify(copy(), null, 2)}\n`;
  },
);

const loaded = (text: string): ErrorBase => {
  const base = readErrorBase(text);
  assert.equal(typeof base, 'object', `the base is refused: ${String(base)}`);
  assert.equal(serializeErrorBase(base as ErrorBase), text);
  return base as ErrorBase;
};

Then('the base of errors owes the gate nothing', function () {
  const commands = committedCheckCommands();
  assert.deepEqual(
    baseDefects(loaded(stored<string>(this, 'gateBase')), outcome, (cmd) =>
      commands.has(JSON.stringify(cmd)),
    ),
    [],
  );
});

Then('the base of errors owes the gate {string}', function (reason: string) {
  const [first, second] = withOutcome('refused');
  const expected = reason
    .replace('<first>', first!)
    .replace('<second>', second!)
    .replace('<passed>', withOutcome('passed')[0]!);
  const commands = committedCheckCommands();
  assert.deepEqual(
    baseDefects(loaded(stored<string>(this, 'gateBase')), outcome, (cmd) =>
      commands.has(JSON.stringify(cmd)),
    ),
    [expected],
  );
});

Then('the base of errors is refused at the gate, because {string}', function (reason: string) {
  const base = readErrorBase(stored<string>(this, 'gateBase'));
  assert.equal(typeof base, 'string', 'the base is accepted');
  assert.ok((base as string).includes(reason), String(base));
});
