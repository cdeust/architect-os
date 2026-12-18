// The answers queued for the fake upstream of `auth-proxy.ts` (`../upstream-answer.ts`): refusals of the API, hostile
// copies of one, and bodies that test how the relay reads them (journal 284).
import assert from 'node:assert/strict';
import { JSON_TYPE, nextAnswers } from '../upstream-answer.js';
import { Given, Then, stored, withComposedCredentials } from './helpers.js';

Given(
  'the upstream answers the next request with {int} and the body {string}, its <padding> as many {string} as make {int} bytes',
  function (status: number, body: string, fill: string, bytes: number) {
    const padding = fill.repeat(bytes - Buffer.byteLength(body.replace('<padding>', '')));
    nextAnswers(this).push({ status, headers: JSON_TYPE, body: body.replace('<padding>', padding) });
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and the body {string} in two pieces, cut inside its {string}',
  function (status: number, id: string, body: string, character: string) {
    const bytes = Buffer.from(body);
    const cut = Buffer.byteLength(body.slice(0, body.indexOf(character))) + 1;
    const pieces = [bytes.subarray(0, cut), bytes.subarray(cut)];
    nextAnswers(this).push({ status, headers: { ...JSON_TYPE, 'request-id': id }, body, pieces });
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and the body {string}',
  function (status: number, id: string, body: string) {
    nextAnswers(this).push({
      status,
      headers: { ...JSON_TYPE, 'request-id': id },
      body: withComposedCredentials(body),
    });
  },
);

Given(
  'the upstream answers the next request with {int}, no request-id and the body {string}',
  function (status: number, body: string) {
    nextAnswers(this).push({ status, headers: JSON_TYPE, body: withComposedCredentials(body) });
  },
);

Given(
  'the upstream answers the next request with {int} and an error whose message is {int} times {string}',
  function (status: number, times: number, text: string) {
    const body = JSON.stringify({
      type: 'error',
      error: { type: 'invalid_request_error', message: text.repeat(times) },
      request_id: 'req_big',
    });
    nextAnswers(this).push({ status, headers: JSON_TYPE, body });
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and an error body of {int} bytes',
  function (status: number, id: string, bytes: number) {
    const head = '{"type":"error","error":{"type":"invalid_request_error","message":"';
    const body = `${head}${'a'.repeat(bytes - head.length - 3)}"}}`;
    nextAnswers(this).push({ status, headers: { ...JSON_TYPE, 'request-id': id }, body });
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and the body {string} whose {string} is the byte 0xff, with its content-length',
  function (status: number, id: string, body: string, marker: string) {
    const at = body.indexOf(marker);
    const bytes = Buffer.concat([
      Buffer.from(body.slice(0, at)),
      Buffer.from([0xff]),
      Buffer.from(body.slice(at + marker.length)),
    ]);
    this.state['upstreamBytes'] = bytes;
    const headers = { ...JSON_TYPE, 'request-id': id, 'content-length': String(bytes.length) };
    nextAnswers(this).push({ status, headers, body, pieces: [bytes] });
  },
);

Then('the proxy response body is the bytes the upstream sent, read as UTF-8', function () {
  const { response } = stored<{ response?: { text: string } }>(this, 'proxy');
  assert.equal(response?.text, stored<Buffer>(this, 'upstreamBytes').toString('utf8'));
});
