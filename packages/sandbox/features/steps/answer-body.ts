import assert from 'node:assert/strict';
import { answerBody, type AnswerBody } from '../../src/answer-body.js';
import { Then, When, stored, type SandboxWorld } from './helpers.js';

/** Gives `chunks` in order to the body of an answer of `status`, and keeps the body and what came. */
function comes(world: SandboxWorld, status: number, chunks: readonly Buffer[]): void {
  const body = answerBody(status);
  for (const chunk of chunks) body.add(chunk);
  world.state['answerBody'] = body;
  world.state['answerChunks'] = chunks;
}

const body = (world: SandboxWorld) => stored<AnswerBody>(world, 'answerBody');
const spaces = (count: number) => Buffer.from(' '.repeat(count));

When(
  'an answer of status {int} comes in chunks of {int} and {int} bytes of {string}',
  function (status: number, first: number, second: number, text: string) {
    comes(this, status, [Buffer.from(text.repeat(first)), Buffer.from(text.repeat(second))]);
  },
);

When(
  'an answer of status {int} comes in chunks of {int} spaces, then {string}',
  function (status: number, count: number, last: string) {
    comes(this, status, [spaces(count), Buffer.from(last)]);
  },
);

When(
  'an answer of status {int} comes in the chunks {string}, {string}, {int} spaces, then {int} spaces',
  function (status: number, first: string, second: string, third: number, fourth: number) {
    comes(this, status, [Buffer.from(first), Buffer.from(second), spaces(third), spaces(fourth)]);
  },
);

When(
  'an answer of status {int} comes as the bytes of {string} cut after byte {int}',
  function (status: number, text: string, at: number) {
    const bytes = Buffer.from(text);
    comes(this, status, [bytes.subarray(0, at), bytes.subarray(at)]);
  },
);

When(
  'an answer of status {int} comes as the bytes of {string} with its {string} the byte 0xff',
  function (status: number, text: string, marker: string) {
    const at = text.indexOf(marker);
    const bytes = [
      Buffer.from(text.slice(0, at)),
      Buffer.from([0xff]),
      Buffer.from(text.slice(at + marker.length)),
    ];
    comes(this, status, bytes);
  },
);

Then('the body keeps {int} bytes, and reads as a text', function (count: number) {
  assert.equal(body(this).bytes().length, count);
  assert.equal(body(this).text(), body(this).bytes().toString('utf8'));
});

Then('the body keeps {int} bytes, and is not read', function (count: number) {
  assert.equal(body(this).bytes().length, count);
  assert.equal(body(this).text(), null);
});

Then('the body reads {string}', function (text: string) {
  assert.equal(body(this).text(), text);
});

Then('the body keeps the bytes that came', function () {
  assert.deepEqual(body(this).bytes(), Buffer.concat(stored<Buffer[]>(this, 'answerChunks')));
});
