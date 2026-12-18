// The answers of the fake upstream of `auth-proxy.ts` that test how the relay reads a body: whole for a 2xx answer, up
// to its bound for an error, and decoded once, whatever the chunks it came in (journal 284).
import { Given } from './helpers.js';
import { JSON_TYPE, scenario } from './auth-proxy.js';

Given(
  'the upstream answers the next request with {int} and the body {string}, its <padding> as many {string} as make {int} bytes',
  function (status: number, body: string, fill: string, bytes: number) {
    const padding = fill.repeat(bytes - Buffer.byteLength(body.replace('<padding>', '')));
    scenario(this).next.push({ status, headers: JSON_TYPE, body: body.replace('<padding>', padding) });
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and the body {string} in two pieces, cut inside its {string}',
  function (status: number, id: string, body: string, character: string) {
    const bytes = Buffer.from(body);
    const cut = Buffer.byteLength(body.slice(0, body.indexOf(character))) + 1;
    const pieces = [bytes.subarray(0, cut), bytes.subarray(cut)];
    scenario(this).next.push({ status, headers: { ...JSON_TYPE, 'request-id': id }, body, pieces });
  },
);

Given(
  'the upstream answers the next request with {int}, the request-id {string} and in two pieces the body {string} then spaces to {int} bytes, and {int} spaces more',
  function (status: number, id: string, body: string, bytes: number, more: number) {
    const pieces = [Buffer.from(body.padEnd(bytes, ' ')), Buffer.from(' '.repeat(more))];
    scenario(this).next.push({ status, headers: { ...JSON_TYPE, 'request-id': id }, body, pieces });
  },
);
