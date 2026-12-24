import assert from 'node:assert/strict';
import { constants } from 'node:buffer';
import { requestSecrets, type RequestSecrets } from '../../src/upstream-reason.js';
import { usageReader, type Usage } from '../../src/usage-reader.js';
import { Then, When, stored, withComposedCredentials } from './helpers.js';

/** The usage of an answer whose bytes come in these chunks. */
function read(contentType: string, chunks: Iterable<Buffer>, secrets = requestSecrets([])): Usage {
  const reader = usageReader(contentType, secrets);
  for (const chunk of chunks) reader.add(chunk);
  return reader.end();
}
const usageOf = (contentType: string, body: string, secrets: RequestSecrets): Usage =>
  read(contentType, [Buffer.from(body)], secrets);

When('I read the usage of an {string} body {string}', function (contentType: string, body: string) {
  this.state['usage'] = usageOf(contentType, body, requestSecrets([]));
});

When(
  'I read the usage, the credential {string} sent, of an {string} body {string}',
  function (credential: string, contentType: string, body: string) {
    this.state['usage'] = usageOf(contentType, withComposedCredentials(body), requestSecrets([credential]));
  },
);

When('I read the usage of a server-sent-events body:', function (body: string) {
  this.state['usage'] = usageOf('text/event-stream', body, requestSecrets([]));
});

When(
  'I read the usage, the credential {string} sent, of a server-sent-events body:',
  function (credential: string, body: string) {
    this.state['usage'] = usageOf('text/event-stream', body, requestSecrets([credential]));
  },
);

Then('the usage is {string}', function (json: string) {
  assert.deepEqual(stored(this, 'usage'), JSON.parse(json));
});

const COUNTS =
  '"input_tokens":3,"cache_read_input_tokens":5,"cache_creation_input_tokens":4,' +
  '"cache_creation":{"ephemeral_5m_input_tokens":1,"ephemeral_1h_input_tokens":3},"output_tokens"';
/** Each kind of answer: what comes before the text of the model, and what comes after it. */
const ANSWERS: Record<string, { type: string; before: string; after: string }> = {
  'a JSON answer': {
    type: 'application/json',
    before:
      '{"id":"msg_1","type":"message","model":"claude-opus-5-5","content":[{"type":"text","text":"é \\"{[,:',
    after: `\\\\"}],"stop_reason":null,"usage":{${COUNTS}:7}}`,
  },
  'a stream': {
    type: 'text/event-stream; charset=utf-8',
    before:
      `event: message_start\r\ndata: {"type":"message_start","message":{"model":"claude-opus-5-5","usage":{${COUNTS}:1}}}\r\n\r\n` +
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"é \\"{[,:',
    after:
      '\\\\"}}\n\ndate: {"type":"message_delta","usage":{"output_tokens":9}}\ndata: {"type":"message_delta","usage":{"output_tokens":7}}\n\ndata: {"type":"message_stop"}\n\n',
  },
};

function* cut(bytes: Buffer, size: number): Generator<Buffer> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

Then(
  /^(a JSON answer|a stream) gives the same usage whole and in chunks of 1 to 64 bytes: '(.*)'$/,
  function (answer: string, usage: string) {
    const { type, before, after } = ANSWERS[answer]!;
    const bytes = Buffer.from(before + after);
    assert.deepEqual(read(type, [bytes]), JSON.parse(usage));
    for (let size = 1; size <= 64; size += 1)
      assert.deepEqual(read(type, cut(bytes, size)), JSON.parse(usage), `chunks of ${size} bytes`);
  },
);

/** More text than a string of Node can hold, in chunks that are all the same mebibyte. */
function* endless(before: string, after: string): Generator<Buffer> {
  const mebibyte = Buffer.alloc(1024 * 1024, 'a');
  yield Buffer.from(before);
  for (let sent = 0; sent <= constants.MAX_STRING_LENGTH; sent += mebibyte.length) yield mebibyte;
  yield Buffer.from(after);
}

Then(
  /^(a JSON answer|a stream) with more text than a string of Node can hold gives '(.*)'$/,
  function (answer: string, usage: string) {
    const { type, before, after } = ANSWERS[answer]!;
    assert.deepEqual(read(type, endless(before, after)), JSON.parse(usage));
  },
);

Then(
  /^an answer whose model takes (\d+) bytes of JSON (names its model|names no model)$/,
  function (bytes: string, outcome: string) {
    const model = 'm'.repeat(Number(bytes) - '"" '.length);
    const { model: kept, ...counts } = read('application/json', [
      Buffer.from(`{"model":"${model}" ,"usage":{"input_tokens":3}}`),
    ]);
    assert.equal(kept === undefined ? 'names no model' : 'names its model', outcome);
    assert.deepEqual(counts, { input_tokens: 3 });
  },
);
