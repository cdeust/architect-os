import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseDefects, readErrorBase, serializeErrorBase, type ErrorBase } from '@architect-os/sandbox';
import { Given, Then, ROOT, stored } from './helpers.js';

const STEPS = join(ROOT, 'steps');

/** The outcome of the record of a step folder of the repository, `undefined` when it has none. */
function outcome(name: string): 'passed' | 'refused' | undefined {
  const record = join(STEPS, name, 'record.json');
  if (lstatSync(record, { throwIfNoEntry: false })?.isFile() !== true) return undefined;
  return (JSON.parse(readFileSync(record, 'utf8')) as { outcome: 'passed' | 'refused' }).outcome;
}

/** The step folders of the repository with that outcome, in the order of their names. */
const withOutcome = (wanted: 'passed' | 'refused') =>
  readdirSync(STEPS)
    .sort()
    .filter((name) => outcome(name) === wanted);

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

const COPIES: Record<string, () => unknown> = {
  'an entry seen in the first two refused steps, no check': () => {
    const [first, second] = withOutcome('refused');
    return { version: 1, reflected: [first, second], entries: [entry([first!, second!])] };
  },
  'an entry seen in the first two refused steps, and its check': () => {
    const [first, second] = withOutcome('refused');
    return {
      version: 1,
      reflected: [first, second],
      entries: [
        {
          ...entry([first!, second!]),
          check: { name: 'e-0001', command: ['npx', 'cucumber-js', 'features/x.feature'], limitSeconds: 300 },
        },
      ],
    };
  },
  'a reflected step that has no step folder': () => ({ ...committed(), reflected: ['absent-step'] }),
  'a reflected step that passed': () => ({ ...committed(), reflected: [withOutcome('passed')[0]] }),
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
  assert.deepEqual(baseDefects(loaded(stored<string>(this, 'gateBase')), outcome), []);
});

Then('the base of errors owes the gate {string}', function (reason: string) {
  const [first, second] = withOutcome('refused');
  const expected = reason
    .replace('<first>', first!)
    .replace('<second>', second!)
    .replace('<passed>', withOutcome('passed')[0]!);
  assert.deepEqual(baseDefects(loaded(stored<string>(this, 'gateBase')), outcome), [expected]);
});

Then('the base of errors is refused at the gate, because {string}', function (reason: string) {
  const base = readErrorBase(stored<string>(this, 'gateBase'));
  assert.equal(typeof base, 'string', 'the base is accepted');
  assert.ok((base as string).includes(reason), String(base));
});
