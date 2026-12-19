import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { Then, When, type IWorld } from '@cucumber/cucumber';
import type { Question } from '../../src/application/operator-answers.js';
import {
  askOperator,
  operatorAccepts,
  type IntentTerminal,
} from '../../src/infrastructure/operator-terminal.js';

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

/** A terminal whose input gives `chunks` one by one, and whose error output keeps what the host shows. */
function terminal(chunks: readonly string[], change = ''): IntentTerminal & { shown: () => string } {
  let shown = '';
  const input = Object.assign(Readable.from(chunks.map((chunk) => Buffer.from(chunk))), {
    isTTY: change !== 'input redirected',
  });
  return {
    ...(change === 'no input' ? {} : { stdin: input }),
    stderr: {
      isTTY: change !== 'error output redirected',
      write(text: string) {
        shown += text;
        return true;
      },
    },
    shown: () => shown,
  };
}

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
  const at = terminal(chunks, change);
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

Then('the answer is refused with {string}', function (this: World, code: string) {
  const { answer: sent, refusal, accepted } = answered(this);
  assert.equal(refusal, code);
  assert.equal(sent, undefined);
  assert.equal(accepted, undefined);
});

When(
  'the operator gives {string} in one chunk to a gate, then to the question {string} of the options {string}',
  async function (this: World, chunk: string, header: string, labels: string) {
    const at = terminal([chunk.replaceAll('\\n', '\n')]);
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

async function gate(world: World, chunks: readonly string[], change = '') {
  const at = terminal(chunks, change);
  const answered: Answered = { shown: '' };
  try {
    answered.accepted = await operatorAccepts(at, '# Specification: demo\n', 'Type accept: ', SPEC_GATE);
  } catch (error) {
    answered.refusal = (error as Error).message;
  }
  answered.shown = at.shown();
  world.state['answered'] = answered;
}

When(
  'the operator types {string} at the gate of the specification',
  async function (this: World, word: string) {
    await gate(this, [`${word}\n`]);
  },
);

When('the gate of the specification is asked with {string}', async function (this: World, change: string) {
  await gate(this, change === 'input closed before a line' ? [] : ['accept\n'], change);
});

Then('the gate is {word}', function (this: World, outcome: string) {
  const { accepted, refusal, shown } = answered(this);
  assert.equal(refusal, undefined);
  assert.equal(accepted, outcome === 'passed');
  // The document, then the host's prompt on its own line.
  assert.equal(shown, '# Specification: demo\n\nType accept: ');
});
