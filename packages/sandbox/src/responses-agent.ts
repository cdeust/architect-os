import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { BuildRequest } from './builder.js';
import { PKG, srtOptions, type CodeProcess } from './code-tool.js';
import { measureSession } from './measure.js';
import { SandboxError } from './port.js';
import {
  conversation,
  finalText,
  messageTo,
  refuses,
  type ModelAnswer,
  type ResponsesHost,
} from './responses-conversation.js';
import type { ResponseReceipt } from './responses-proxy.js';
import { parseReviewVerdict } from './review-verdict.js';
import { admittedOutputBound } from './runtime-context.js';
import type { OpenAIReviewOutcome, OpenAIReviewRequest } from './openai-builder.js';
import { SrtSandboxRunner } from './srt-runner.js';
import { codexModelSchema } from './step-file.js';
import { explained, guestTools } from './tool-guest.js';
import { ToolsLost, withTools, type ToolPlace } from './tool-session.js';

/** What the public log can say of one request of a session. */
export interface TurnSeen {
  readonly role: 'build' | 'review';
  readonly model: string;
  readonly status: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number } | null;
}
export type ResponsesOutcome = Extract<OpenAIReviewOutcome, { backend: 'responses' }>;

/** The sandbox of a session, and the frozen launcher files it is made from, by their path under `packages/sandbox`. */
export interface SessionPlace extends ToolPlace {
  readonly readLauncher: (file: string) => string;
}

/** The place of a session of an admitted run, made from the launcher files frozen at `launcherRoot`. */
export const sessionPlace = (proc: CodeProcess, launcherRoot: string): SessionPlace => ({
  node: proc.execPath,
  guest: join(PKG, 'src', 'tool-guest-main.mjs'),
  lineBytes: admittedOutputBound(proc.env),
  runner: (variables) => new SrtSandboxRunner(srtOptions(proc, variables, launcherRoot)),
  readLauncher: (file) => readFileSync(join(launcherRoot, file), 'utf8'),
});

/** What plays the Build and the Reviews of a Step, or a specimen, with a model of the Responses API. */
export interface ResponsesAgent {
  readonly client: ResponsesOutcome['client'];
  ready(config: OpenAIReviewRequest['config']): Promise<boolean>;
  play(request: BuildRequest | OpenAIReviewRequest, place: SessionPlace): Promise<ResponsesOutcome>;
}

/** The agent on the host that holds the credential. `client` names the launcher files its qualification pinned. */
export const responsesAgent = (
  host: ResponsesHost,
  client: ResponsesOutcome['client'],
  onUsage: (turn: TurnSeen) => void = () => {},
): ResponsesAgent => ({
  client,
  ready: async ({ provider, model }) => provider === 'openai' && host.ready(model),
  play: (request, place) => playResponses(host, client, place, request, onUsage),
});

const profileSchema = z.object({
  files: z.object({
    '${config}/settings.json': z.object({ permissions: z.object({ allow: z.array(z.string()) }) }),
  }),
});

/**
 * The tools a profile allows, as the functions the model is offered: `Bash` alone gives `bash`, `Edit(...)` gives the
 * two that write. The profile stays the one place that says what a session may do, whichever model plays it.
 * https://developers.openai.com/api/docs/guides/function-calling#strict-mode
 */
export function offeredTools(profile: string) {
  const { allow } = profileSchema.parse(JSON.parse(profile)).files['${config}/settings.json'].permissions;
  const allowed = new Set(allow.map((rule) => rule.split('(')[0]));
  return Object.entries(guestTools)
    .filter(([, { permission }]) => allowed.has(permission))
    .map(([name, { description, input }]) => {
      const { $schema: _, ...parameters } = z.toJSONSchema(input);
      return { type: 'function', name, description, strict: true, parameters };
    });
}

const roles = {
  build: { profile: 'builder', refused: 'BUILD_RESPONSES_EDIT_REFUSED' },
  review: { profile: 'reviewer', refused: 'BUILD_RESPONSES_REVIEW_REFUSED' },
} as const;

/** What the evidence of a refused Build says of each stop the host names (refused-build.mjs). */
const stops = new Map([
  ['HOSTED_OPENAI_CREDIT_EXHAUSTED', 'credit_exhausted'],
  ['HOSTED_OPENAI_LIMIT_REACHED', 'rate_limited'],
  ['HOSTED_OPENAI_BUDGET', 'budget_refused'],
  ['HOSTED_OPENAI_MODEL_MISMATCH', 'model_mismatch'],
]);

/** A limit of the account, in the words of the client of Claude: no other session can be served (`sessionIncident`). */
const limits: readonly (string | undefined)[] = ['credit_exhausted', 'rate_limited'];

/** The host refused a request of the session, or could not finish it. */
class SessionEnded extends Error {}

/** The verdict a final text holds, or what is wrong with it. */
function verdictIn(text: string): { verdict: unknown } | { wrong: string } {
  try {
    return { verdict: parseReviewVerdict(JSON.parse(text)) };
  } catch (error) {
    return { wrong: explained(error) };
  }
}

/**
 * The session of a model the host reaches itself, played like one of Claude Code: the same profile of the same sandbox,
 * the same prompt, the same time limit. The model reads, searches, changes and runs what it wants there, and its last
 * message is the report or the verdict. The host holds the credential, and gives each request its own receipt.
 */
async function playResponses(
  host: ResponsesHost,
  client: ResponsesOutcome['client'],
  place: SessionPlace,
  request: BuildRequest | OpenAIReviewRequest,
  onUsage: (turn: TurnSeen) => void,
): Promise<ResponsesOutcome> {
  const { config, worktree, systemPrompt, brief, maxBytes, onOutput } = request;
  const schema = 'reviewSchema' in request ? request.reviewSchema : undefined;
  const role = schema === undefined ? 'build' : 'review';
  const { profile, refused } = roles[role];
  const model = codexModelSchema.parse(config.model);
  const started = Date.now();
  const limit = AbortSignal.timeout(config.limitSeconds * 1000);
  const identity = { provider: 'openai', backend: 'responses', billing: 'api-grant', client } as const;
  const receipts: ResponseReceipt[] = [];
  let sessionId: string | undefined;
  let report = '';
  let structuredOutput: unknown;
  let completed = false;

  let bytes = 0;
  function keep(line: unknown) {
    const text = Buffer.from(JSON.stringify(line) + '\n');
    bytes += text.length;
    if (bytes > maxBytes) throw Error(refused);
    onOutput(text);
  }

  /** The receipt of a request whose answer is not read yet. */
  let pending: ResponseReceipt | undefined;
  function record(receipt: ResponseReceipt<string>) {
    // The host sent again a request that was cut before its answer.
    if (pending) said('unanswered');
    pending = { ...receipt, model, request: receipts.length + 1 };
    receipts.push(pending);
  }
  function said(status: string) {
    const { inputTokens = null, outputTokens } = pending ?? {};
    // The API meters both or neither (responses-proxy.ts).
    const usage = inputTokens === null ? null : { inputTokens, outputTokens: outputTokens! };
    pending = undefined;
    onUsage({ role, model, status, usage });
  }
  /** An answer, in the stream of the session: the shape a client writes, which `sessionIncident` reads. */
  function answered({ id, output }: ModelAnswer, status: string) {
    sessionId = id;
    const content = output.filter(({ type }) => type === 'message' || type === 'function_call');
    keep({ type: 'assistant', message: { id, model, content }, receipt: pending, ...identity });
    said(status);
  }

  try {
    const rules =
      schema === undefined
        ? systemPrompt
        : `${systemPrompt}\n\nEnd with one JSON object, the verdict, matching this schema.\n${schema}`;
    const fields = {
      model,
      tools: offeredTools(place.readLauncher(`profiles/${profile}.json`)),
      reasoning: { effort: config.effort },
      ...(schema !== undefined && { text: { format: { type: 'json_object' as const } } }),
    };
    await withTools(place, { profile, cwd: worktree }, limit, async (call) => {
      const ask = conversation(host, fields, rules, config.limitSeconds, limit, record, (answer) =>
        answered(answer, 'served'),
      );
      let news: unknown[] = [messageTo('user', brief)];
      for (;;) {
        const answer = await ask(news).catch((error: Error) => {
          const refusal = stops.get(error.message);
          if (limits.includes(refusal)) keep({ type: 'result', api_error_status: 429, ...identity });
          // An answer that came with its usage is one the session cannot use.
          const ended = pending?.inputTokens ? 'invalid' : 'interrupted';
          said(limit.aborted ? 'stopped' : (refusal ?? ended));
          throw new SessionEnded();
        });
        const calls = answer.output.filter((item) => item.type === 'function_call');
        if (calls.length === 0) {
          const text = finalText(answer.output);
          const given = schema === undefined ? undefined : verdictIn(text);
          // The client of Claude asks again for a verdict that does not match its schema, in the same conversation
          // (https://code.claude.com/docs/en/agent-sdk/structured-outputs). The time limit of the session ends it.
          if (given && 'wrong' in given && !refuses(answer.output)) {
            answered(answer, 'invalid');
            const again = `This is not the verdict:\n${given.wrong}\nEnd with the JSON object alone, matching the schema.`;
            keep({ type: 'user', output: again });
            news = [messageTo('user', again)];
            continue;
          }
          if (given && 'verdict' in given) structuredOutput = given.verdict;
          completed = given ? 'verdict' in given : text.trim() !== '';
          if (completed) report = text;
          return answered(answer, completed ? 'served' : 'invalid');
        }
        answered(answer, 'served');
        news = [];
        for (const { call_id, name, arguments: given } of calls) {
          const output = await call(name, given);
          keep({ type: 'user', call_id, output });
          news.push({ type: 'function_call_output', call_id, output });
        }
      }
    });
  } catch (error) {
    // The time limit, a refusal of the host and the loss of the tools end this session, as they end one of a client: the
    // pass is refused, and what the session wrote stays for the next one.
    if (!limit.aborted && !(error instanceof ToolsLost || error instanceof SessionEnded))
      throw error instanceof SandboxError ? error : Error(refused);
  }
  return {
    ...identity,
    sessionId,
    receipts,
    exitCode: completed ? 0 : 1,
    stopped: limit.aborted && !completed,
    measure: {
      ...measureSession(''),
      completed,
      report,
      structuredOutput,
      durationSeconds: Math.round((Date.now() - started) / 1000),
      answers: receipts.length,
      turns: receipts.length,
      models: receipts.length > 0 ? [model] : [],
      // What the answers used. The record says beside it that a request without one has an unknown usage.
      inputTokens: receipts.reduce((sum, { inputTokens }) => sum + (inputTokens ?? 0), 0),
      outputTokens: receipts.reduce((sum, { outputTokens }) => sum + (outputTokens ?? 0), 0),
    },
  };
}
