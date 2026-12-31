// Host-only, direct API requests. This path never authenticates Codex with an API key.
// https://developers.openai.com/api/docs/guides/chatgpt-api-credits
// https://developers.openai.com/api/docs/guides/token-counting
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { callModel } from '../packages/sandbox/dist/src/model-call.js';
import { ModelMismatch } from '../packages/sandbox/dist/src/responses-proxy.js';
import { responsesText, textRequest } from '../packages/sandbox/dist/src/responses-text.js';
import { StateJournal } from '../packages/sandbox/dist/src/state-journal.js';
import { loadHostedModelPreset } from '../tools/plan/dist/src/infrastructure/model-preset.js';
import { acceptedJson, identifier, workloadIdentity } from './openai-wif.mjs';

const api = 'https://api.openai.com/v1/responses';
const decide = provedIn('planning_route');
const positive = z.int().positive();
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
// The two rows of the journal of a job.
const reservationSchema = z.strictObject({ request: positive, counted: positive });
const receiptSchema = z.strictObject({
  request: positive,
  id: z.string().min(1),
  model: z.string(),
  inputTokens: positive,
  outputTokens: positive,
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
// none is sent again. No figure chosen here bounds the use: the organization holds no paid funds.
function jobBudget(env, grant, models, signal) {
  const name = [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_JOB].join('-');
  const log = new StateJournal(env.ARCHITECT_OS_RUNTIME_ROOT, '${state}/openai/' + name + '.jsonl');
  let requests = 0;
  const unanswered = new Map();
  const ids = new Set();
  // One rule for the rows this process writes and for those an earlier one left. Reservations follow
  // each other. An answer has its own identifier and closes a reservation that is still open, within
  // its count; the answers of a panel come in any order.
  function admit(row) {
    if ('counted' in row) {
      const { request, counted } = reservationSchema.parse(row);
      if (request !== requests + 1) throw Error();
      requests = request;
      unanswered.set(request, counted);
    } else {
      const { request, id, model, inputTokens } = receiptSchema.parse(row);
      if (ids.has(id) || !models.has(model) || !(inputTokens <= unanswered.get(request))) throw Error();
      ids.add(id);
      unanswered.delete(request);
    }
  }
  function write(rows) {
    rows.forEach(admit);
    log.append(rows.map((row) => JSON.stringify(row) + '\n').join(''));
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
      running: !signal.aborted,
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
    complete(request, answer) {
      const { model, inputTokens, outputTokens } = answer.receipt;
      write([{ request, id: answer.session_id, model, inputTokens, outputTokens }]);
    },
  };
}

function launcherFile(path) {
  return readFileSync(new URL('../' + path, import.meta.url)).toString();
}

/** The answer of the model may follow a silence on which `fetch` gives up; every other request is brief. */
const hosted = (url, options) => (url === api ? callModel : fetch)(url, options);

export function openaiHost(env, transport = hosted) {
  const access = workloadIdentity(env, transport);
  const grant = authorization(env);
  if (env.AOS_OPENAI_MODE === 'identity') throw Error('HOSTED_OPENAI_GRANT_REFUSED');
  const { planning, execution } = loadHostedModelPreset('openai');
  const models = new Set([planning, execution].flatMap(Object.values).map(({ model }) => model));
  const spec = JSON.parse(launcherFile('packages/sandbox/spec.json'));
  const instructions = [
    launcherFile('packages/sandbox/' + spec.launcherPromptFile),
    'When drafting or reviewing a Plan, list every relative source, test and journal path to edit in the proposal files field. Only those paths can change. Respect each response schema.',
  ].join('\n\n');
  const bytes = spec.authProxy.policy.maxBodyBytes;
  const stop = new AbortController();
  const budget = jobBudget(env, grant, models, stop.signal);
  const available = (model) => models.has(model) && budget.available();
  // The name of the limit that stopped this host, once its text is read or given up.
  let limit;
  // The text of a 429 stays out of the log: the one thing read from it, within the bytes of the relay,
  // is the documented code of an empty balance.
  // https://developers.openai.com/api/docs/guides/error-codes#api-errors
  async function limitName(response) {
    let name = 'HOSTED_OPENAI_LIMIT_REACHED';
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > bytes) throw Error();
        chunks.push(chunk);
      }
      const { error } = JSON.parse(Buffer.concat(chunks).toString());
      if (error.code === 'credit_balance_exhausted') name = 'HOSTED_OPENAI_CREDIT_EXHAUSTED';
    } catch {
      // Cut, too long or unreadable: the status alone names the limit.
    }
    // Said once, for every member of a panel. The callers of Spec and Plan replace the name.
    console.error(name);
    return name;
  }
  // A 429 is final for this host, whichever request met it. Its status is enough: nothing more is
  // admitted and every other request is cut before its text is read. Only its own request goes on, to
  // the end of its turn.
  async function send(url, options, expiry) {
    stop.signal.throwIfAborted();
    const own = new AbortController();
    const cut = () => own.abort();
    stop.signal.addEventListener('abort', cut);
    const response = await transport(url, { ...options, signal: AbortSignal.any([own.signal, expiry]) });
    if (response.status !== 429) return response;
    stop.signal.removeEventListener('abort', cut);
    stop.abort();
    limit ??= limitName(response);
    throw Error();
  }
  /** Ends a turn, or a whole panel, at its time limit or with the declaration. */
  function deadline(seconds) {
    const untilExpiry = grant.expiresAt * 1000 - Date.now();
    return AbortSignal.timeout(Math.min(positive.parse(seconds) * 1000, untilExpiry));
  }
  const token = (expiry) => access(AbortSignal.any([stop.signal, expiry]));
  function fieldsFor(body, json) {
    const { model, input, instructions, tools, reasoning } = JSON.parse(new TextDecoder().decode(body));
    return {
      model,
      input,
      instructions,
      tools,
      reasoning,
      ...(json && { text: { format: { type: 'json_object' } } }),
    };
  }
  async function countInput(fields, authorization, expiry) {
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
    return positive.parse(estimate.input_tokens);
  }

  async function turn(model, prompt, seconds, effort, system, json, record = () => {}, prepaid) {
    let code = 'HOSTED_OPENAI_RESPONSE_REFUSED';
    try {
      // A reserved turn may be held for long: the declaration is read again before it is sent.
      if (!available(model)) throw Error();
      const expiry = prepaid?.expiry ?? deadline(seconds);
      let request = prepaid?.request;
      const answer = await responsesText(
        {
          model,
          instructions: system,
          budget: { seconds, bytes },
          access: async () => (prepaid ? prepaid.token : token(expiry)),
          record, // The proxy observes usage before any interpretation of the reply.
          async upstream(_url, options) {
            const fields = fieldsFor(options.body, json);
            if (!prepaid) {
              const counted = await countInput(fields, options.headers.authorization, expiry);
              code = 'HOSTED_OPENAI_BUDGET';
              [request] = budget.reserve([counted]);
              code = 'HOSTED_OPENAI_RESPONSE_REFUSED';
            }
            const body = JSON.stringify({
              ...fields,
              store: false,
              stream: true,
              service_tier: 'default',
            });
            return send(api, { ...options, body }, expiry);
          },
        },
        prompt,
        effort,
      );
      budget.complete(request, answer);
      return answer;
    } catch (error) {
      stop.abort();
      if (error instanceof ModelMismatch) {
        code = 'HOSTED_OPENAI_MODEL_MISMATCH';
        // Said here, like a limit: the callers of Spec and Plan replace the name.
        console.error([code, error.received].filter(Boolean).join('='));
      }
      throw Error((await limit) ?? code);
    }
  }

  // The trusted driver receives only one-shot turns. No prompt, token or callable enters either journal.
  async function reserveBatch(prompts, seconds) {
    try {
      if (!prompts.length || prompts.some(({ model }) => !available(model))) throw Error();
      const expiry = deadline(seconds);
      const pending = await Promise.all(
        prompts.map(async ({ model, prompt, effort }) => {
          const body = textRequest(model, instructions, prompt, effort);
          if (body.length > bytes) throw Error();
          const bearer = await token(expiry);
          const counted = await countInput(fieldsFor(body, false), 'Bearer ' + bearer, expiry);
          return { model, prompt, effort, token: bearer, counted };
        }),
      );
      const requests = budget.reserve(pending.map(({ counted }) => counted));
      return pending.map((prepared, index) => {
        let used = false;
        return async () => {
          if (used) throw Error('HOSTED_OPENAI_BUDGET');
          used = true;
          const { model, prompt, effort } = prepared;
          return turn(model, prompt, seconds, effort, instructions, false, undefined, {
            token: prepared.token,
            request: requests[index],
            expiry,
          });
        };
      });
    } catch {
      stop.abort();
      throw Error((await limit) ?? 'HOSTED_OPENAI_BUDGET');
    }
  }

  return {
    account: 'openai-api-grant',
    reserveBatch,
    async probe(signal) {
      await access(signal);
    },
    ready: async (model) => available(model),
    answer: (model, prompt, seconds, effort) => turn(model, prompt, seconds, effort, instructions, false),
    execute: (config, system, prompt, record) =>
      turn(config.model, prompt, config.limitSeconds, config.effort, system, true, record),
  };
}
