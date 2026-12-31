// Host-only, direct API requests. This path never authenticates Codex with an API key.
// https://developers.openai.com/api/docs/guides/chatgpt-api-credits
// https://developers.openai.com/api/docs/guides/token-counting
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { callModel, CutRequest } from '../packages/sandbox/dist/src/model-call.js';
import { readTurn } from '../packages/sandbox/dist/src/responses-conversation.js';
import { ModelMismatch } from '../packages/sandbox/dist/src/responses-proxy.js';
import {
  FailedAnswer,
  readTextReply,
  responsesBody,
  responsesCall,
  textFields,
} from '../packages/sandbox/dist/src/responses-text.js';
import { StateJournal } from '../packages/sandbox/dist/src/state-journal.js';
import { loadHostedModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';
import {
  attempt,
  failureOf,
  identityReply,
  limitOf,
  longestSilence,
  patience,
  SilentRequest,
  untilServed,
} from './openai-retry.mjs';
import { acceptedJson, identifier, workloadIdentity } from './openai-wif.mjs';

const api = 'https://api.openai.com/v1/responses';
const refused = 'HOSTED_OPENAI_RESPONSE_REFUSED';
const decide = provedIn('planning_route');
const positive = z.int().positive();
const unknown = { inputTokens: null };
const id = z.custom(identifier);
// The service account belongs to one project and cannot be used outside it: its token already names the
// organization and the project, so neither is declared again nor sent in a header.
// https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform
// https://developers.openai.com/api/reference/overview#authentication
const grantSchema = z.strictObject({
  version: z.literal(1),
  funding: z.literal('pro-200-grant-only'),
  paidFallback: z.literal(false),
  identityProviderId: id,
  serviceAccountId: id,
  expiresAt: positive,
});
// The rows of the journal of a job.
const reservationSchema = z.strictObject({ request: positive, counted: positive });
const receiptSchema = z.strictObject({
  request: positive,
  id: z.string().min(1),
  model: z.string(),
  inputTokens: positive,
  outputTokens: positive,
});
// A request that ended without an answer. Its usage is unknown, which is not none: the row says so.
const unansweredSchema = z.strictObject({ request: positive, unanswered: z.literal('usage unknown') });
// An answer that came with its usage, and that its turn could not use: one cut short by the model, for instance.
const unusableSchema = z.strictObject({
  request: positive,
  unusable: z.enum(['completed', 'incomplete', 'failed']),
  inputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(),
});

// A dated owner decision, never inferred from an HTTP 200 or an unlocked model. See the runbook:
// OpenAI does not return the source of funds in an inference receipt. No paid balance is admissible.
function authorization(env) {
  try {
    const source = env.AOS_OPENAI_GRANT;
    const grant = grantSchema.parse(JSON.parse(source));
    // No admitted name or value holds a colon: one more is a field given twice.
    if (
      source.split(':').length - 1 !== Object.keys(grant).length ||
      grant.expiresAt <= Date.now() / 1000 ||
      grant.serviceAccountId !== env.AOS_OPENAI_SERVICE_ACCOUNT_ID ||
      grant.identityProviderId !== env.AOS_OPENAI_IDENTITY_PROVIDER_ID
    )
      throw Error();
    return grant;
  } catch {
    throw Error('HOSTED_OPENAI_GRANT_REFUSED');
  }
}

export function openaiEnabled(env) {
  try {
    authorization(env);
    return true;
  } catch {
    return false;
  }
}

// One host process drives a stage. Qualification runs sequentially in the same job, with a
// separate admitted process per replay. Keep every reservation, even for an interrupted stream:
// a request that is sent again has a new one. No figure chosen here bounds the use: the organization holds no paid funds.
function jobBudget(env, grant, models, stop) {
  const name = [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_JOB].join('-');
  const log = new StateJournal(env.ARCHITECT_OS_RUNTIME_ROOT, '${state}/openai/' + name + '.jsonl');
  let requests = 0;
  const unanswered = new Set();
  const ids = new Set();
  // One rule for the rows this process writes and for those an earlier one left. Reservations follow each other. An
  // answer has its own identifier and closes a reservation that is still open; the answers of a panel come in any order.
  // The input it is billed for can be more than the count, which OpenAI does not promise for a compaction: both are kept.
  // A request without an answer, or whose answer is unusable, is closed by a row that says so.
  function admit(row) {
    if ('counted' in row) {
      const { request } = reservationSchema.parse(row);
      if (request !== requests + 1) throw Error();
      requests = request;
      unanswered.add(request);
    } else if ('unanswered' in row || 'unusable' in row) {
      const { request } = ('unusable' in row ? unusableSchema : unansweredSchema).parse(row);
      if (!unanswered.delete(request)) throw Error();
    } else {
      const { request, id, model } = receiptSchema.parse(row);
      if (ids.has(id) || !models.has(model) || !unanswered.delete(request)) throw Error();
      ids.add(id);
    }
  }
  // A journal that no longer says what was spent ends the host, whichever turn found it out.
  function write(rows) {
    try {
      rows.forEach(admit);
      log.append(rows.map((row) => JSON.stringify(row) + '\n').join(''));
    } catch (error) {
      stop.abort();
      throw error;
    }
  }
  const lines = log.read().toString().split('\n');
  try {
    // Each row ends its line: what follows the last one is a row cut while it was written.
    const cut = lines.pop();
    for (const line of lines) admit(JSON.parse(line));
    if (cut || unanswered.size) throw Error();
  } catch {
    throw Error('HOSTED_OPENAI_USAGE_INVALID');
  }
  const available = () =>
    decide('budget_reservation', {
      unexpired: grant.expiresAt > Date.now() / 1000,
      running: !stop.signal.aborted,
    }) === 'reserved';
  return {
    available,
    reserve(inputs) {
      const rows = inputs.map((counted, index) => ({ request: requests + index + 1, counted }));
      // One synchronous admission and one flushed append. No member can run between them.
      if (!available()) throw Error();
      write(rows);
      return rows.map(({ request }) => request);
    },
    complete(request, id, { model, inputTokens, outputTokens }) {
      write([{ request, id, model, inputTokens, outputTokens }]);
    },
    /** Closes the reservation of a request whose turn got nothing it can use, with what its receipt knows. */
    abandon(request, { terminal, inputTokens, outputTokens }) {
      write([
        inputTokens === null
          ? { request, unanswered: 'usage unknown' }
          : { request, unusable: terminal, inputTokens, outputTokens },
      ]);
    },
  };
}

function launcherFile(path) {
  return readFileSync(new URL('../' + path, import.meta.url)).toString();
}

/** The answer of the model may follow a silence on which `fetch` always gives up; every other request is brief. */
const hosted = (url, options) => (url === api ? callModel : fetch)(url, options);

export function openaiHost(env, transport = hosted) {
  const access = workloadIdentity(env, (url, options) =>
    untilServed(() => identityReply(transport, url, options), options.signal),
  );
  const grant = authorization(env);
  if (env.AOS_OPENAI_MODE === 'identity') throw Error('HOSTED_OPENAI_GRANT_REFUSED');
  const { planning, execution, published } = loadHostedModelPreset('openai');
  const models = new Set([planning, execution].flatMap(Object.values).map(({ model }) => model));
  const spec = JSON.parse(launcherFile('packages/sandbox/spec.json'));
  const instructions = launcherFile('packages/sandbox/' + spec.launcherPromptFile);
  const bytes = spec.authProxy.policy.maxBodyBytes;
  const stop = new AbortController();
  const budget = jobBudget(env, grant, models, stop);
  const available = (model) => models.has(model) && budget.available();
  // The public name of the limit that stopped this host.
  let limit;
  // A 429 that gave no reason: nothing more goes to a model before the API has served a count.
  let unexplained = false;
  // Its text stays out of the log: only the documented codes are read from it, within the bytes of the relay.
  async function send(url, options, expiry, silence) {
    const signal = going(expiry);
    signal.throwIfAborted();
    const response = await attempt(transport, url, { ...options, signal }, silence);
    if (response.status !== 429) return response;
    const { name, cut, explained } = await limitOf(response, bytes);
    stopAt(name, signal);
    unexplained ||= !explained;
    throw cut;
  }
  /** Ends the host at a limit that lasts, if this is the name of one. */
  function stopAt(name, signal) {
    // The first one is said once, for every member of a panel, whose other requests it cuts.
    signal.throwIfAborted();
    if (name === undefined) return;
    stop.abort();
    limit = name;
    // The callers of Spec and Plan replace the name.
    console.error(name);
    throw Error();
  }
  /** Ends a turn, or a whole panel, at its time limit or with the declaration. */
  function deadline(seconds) {
    const untilExpiry = grant.expiresAt * 1000 - Date.now();
    return AbortSignal.timeout(Math.min(positive.parse(seconds) * 1000, untilExpiry));
  }
  const going = (expiry) => AbortSignal.any([stop.signal, expiry]);
  const token = (expiry) => access(going(expiry));
  /** One attempt of a count, with a token of its own: the one before it can have lasted as long as a token does. */
  async function countInput(fields, expiry) {
    const authorization = 'Bearer ' + (await token(expiry));
    const estimate = await acceptedJson(
      await send(
        api + '/input_tokens',
        {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          headers: { authorization, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(fields),
        },
        expiry,
      ),
    );
    if (estimate.object !== 'response.input_tokens') throw Error();
    unexplained = false;
    return positive.parse(estimate.input_tokens);
  }

  /** A request and its size, once it is known. */
  async function prepare(fields, expiry) {
    if (responsesBody(fields).length > bytes) throw Error();
    return { fields, counted: await untilServed(() => countInput(fields, expiry), going(expiry)) };
  }

  /**
   * The one answer a reservation pays for. The proxy asks for its token as it sends it, since a turn can be called long
   * after its count, and observes its usage before any interpretation.
   */
  async function submit({ fields }, seconds, expiry, silence, read, record) {
    try {
      return await responsesCall(
        {
          model: fields.model,
          budget: { seconds, bytes },
          access: () => token(expiry),
          record,
          upstream: (url, options) => send(url, options, expiry, silence),
        },
        responsesBody({ ...fields, service_tier: 'default' }),
        read,
      );
    } catch (error) {
      if (!(error instanceof FailedAnswer)) throw error;
      const { name, cut } = failureOf(error.reason);
      stopAt(name, going(expiry));
      throw cut ?? error;
    }
  }

  // What a request of Spec or Plan cannot finish ends the host, under one name for every caller. In a session, it ends
  // that session alone: the host still serves the next one, unless a limit, the journal or another model stopped it.
  async function stage(code, work, session) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ModelMismatch) {
        code = 'HOSTED_OPENAI_MODEL_MISMATCH';
        // Said here, like a limit: the callers of Spec and Plan replace the name.
        console.error([code, error.received].filter(Boolean).join('='));
        stop.abort();
      }
      if (!session) stop.abort();
      throw Error(limit ?? code);
    }
  }
  const reserve = (prepared) =>
    stage('HOSTED_OPENAI_BUDGET', async () => budget.reserve(prepared.map(({ counted }) => counted)));

  /**
   * Sends a reserved request until it is answered. One that was cut may have been served, and OpenAI does not say that one
   * refused for its rate used nothing: its reservation is closed with an unknown usage, or with the one that came with the
   * failure of its answer, and the request is sent again on a new one. Nothing has been done with what came of its answer,
   * so no tool call can be played twice. The turn, its session and the declaration are what ends it. The declaration is
   * read before each attempt: a panel can hold a turn for as long as it wants. One called once the host has stopped sends
   * nothing, and closes its reservation like the others.
   */
  async function answered(prepared, request, { seconds, expiry, read, record = () => {}, session }) {
    const pause = patience(going(expiry));
    // A connection can be lost without a word. A model can also think for that long, so a request is given up for its
    // silence once: the next time, only the end of the turn ends the wait.
    let silence = longestSilence;
    for (;;) {
      const answer = await stage(
        refused,
        async () => {
          let answer;
          let receipt = unknown;
          try {
            if (!available(prepared.fields.model)) throw Error();
            if (unexplained) prepared = await prepare(prepared.fields, expiry);
            answer = await submit(prepared, seconds, expiry, silence, read, (seen) =>
              record((receipt = seen)),
            );
          } catch (error) {
            budget.abandon(request, receipt);
            if (!(error instanceof CutRequest)) throw error;
            if (error instanceof SilentRequest) silence = undefined;
            await pause(error);
            if (unexplained) prepared = await prepare(prepared.fields, expiry);
            return undefined;
          }
          budget.complete(request, answer.id ?? answer.session_id, answer.receipt);
          return answer;
        },
        session,
      );
      if (answer) return answer;
      [request] = await reserve([prepared]);
    }
  }
  const text = (prepared, request, seconds, expiry) =>
    answered(prepared, request, { seconds, expiry, read: readTextReply });

  async function answer(model, prompt, seconds, effort) {
    const { prepared, expiry } = await stage(refused, async () => {
      if (!available(model)) throw Error();
      const expiry = deadline(seconds);
      return { expiry, prepared: await prepare(textFields(model, instructions, prompt, effort), expiry) };
    });
    const [request] = await reserve([prepared]);
    return text(prepared, request, seconds, expiry);
  }

  // The trusted driver receives only one-shot turns. No prompt, token or callable enters either journal.
  async function reserveBatch(prompts, seconds) {
    const { pending, expiry } = await stage('HOSTED_OPENAI_BUDGET', async () => {
      if (!prompts.length || prompts.some(({ model }) => !available(model))) throw Error();
      const expiry = deadline(seconds);
      const pending = await Promise.all(
        prompts.map(({ model, prompt, effort }) =>
          prepare(textFields(model, instructions, prompt, effort), expiry),
        ),
      );
      return { pending, expiry };
    });
    const requests = await reserve(pending);
    return pending.map((prepared, index) => {
      let used = false;
      return async () => {
        if (used) throw Error('HOSTED_OPENAI_BUDGET');
        used = true;
        return text(prepared, requests[index], seconds, expiry);
      };
    });
  }

  /** One request of a session with tools (responses-conversation.ts). `session` ends with its time limit. */
  async function turn(fields, seconds, session, record) {
    const { prepared, expiry } = await stage(
      refused,
      async () => {
        if (!available(fields.model)) throw Error();
        const expiry = AbortSignal.any([session, deadline(seconds)]);
        return { expiry, prepared: await prepare(fields, expiry) };
      },
      session,
    );
    const [request] = await reserve([prepared]);
    return answered(prepared, request, { seconds, expiry, read: readTurn, record, session });
  }

  return {
    account: 'openai-api-grant',
    reserveBatch,
    async probe(signal) {
      await access(signal);
    },
    ready: async (model) => available(model),
    answer,
    turn,
    maxInputTokens: (model) => published[model].maxInputTokens,
  };
}
