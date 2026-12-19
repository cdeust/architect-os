import assert from 'node:assert/strict';
import { Then, When, type IWorld } from '@cucumber/cucumber';
import type { Question } from '../../src/application/operator-answers.js';
import {
  askOperator,
  operatorAccepts,
  type IntentTerminal,
} from '../../src/infrastructure/operator-terminal.js';
import { typist, type Typing, type Typist } from '../../../../packages/sandbox/features/typist.js';

type World = IWorld & { state: Record<string, unknown> };
const SPEC_GATE = { terminal: 'SPEC_DEFINE_TERMINAL_REQUIRED', unread: 'SPEC_DEFINE_UNREAD' };
interface Answered {
  answer?: { selected: string[]; freeform: string };
  refusal?: string;
  accepted?: boolean;
  shown: string;
}

/** The hidden characters a scenario names by a placeholder, composed here: no source file holds one. */
const HIDDEN: Record<string, string> = { '<RLO>': '‮', '<ZWSP>': '​', '<RLM>': '‏' };
const composed = (text: string) => text.replace(/<RLO>|<ZWSP>|<RLM>/g, (name) => HIDDEN[name]!);

/** The quoted lines of a step, `"a", "b"`, as the operator types them, each ended by a line feed. */
function typedLines(list: string): string[] {
  return [...list.matchAll(/"([^"]*)"/g)].map(([, line]) => `${line}\n`);
}

/**
 * A terminal at which the operator types as `typing` says, unless `change` takes the terminal away; its error output
 * keeps what the host shows, the typed lines left out.
 */
function terminal(typing: Typing, change = ''): IntentTerminal & { shown: () => string; typed: Typist } {
  let shown = '';
  const typed = typist({ ...typing, redirected: change === 'input redirected' });
  return {
    ...(change === 'no input' ? {} : { stdin: typed.stdin }),
    stderr: {
      isTTY: change !== 'error output redirected',
      write(text: string) {
        shown += text;
        return typed.stderr.write(text);
      },
    },
    shown: () => shown,
    typed,
  };
}

/** The lines of a question, typed before it is asked: what a question reads may be typed ahead (journal §333). */
const ahead = (chunks: readonly string[]): Typing => ({ entries: [], ahead: chunks.join('') });

function question(header: string, labels: string | null, several = false, described?: string): Question {
  const descriptions = described?.split(', ').map(composed);
  return {
    kind: 'ask_user',
    question_id: 'clarification',
    header: composed(header),
    description: 'Answer for the requester.',
    options:
      labels === null
        ? null
        : labels.split(', ').map((label, at) => ({
            label: composed(label),
            ...(descriptions ? { description: descriptions[at] } : {}),
          })),
    multi_select: several,
  };
}

async function answer(world: World, chunks: readonly string[], asked: Question, change = '') {
  const at = terminal(ahead(chunks), change);
  const answered: Answered = { shown: '' };
  try {
    answered.answer = await askOperator(at, asked);
  } catch (error) {
    answered.refusal = (error as Error).message;
  }
  answered.shown = at.shown();
  world.state['answered'] = answered;
}

const answered = (world: World) => world.state['answered'] as Answered;

When(
  /^the operator types (.+) to the question "([^"]*)" of the options "([^"]*)"$/,
  async function (this: World, lines: string, header: string, labels: string) {
    await answer(this, typedLines(lines), question(header, labels));
  },
);

When(
  'the operator types {string} to the question {string} of the options {string} with several choices',
  async function (this: World, line: string, header: string, labels: string) {
    await answer(this, [`${line}\n`], question(header, labels, true));
  },
);

When(
  'the operator types {string} then {string} to the question {string} of the options {string} with several choices',
  async function (this: World, first: string, then: string, header: string, labels: string) {
    await answer(this, [`${first}\n`, `${then}\n`], question(header, labels, true));
  },
);

When(
  'the operator types {string} to the question {string} of no option',
  async function (this: World, line: string, header: string) {
    await answer(this, [`${line}\n`], question(header, null));
  },
);

When(
  'the operator types {string} to the question {string} of the options {string} described {string}',
  async function (this: World, line: string, header: string, labels: string, described: string) {
    await answer(this, [`${line}\n`], question(header, labels, false, described));
  },
);

When(
  'the operator answers the question {string} with {string}',
  async function (this: World, header: string, change: string) {
    const chunks =
      change === 'input closed before a line'
        ? ['1']
        : change === 'a line past 4096 bytes'
          ? ['x'.repeat(4097) + '\n']
          : ['1\n'];
    await answer(this, chunks, question(header, 'First, Second'), change);
  },
);

Then(
  'the host sends the selection {string} and the words {string}',
  function (this: World, selected: string, words: string) {
    const { answer: sent, refusal } = answered(this);
    assert.equal(refusal, undefined);
    assert.deepEqual(sent, { selected: selected === '' ? [] : selected.split(', '), freeform: words });
  },
);

Then('the terminal shows {string} once', function (this: World, text: string) {
  const { shown } = answered(this);
  assert.equal(shown.split(text).length - 1, 1, shown);
});

Then('the terminal shows the question, on its own line:', function (this: World, question: string) {
  // The question starts on a line of its own and ends with a line feed; nothing else was shown.
  assert.equal(answered(this).shown, `\n${question}\n`);
});

Then('the answer is refused with {string}', function (this: World, code: string) {
  const { answer: sent, refusal, accepted } = answered(this);
  assert.equal(refusal, code);
  assert.equal(sent, undefined);
  assert.equal(accepted, undefined);
});

When(
  'the operator gives {string} in one chunk to a gate, then to the question {string} of the options {string}',
  async function (this: World, chunk: string, header: string, labels: string) {
    const at = terminal({ entries: [chunk.replaceAll('\\n', '\n')] });
    const accepted = await operatorAccepts(at, 'spec.md\n', 'Type accept: ', SPEC_GATE);
    const sent = await askOperator(at, question(header, labels));
    this.state['answered'] = { accepted, answer: sent, shown: at.shown() } satisfies Answered;
  },
);

Then(
  'the gate is passed and the host sends the selection {string}',
  function (this: World, selected: string) {
    const { accepted, answer: sent } = answered(this);
    assert.equal(accepted, true);
    assert.deepEqual(sent, { selected: [selected], freeform: '' });
  },
);

async function gate(world: World, typing: Typing, change = '') {
  const at = terminal(typing, change);
  const answered: Answered = { shown: '' };
  try {
    answered.accepted = await operatorAccepts(at, '# Specification: demo\n', 'Type accept: ', SPEC_GATE);
  } catch (error) {
    answered.refusal = (error as Error).message;
  }
  answered.shown = at.shown();
  world.state['answered'] = answered;
  world.state['typist'] = at.typed;
}

When(
  'the operator types {string} at the gate of the specification',
  async function (this: World, word: string) {
    await gate(this, { entries: [`${word}\n`] });
  },
);

When('the gate of the specification is asked with {string}', async function (this: World, change: string) {
  await gate(this, { entries: change === 'input closed before a line' ? [] : ['accept\n'] }, change);
});

Then('the gate is {word}', function (this: World, outcome: string) {
  const { accepted, refusal, shown } = answered(this);
  assert.equal(refusal, undefined);
  assert.equal(accepted, outcome === 'passed');
  // The document, then the host's prompt on its own line.
  assert.equal(shown, '# Specification: demo\n\nType accept: ');
});

When(
  'the operator types {string} at the gate of the specification, then {string} once it asks again',
  async function (this: World, first: string, then: string) {
    await gate(this, { entries: [`${first.replaceAll('<SP>', ' ')}\n`, `${then}\n`] });
  },
);

Then('the gate is passed after asking {int} times', function (this: World, asked: number) {
  const { accepted, refusal, shown } = answered(this);
  assert.equal(refusal, undefined);
  assert.equal(accepted, true);
  assert.equal(shown, '# Specification: demo\n\n' + 'Type accept: '.repeat(asked));
});

/**
 * The reviewer's case (journal §333): one chunk answers the question and goes on, before the gate shows the
 * specification; the gate drops it, then reads what is typed once it asked, or the end of the input.
 */
When(
  'the operator types {string} in one chunk to the question {string} of the options {string}, then {string} at the gate',
  async function (this: World, chunk: string, header: string, labels: string, word: string) {
    const at = terminal({ entries: [chunk.replaceAll('\\n', '\n'), ...(word === '' ? [] : [`${word}\n`])] });
    const answered: Answered = { shown: '' };
    answered.answer = await askOperator(at, question(header, labels));
    try {
      answered.accepted = await operatorAccepts(at, '# Specification: demo\n', 'Type accept: ', SPEC_GATE);
    } catch (error) {
      answered.refusal = (error as Error).message;
    }
    answered.shown = at.shown();
    this.state['answered'] = answered;
  },
);

When(
  'the terminal held {string} unread when the gate of the specification asks',
  async function (this: World, raw: string) {
    await gate(this, { entries: [], held: raw.replaceAll('\\n', '\n') });
  },
);

When(
  'the terminal held {string} unread when the gate of the specification asks, then {string} is typed',
  async function (this: World, raw: string, word: string) {
    await gate(this, { entries: [`${word}\n`], held: raw.replaceAll('\\n', '\n') });
  },
);

When(
  'the terminal fails with {string} while the gate of the specification drops what it held',
  async function (this: World, message: string) {
    await gate(this, { entries: ['accept\n'], held: 'accept\n', heldFails: message });
  },
);

Then(
  'the gate is {word} with the selection {string}',
  function (this: World, outcome: string, selected: string) {
    const { accepted, refusal, answer: sent } = answered(this);
    assert.equal(refusal, undefined);
    assert.equal(accepted, outcome === 'passed');
    assert.deepEqual(sent, { selected: [selected], freeform: '' });
  },
);

Then(
  'the gate refuses with {string} after the selection {string}',
  function (this: World, code: string, selected: string) {
    const { accepted, refusal, answer: sent } = answered(this);
    assert.equal(refusal, code);
    assert.equal(accepted, undefined);
    assert.deepEqual(sent, { selected: [selected], freeform: '' });
  },
);
