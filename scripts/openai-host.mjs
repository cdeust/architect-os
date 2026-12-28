// Host-only, direct API requests. This path never authenticates Codex with an API key.
// https://developers.openai.com/api/docs/guides/chatgpt-api-credits
// https://developers.openai.com/api/docs/guides/token-counting
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { parseModelPreset } from '@architect-os/contracts';
import { responsesText } from '../packages/sandbox/dist/src/responses-text.js';
import { StateJournal } from '../packages/sandbox/dist/src/state-journal.js';
import { boundedJson, workloadIdentity } from './openai-wif.mjs';

const api = 'https://api.openai.com/v1/responses';
const positive = z.int().positive();
const id = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((s) => !s.startsWith('sk-'));
const grantSchema = z.strictObject({
  version: z.literal(1),
  funding: z.literal('pro-200-grant-only'),
  paidFallback: z.literal(false),
  identityProviderId: id,
  serviceAccountId: id,
  organizationId: id,
  projectId: id,
  expiresAt: positive,
  maxRequests: positive,
  maxTotalTokens: positive,
  maxOutputTokens: positive,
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
      grant.identityProviderId !== env.AOS_OPENAI_IDENTITY_PROVIDER_ID ||
      grant.maxOutputTokens >= grant.maxTotalTokens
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
// separate admitted process per replay. Keep the entire reservation, even for an interrupted
// stream. The runner is disposable. The organization without paid funds is the global bound.
function jobBudget(env, grant) {
  const name = [env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.GITHUB_JOB].join('-');
  const log = new StateJournal(env.ARCHITECT_OS_RUNTIME_ROOT, '${state}/openai/' + name + '.jsonl');
  let remaining = grant.maxTotalTokens;
  let requests = 0;
  let served = 0;
  const ids = new Set();
  for (const line of log.read().toString('utf8').split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (row.reserved !== undefined) {
      remaining -= positive.parse(row.reserved);
      requests++;
    } else {
      if (!row.id || ids.has(row.id)) throw Error('HOSTED_OPENAI_USAGE_INVALID');
      ids.add(row.id);
      served++;
    }
  }
  if (served !== requests || remaining < 0) throw Error('HOSTED_OPENAI_USAGE_INVALID');
  return {
    // Every reservation includes a positive input count in addition to the entire output cap.
    available: (count) =>
      count <= grant.maxRequests - requests && count <= Math.floor(remaining / (grant.maxOutputTokens + 1)),
    reserve(input) {
      const reserved = positive.parse(input + grant.maxOutputTokens);
      if (requests >= grant.maxRequests || reserved > remaining) throw Error('HOSTED_OPENAI_BUDGET');
      const request = ++requests;
      remaining -= reserved;
      log.append(JSON.stringify({ request, reserved }) + '\n');
      return request;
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
  const budget = jobBudget(env, grant);
  const stop = new AbortController();
  const available = (model) =>
    !stop.signal.aborted && models.has(model) && grant.expiresAt > Date.now() / 1000 && budget.available(1);

  async function turn(model, prompt, seconds, effort, system, json) {
    let code = 'HOSTED_OPENAI_RESPONSE_REFUSED';
    try {
      if (!available(model)) throw Error();
      const untilExpiry = grant.expiresAt * 1000 - Date.now();
      const expiry = AbortSignal.timeout(Math.min(positive.parse(seconds) * 1000, untilExpiry));
      const signal = AbortSignal.any([stop.signal, expiry]);
      let request;
      let counted;
      async function send(url, options) {
        const response = await transport(url, options);
        if (response.status === 429) {
          code = 'HOSTED_OPENAI_LIMIT_REACHED';
          await response.body?.cancel();
          throw Error();
        }
        return response;
      }
      const answer = await responsesText(
        {
          model,
          instructions: system,
          budget: { seconds, bytes, tokens: grant.maxTotalTokens },
          access: () => access(signal),
          record() {}, // The reservation is durable before dispatch; release only after complete() below.
          async upstream(url, options) {
            if (url !== api || options.method !== 'POST' || options.redirect !== 'error') throw Error();
            const body = JSON.parse(new TextDecoder().decode(options.body));
            const { input, instructions, tools, reasoning } = body;
            const fields = {
              model,
              input,
              instructions,
              tools,
              reasoning,
              ...(json && { text: { format: { type: 'json_object' } } }),
            };
            const headers = {
              ...options.headers,
              'OpenAI-Organization': grant.organizationId,
              'OpenAI-Project': grant.projectId,
            };
            const init = { ...options, signal, headers };
            const estimate = await boundedJson(
              await send(api + '/input_tokens', {
                ...init,
                headers: { ...headers, accept: 'application/json' },
                body: JSON.stringify(fields),
              }),
            );
            if (estimate.object !== 'response.input_tokens') throw Error();
            counted = positive.parse(estimate.input_tokens);
            signal.throwIfAborted();
            code = 'HOSTED_OPENAI_BUDGET';
            // No await between testing the remaining allowance and recording it, even for a panel.
            request = budget.reserve(counted);
            code = 'HOSTED_OPENAI_RESPONSE_REFUSED';
            return send(api, {
              ...init,
              body: JSON.stringify({
                ...fields,
                store: false,
                stream: true,
                service_tier: 'default',
                max_output_tokens: grant.maxOutputTokens,
              }),
            });
          },
        },
        prompt,
        effort,
      );
      signal.throwIfAborted();
      const { inputTokens, outputTokens } = answer.receipt;
      if (
        request === undefined ||
        positive.parse(inputTokens) > counted ||
        positive.parse(outputTokens) > grant.maxOutputTokens
      )
        throw Error();
      budget.complete(request, answer);
      return answer;
    } catch {
      stop.abort();
      throw Error(code);
    }
  }

  return {
    account: 'openai-api-grant',
    requireCapacity(count) {
      if (!budget.available(positive.parse(count))) throw Error('HOSTED_OPENAI_BUDGET');
    },
    async probe(signal) {
      await access(signal);
    },
    ready: async (model) => available(model),
    answer: (model, prompt, seconds, effort) => turn(model, prompt, seconds, effort, instructions, false),
    execute: (config, system, prompt) =>
      turn(config.model, prompt, config.limitSeconds, config.effort, system, true),
  };
}
