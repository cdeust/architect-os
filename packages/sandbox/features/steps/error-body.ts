import assert from 'node:assert/strict';
import { errorBody, type ErrorBody } from '../../src/error-body.js';
import { Then, When, stored, type SandboxWorld } from './helpers.js';

/** Gives `chunks` in order to the body of a refused answer, and keeps the body and what came. */
function comes(world: SandboxWorld, chunks: readonly Buffer[]): void {
  const body = errorBody();
  for (const chunk of chunks) body.add(chunk);
  world.state['errorBody'] = body;
  world.state['errorChunks'] = chunks;
}

const body = (world: SandboxWorld) => stored<ErrorBody>(world, 'errorBody');
const spaces = (count: number) => Buffer.from(' '.repeat(count));

When(
  'an error body comes in chunks of {int} and {int} bytes of {string}',
  function (first: number, second: number, text: string) {
    comes(this, [Buffer.from(text.repeat(first)), Buffer.from(text.repeat(second))]);
  },
);

When('an error body comes in chunks of {int} spaces, then {string}', function (count: number, last: string) {
  comes(this, [spaces(count), Buffer.from(last)]);
});

When(
  'an error body comes in the chunks {string}, {string}, {int} spaces, then {int} spaces',
  function (first: string, second: string, third: number, fourth: number) {
    comes(this, [Buffer.from(first), Buffer.from(second), spaces(third), spaces(fourth)]);
  },
);

When(
  'an error body comes as the bytes of {string} cut after byte {int}',
  function (text: string, at: number) {
    const bytes = Buffer.from(text);
    comes(this, [bytes.subarray(0, at), bytes.subarray(at)]);
  },
);

When(
  'an error body comes as the bytes of {string} with its {string} the byte 0xff',
  function (text: string, marker: string) {
    const at = text.indexOf(marker);
    const bytes = [
      Buffer.from(text.slice(0, at)),
      Buffer.from([0xff]),
      Buffer.from(text.slice(at + marker.length)),
    ];
    comes(this, bytes);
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
  assert.deepEqual(body(this).bytes(), Buffer.concat(stored<Buffer[]>(this, 'errorChunks')));
});
