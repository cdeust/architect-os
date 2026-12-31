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
