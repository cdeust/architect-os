import { watch } from 'node:fs';
import type { GateRepository } from './repository.js';

// A run of cucumber-js that stays where a scenario puts it, on the fixture suite, and the bound that stops it there.

/** The file that such a run writes once it is where it stays. */
const REACHED = 'reached';

/** The addition of `src/math.mjs` of the fixture suite, and what never ends in its place, without giving the thread back. */
export const HOLDS_THE_THREAD = [
  'a + b',
  `(process.getBuiltinModule('node:fs').writeFileSync('${REACHED}', ''), (() => { for (;;); })())`,
] as const;

/** Leaves in `repo` one scenario that waits for a file, one that passes, one that adds, and one more: gives their places. */
export function heldSpecs(repo: GateRepository): string[] {
  const steps = ['a step that waits for a file', 'a passing step', 'a step with value 3', 'a passing step'];
  const scenarios = steps.map((step) => `  Scenario: ${step}\n    Given ${step}\n`);
  repo.write('specs/held.feature', ['Feature: Held\n', ...scenarios].join('\n'));
  repo.write(
    'specs/steps/held.mjs',
    [
      "import { readFile } from 'node:fs/promises';",
      "import { Given } from '@cucumber/cucumber';",
      "Given('a step that waits for a file', async () => void (await readFile('cucumber.mjs')));",
      '',
    ].join('\n'),
  );
  return steps.map((_, index) => `specs/held.feature:${3 + 3 * index}`);
}

/**
 * What the third run of a suite does once its one scenario has passed: a hook of the whole run fails, or the process does
 * not end, its report complete.
 */
export const AFTER_ITS_SCENARIO = {
  'its last hook fails': "AfterAll(() => { throw new Error('fixture cleanup failure'); });",
  'its process never ends': `process.once('beforeExit', () => { writeFileSync('${REACHED}', ''); setInterval(() => {}, 1_000); });`,
} as const;

/** Leaves in `repo` one scenario that adds, and passes on any text in the third run, which then does `after`: gives its place. */
export function brokenAfterTheThird(repo: GateRepository, after: keyof typeof AFTER_ITS_SCENARIO): string[] {
  repo.write(
    'specs/third.feature',
    'Feature: Third\n\n  Scenario: a sum\n    Given a sum, but the third time\n',
  );
  repo.write(
    'specs/steps/third.mjs',
    [
      "import assert from 'node:assert/strict';",
      "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';",
      "import { AfterAll, Given } from '@cucumber/cucumber';",
      "import { sum } from '../../src/math.mjs';",
      "appendFileSync('starts', '.');",
      "const third = readFileSync('starts', 'utf8').length === 3;",
      "Given('a sum, but the third time', () => third || assert.equal(sum(3, 0), 3));",
      `if (third) ${AFTER_ITS_SCENARIO[after]}`,
      '',
    ].join('\n'),
  );
  return ['specs/third.feature:3'];
}

/** The third run of `repo` never comes to a scenario: it stays where it loads its steps. */
export function heldAtTheThirdStart(repo: GateRepository): void {
  repo.write(
    'specs/steps/third.mjs',
    [
      "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';",
      "appendFileSync('starts', '.');",
      "if (readFileSync('starts', 'utf8').length === 3) {",
      `  writeFileSync('${REACHED}', '');`,
      '  await new Promise(() => setInterval(() => {}, 1_000));',
      '}',
      '',
    ].join('\n'),
  );
}

/** One bound that a run was given, and how it ended. */
export interface HeldBound {
  readonly ms: number;
  end?: 'stopped' | 'lifted';
}

/** The bounds of the runs in `repo`: one stops its run when this one says that it is there, so no clock decides it. */
export function boundsIn(repo: GateRepository): {
  readonly held: HeldBound[];
  readonly bound: (ms: number, stop: () => void) => () => void;
} {
  const held: HeldBound[] = [];
  const bound = (ms: number, stop: () => void) => {
    const own: HeldBound = { ms };
    held.push(own);
    const there = () => {
      if (own.end !== undefined || !repo.exists(REACHED)) return;
      repo.remove(REACHED);
      own.end = 'stopped';
      stop();
    };
    const seen = watch(repo.dir, there);
    there();
    return () => {
      seen.close();
      own.end ??= 'lifted';
    };
  };
  return { held, bound };
}
