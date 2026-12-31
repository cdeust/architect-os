// What cuts a request of the OpenAI host, and the rows it leaves in the journal of the job. The endpoints are in memory.
import { accessToken, build, server, urls } from './openai-api.mjs';

export const refused = { message: 'HOSTED_OPENAI_RESPONSE_REFUSED' };
export const reserved = (request) => ({ request, counted: 3 });
export const closed = (request) => ({ request, unanswered: 'usage unknown' });
export const answered = (request, id, model = build) => ({
  request,
  id,
  model,
  inputTokens: 3,
  outputTokens: 2,
});
export const failed = (code, where = 'code') =>
  Object.assign(Error(accessToken), where === 'cause' ? { cause: { code } } : { code });
export const soon = { 'retry-after-ms': '1' };
export const answers =
  (status, headers = soon) =>
  () =>
    new Response(accessToken, { status, headers });
/** A reply whose connection is lost after this text. */
export const lostAfter =
  (text, type = 'text/event-stream', error = failed('ECONNRESET')) =>
  () => {
    const body = new ReadableStream({
      start: (controller) => controller.enqueue(Buffer.from(text)),
      pull: (controller) => controller.error(error),
    });
    return new Response(body, { headers: { 'content-type': type } });
  };
export const throws = (error) => () => {
  throw error;
};
/** Plays independent cases together: each one waits before it sends its request again. */
export const each = (cases, play) => Promise.all(cases.map(play));

/** The endpoints, where the first requests to the one of this index fail one after the other. */
export function failing(env, index, failures, options) {
  const stand = server(env, options);
  const tried = [];
  const transport = async (url, init) => {
    if (url !== urls[index]) return stand.transport(url, init);
    tried.push(init);
    const failure = failures.shift();
    return failure ? failure(init) : stand.transport(url, init);
  };
  return { ...stand, transport, tried };
}

/** A stream of these events, which the server then closes, or whose connection is lost. */
export const streamOf =
  (events, end = 'closed') =>
  () => {
    const text = events.map(([label, data]) => `event: ${label}\ndata: ${JSON.stringify(data)}\n\n`).join('');
    if (end === 'lost') return lostAfter(text)();
    return new Response(text, { headers: { 'content-type': 'text/event-stream' } });
  };
/** The event of an answer that failed: https://developers.openai.com/api/reference/resources/responses/streaming-events */
export const failedWith = (error, used) => {
  const usage = used && { input_tokens: 3, output_tokens: 1, total_tokens: 4 };
  const response = { model: build, status: 'failed', error, usage: usage ?? null };
  return ['response.failed', { type: 'response.failed', response }];
};
