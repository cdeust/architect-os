import assert from 'node:assert/strict';
import {
  errorTypeOf,
  modelOf,
  refusalText,
  refusalsOf,
  refusalsSentence,
  requestSecrets,
  upstreamReason,
} from '../../src/upstream-reason.js';
import { Then, When, stored, withComposedCredentials } from './helpers.js';

/** A text of a table cell, its credential shapes composed at run time. */
const expanded = withComposedCredentials;

When(
  'I read the reason of the error body {string} with the request-id header {string} and the credential sent {string}',
  function (body: string, header: string, secret: string) {
    this.state['reason'] = upstreamReason(
      expanded(body),
      header === '-' ? undefined : header,
      requestSecrets([secret]),
    );
  },
);

Then('the reason is:', function (json: string) {
  assert.deepEqual(stored(this, 'reason'), JSON.parse(expanded(json)));
});

const typeOf = (body: string) =>
  errorTypeOf((JSON.parse(expanded(body)) as { error: { type: unknown } }).error.type, requestSecrets([]));

Then('the error type of {string} is {string}', function (body: string, type: string) {
  assert.equal(typeOf(body), type);
});

Then('the error type of {string} is absent', function (body: string) {
  assert.equal(typeOf(body), undefined);
});

Then(
  'the error type of a type of {int} times {string} is {int} times {string} then {string}, quoted',
  function (times: number, text: string, kept: number, same: string, cut: string) {
    assert.equal(errorTypeOf(text.repeat(times), requestSecrets([])), `"${same.repeat(kept)}${cut}"`);
  },
);

When('I read the refusals of the usage lines:', function (lines: string) {
  this.state['refusals'] = refusalsOf(expanded(lines).split('\n'));
});

Then('the refusals are {int}, the last read {string}', function (count: number, last: string) {
  assert.deepEqual(stored(this, 'refusals'), { count, last });
});

Then('no refusal is counted', function () {
  assert.deepEqual(stored(this, 'refusals'), { count: 0 });
});

Then('the operator reads {string}', function (sentence: string) {
  assert.equal(refusalsSentence(stored(this, 'refusals'), 'of this command'), sentence);
});

Then('the operator reads nothing', function () {
  assert.equal(refusalsSentence(stored(this, 'refusals'), 'of this command'), undefined);
});

When(
  'I read the reason of an error whose message is {int} times {string}',
  function (times: number, text: string) {
    this.state['reason'] = upstreamReason(
      JSON.stringify({ error: { message: text.repeat(times) } }),
      undefined,
      requestSecrets([]),
    );
  },
);

Then(
  'the reason keeps the message {int} times {string} and {string}, quoted',
  function (times: number, text: string, cut: string) {
    assert.deepEqual(stored(this, 'reason'), { error_message: `"${text.repeat(times)}${cut}"` });
  },
);

When(
  'I read the refusals of a usage line whose message is the quote of {int} times {string}',
  function (times: number, text: string) {
    const line = { status: 400, error_message: JSON.stringify(text.repeat(times)) };
    this.state['refusals'] = refusalsOf([JSON.stringify(line)]);
  },
);

Then(
  'a usage line whose {word} is {int} times {string} reads {string}',
  function (key: string, times: number, text: string, expected: string) {
    const value = text.repeat(times);
    assert.equal(refusalText({ status: 400, [key]: value }), expected.replace('<value>', value));
  },
);

When(
  'I read the reason of an error whose message is {int} times {string} then {string}, with the credential sent {string}',
  function (times: number, text: string, tail: string, secret: string) {
    const body = JSON.stringify({ error: { message: `${text.repeat(times)}${tail}` } });
    this.state['reason'] = upstreamReason(body, undefined, requestSecrets([secret]));
  },
);

Then('the reason withholds the message for the credential', function () {
  assert.deepEqual(stored(this, 'reason'), { error_message_withheld: 'credential' });
});

When(
  'I read the reason of an error whose message is {int} times {string} then a credential sent of {int} times {string}',
  function (times: number, text: string, length: number, part: string) {
    const secret = part.repeat(length);
    const body = JSON.stringify({ error: { message: `${text.repeat(times)}${secret}` } });
    this.state['reason'] = upstreamReason(body, undefined, requestSecrets([secret]));
  },
);

const typeSent = (body: string, secret: string) =>
  errorTypeOf((JSON.parse(body) as { error: { type: unknown } }).error.type, requestSecrets([secret]));

Then(
  'the error type of {string} with the credential sent {string} is absent',
  function (body: string, secret: string) {
    assert.equal(typeSent(body, secret), undefined);
  },
);

Then(
  'the error type of {string} with the credential sent {string} is {string}',
  function (body: string, secret: string, type: string) {
    assert.equal(typeSent(body, secret), type);
  },
);

When(
  'I read the reason of an error whose message is {int} times {string} then the JSON string {string}, with the credential sent {string}',
  function (times: number, text: string, json: string, secret: string) {
    const body = JSON.stringify({ error: { message: `${text.repeat(times)}${JSON.parse(json) as string}` } });
    this.state['reason'] = upstreamReason(body, undefined, requestSecrets([secret]));
  },
);

Then(
  'the error type of {int} times {string} then the JSON string {string}, with the credential sent {string}, is absent',
  function (times: number, text: string, json: string, secret: string) {
    assert.equal(
      errorTypeOf(`${text.repeat(times)}${JSON.parse(json) as string}`, requestSecrets([secret])),
      undefined,
    );
  },
);

Then(
  'the model of the answer {string}, with the credential sent {string}, is kept as {string}',
  function (answer: string, secret: string, kept: string) {
    const { model } = JSON.parse(expanded(answer)) as { model?: unknown };
    assert.deepEqual(modelOf(model, requestSecrets([secret])), JSON.parse(kept));
  },
);

Then('the model of {int} times {string} is kept as it is', function (times: number, text: string) {
  assert.deepEqual(modelOf(text.repeat(times), requestSecrets([])), { model: text.repeat(times) });
});

Then(
  'the model of {int} times {string} is kept as {int} times {string} then {string}, quoted',
  function (times: number, text: string, kept: number, same: string, cut: string) {
    const model = `"${same.repeat(kept)}${cut}"`;
    assert.deepEqual(modelOf(text.repeat(times), requestSecrets([])), { model });
  },
);

Then(
  'the model of {int} times {string} then {string}, with the credential sent {string}, is not kept',
  function (times: number, text: string, tail: string, secret: string) {
    assert.deepEqual(modelOf(`${text.repeat(times)}${tail}`, requestSecrets([secret])), {});
  },
);
