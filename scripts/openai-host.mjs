// Host-only, direct API requests. This path never authenticates Codex with an API key.
// https://developers.openai.com/api/docs/guides/chatgpt-api-credits
// https://developers.openai.com/api/docs/guides/token-counting
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { parseModelPreset } from '@architect-os/contracts';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { responsesText, textRequest } from '../packages/sandbox/dist/src/responses-text.js';
import { StateJournal } from '../packages/sandbox/dist/src/state-journal.js';
import { acceptedJson, workloadIdentity } from './openai-wif.mjs';

const api = 'https://api.openai.com/v1/responses';
const decide = provedIn('planning_route');
const positive = z.int().positive();
const id = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((s) => !s.startsWith('sk-'));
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

// A dated owner decision, never inferred from an HTTP 200 or an unlocked model. See the runbook:
// OpenAI does not return the source of funds in an inference receipt. No paid balance is admissible.
function authorization(env) {
  try {
    const source = env.AOS_OPENAI_GRANT;
    const grant = grantSchema.parse(JSON.parse(source));
    const fields = source.match(/"(?:[^"\\]|\\.)*"|:/gu).filter((t) => t === ':');
    if (
      fields.length !== Object.keys(grant).length ||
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
function jobBudget(env, grant, signal) {
  const name = [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_JOB].join('-');
  const log = new StateJournal(env.ARCHITECT_OS_RUNTIME_ROOT, '${state}/openai/' + name + '.jsonl');
  let requests = 0;
  let served = 0;
  const ids = new Set();
  for (const line of log.read().toString('utf8').split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (row.counted !== undefined) {
      requests++;
    } else {
      if (!row.id || ids.has(row.id)) throw Error('HOSTED_OPENAI_USAGE_INVALID');
      ids.add(row.id);
      served++;
    }
  }
  if (served !== requests) throw Error('HOSTED_OPENAI_USAGE_INVALID');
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
      log.append(rows.map((row) => JSON.stringify(row) + '\n').join(''));
      requests += rows.length;
      return rows.map(({ request }) => request);
    },
    complete(request, answer) {
      const { session_id: id, receipt } = answer;
      if (ids.has(id)) throw Error('HOSTED_OPENAI_USAGE_INVALID');
      ids.add(id);
      const { model, inputTokens, outputTokens } = receipt;
      log.append(JSON.stringify({ request, id, model, inputTokens, outputTokens }) + '\n');
    },
  };
}

function launcherFile(path) {
  return readFileSync(new URL('../' + path, import.meta.url), 'utf8');
}

export function openaiHost(env, transport = fetch) {
  const access = workloadIdentity(env, transport);
  const grant = authorization(env);
  if (env.AOS_OPENAI_MODE === 'identity') throw Error('HOSTED_OPENAI_GRANT_REFUSED');
  const preset = parseModelPreset(JSON.parse(launcherFile('tools/plan/models-openai.json')));
  const routes = [...Object.values(preset.planning), ...Object.values(preset.execution)];
  if (routes.some((role) => role.provider !== 'openai')) throw Error('HOSTED_PROVIDER_PRESET_MISMATCH');
  const models = new Set(routes.map(({ model }) => model));
  const spec = JSON.parse(launcherFile('packages/sandbox/spec.json'));
  const instructions = [
    launcherFile('packages/sandbox/' + spec.launcherPromptFile),
    'When drafting or reviewing a Plan, list every relative source, test and journal path to edit in the proposal files field. Only those paths can change. Respect each response schema.',
  ].join('\n\n');
  const bytes = spec.authProxy.policy.maxBodyBytes;
  const stop = new AbortController();
  const budget = jobBudget(env, grant, stop.signal);
  const available = (model) => models.has(model) && budget.available();
  // A 429 is final for this host, whichever request met it. Its text stays out of the log: the one
  // thing read from it is the documented code of an empty balance.
  // https://developers.openai.com/api/docs/guides/error-codes#api-errors
  let limit;
  async function send(url, options) {
    const response = await transport(url, options);
    if (response.status !== 429) return response;
    const reply = await response.json().catch(() => undefined);
    const exhausted = reply?.error?.code === 'credit_balance_exhausted';
    // Said once, by the first member of a panel. The callers of Spec and Plan replace the name.
    if (!limit) {
      limit = exhausted ? 'HOSTED_OPENAI_CREDIT_EXHAUSTED' : 'HOSTED_OPENAI_LIMIT_REACHED';
      console.error(limit);
    }
    throw Error(limit);
  }
  function deadline(seconds) {
    const untilExpiry = grant.expiresAt * 1000 - Date.now();
    const expiry = AbortSignal.timeout(Math.min(positive.parse(seconds) * 1000, untilExpiry));
    return AbortSignal.any([stop.signal, expiry]);
  }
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
  async function countInput(fields, headers, signal) {
    const estimate = await acceptedJson(
      await send(api + '/input_tokens', {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal,
        headers: { ...headers, accept: 'application/json' },
        body: JSON.stringify(fields),
      }),
    );
    if (estimate.object !== 'response.input_tokens') throw Error();
    signal.throwIfAborted();
    return positive.parse(estimate.input_tokens);
  }

  async function turn(model, prompt, seconds, effort, system, json, record = () => {}, prepaid) {
    let code = 'HOSTED_OPENAI_RESPONSE_REFUSED';
    try {
      if (!prepaid && !available(model)) throw Error();
      const signal = prepaid?.signal ?? deadline(seconds);
      signal.throwIfAborted();
      let request;
      let counted;
      const answer = await responsesText(
        {
          model,
          instructions: system,
          budget: { seconds, bytes },
          access: async () => (prepaid ? prepaid.token : access(signal)),
          record, // The proxy observes usage before any interpretation of the reply.
          async upstream(url, options) {
            if (url !== api || options.method !== 'POST' || options.redirect !== 'error') throw Error();
            const fields = fieldsFor(options.body, json);
            if (prepaid) {
              if (!prepaid.body.equals(options.body)) throw Error();
              ({ counted, request } = prepaid);
            } else {
              counted = await countInput(fields, options.headers, signal);
              code = 'HOSTED_OPENAI_BUDGET';
              [request] = budget.reserve([counted]);
              code = 'HOSTED_OPENAI_RESPONSE_REFUSED';
            }
            signal.throwIfAborted();
            if (grant.expiresAt <= Date.now() / 1000) throw Error();
            return send(api, {
              ...options,
              signal,
              body: JSON.stringify({
                ...fields,
                store: false,
                stream: true,
                service_tier: 'default',
              }),
            });
          },
        },
        prompt,
        effort,
      );
      signal.throwIfAborted();
      const { inputTokens, outputTokens } = answer.receipt;
      positive.parse(outputTokens);
      if (positive.parse(inputTokens) > counted) throw Error();
      budget.complete(request, answer);
      return answer;
    } catch {
      stop.abort();
      throw Error(limit ?? code);
    }
  }

  // The trusted driver receives only one-shot turns. No prompt, token or callable enters either journal.
  async function reserveBatch(prompts, seconds) {
    try {
      if (!prompts.length || prompts.some(({ model }) => !available(model))) throw Error();
      const pending = await Promise.all(
        prompts.map(async ({ model, prompt, effort }) => {
          const signal = deadline(seconds);
          const body = textRequest(model, instructions, prompt, effort);
          if (body.length > bytes) throw Error();
          const token = await access(signal);
          const headers = {
            authorization: 'Bearer ' + token,
            'content-type': 'application/json',
            'accept-encoding': 'identity',
          };
          const counted = await countInput(fieldsFor(body, false), headers, signal);
          return { model, prompt, effort, signal, token, body, counted };
        }),
      );
      for (const { signal } of pending) signal.throwIfAborted();
      const requests = budget.reserve(pending.map(({ counted }) => counted));
      return pending.map((prepared, index) => {
        let used = false;
        return async () => {
          if (used) throw Error('HOSTED_OPENAI_BUDGET');
          used = true;
          const { model, prompt, effort } = prepared;
          return turn(model, prompt, seconds, effort, instructions, false, undefined, {
            ...prepared,
            request: requests[index],
          });
        };
      });
    } catch {
      stop.abort();
      throw Error(limit ?? 'HOSTED_OPENAI_BUDGET');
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
