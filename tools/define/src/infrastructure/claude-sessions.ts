import { freemem, totalmem } from 'node:os';
import { SandboxError } from '@architect-os/sandbox/port';
import { measureSession } from '@architect-os/sandbox/measure';
import { SESSION_ARGUMENTS, type StepSession } from '@architect-os/sandbox/step-tool';
import type { SpecAccount, SpecBilling, SpecInvocation } from '@architect-os/contracts';
import { RunPaused, type ClaudeModelDispatcher } from '../domain/dispatcher.js';

/**
 * The refusals of the API that stop the run instead of the turn, by the `error` of an SDKAssistantMessage
 * (SDKAssistantMessageError, SDK 0.3.326 sdk.d.ts), once the client has tried again as often as it does: the 429 of a
 * limit, the 529 of an overload, the 5xx of a fault; and what the account has to put right. Every other turn of the run
 * would be refused in the same way.
 */
const WAITS: Readonly<Record<string, RunPaused['code']>> = {
  rate_limit: 'SPEC_MODEL_UNAVAILABLE',
  overloaded: 'SPEC_MODEL_UNAVAILABLE',
  server_error: 'SPEC_MODEL_UNAVAILABLE',
  authentication_failed: 'SPEC_ACCOUNT_REFUSED',
  oauth_org_not_allowed: 'SPEC_ACCOUNT_REFUSED',
  account_on_hold: 'SPEC_ACCOUNT_REFUSED',
  verification_required: 'SPEC_ACCOUNT_REFUSED',
  billing_error: 'SPEC_ACCOUNT_REFUSED',
};

/**
 * What a `claude -p --verbose --output-format stream-json` stream names: the models of the API's answers
 * (`message.model`, which only the assistant events carry; not `modelUsage`, which also counts the client's auxiliary
 * calls), the sessions its events carry (`session_id`, SDK 0.3.326 sdk.d.ts: SDKSystemMessage, SDKResultSuccess) and
 * why the API refused the request, when that says nothing of the request itself (`WAITS`).
 */
function observed(stream: string) {
  const models = new Set<string>();
  const sessions = new Set<string>();
  let waits: RunPaused['code'] | undefined;
  for (const line of stream.split('\n')) {
    let event: { session_id?: unknown; message?: { model?: unknown }; error?: unknown };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const model = event.message?.model;
    if (typeof model === 'string') models.add(model);
    if (typeof event.session_id === 'string') sessions.add(event.session_id);
    if (typeof event.error === 'string') waits ??= WAITS[event.error];
  }
  return { models: [...models], sessions: [...sessions], waits };
}

/** What a machine says of its memory, in bytes; `limit` is the one the kernel sets to the process, 0 when it sets none. */
export interface Memory {
  readonly platform: string;
  readonly free: number;
  readonly total: number;
  readonly limit: number;
}

/**
 * How many sessions this machine holds at once: what they take of the memory it can give. A run has as many sessions as
 * its sections and claims need, and the others of a batch wait for a place.
 *
 * Linux says what it can give, the files it keeps in memory included. macOS counts those as taken, and gives them up when
 * it is asked: the whole memory counts there. `process.availableMemory()` is neither: in a container it takes those files
 * for taken, and on macOS it is what no one has touched yet.
 * source: deps/uv/src/unix/linux.c and darwin.c of Node 26.11.1, `uv_get_available_memory` and `uv_get_free_memory`.
 * source: measured on 23 December 2026 (journal 426): the Claude Code of the lockfile, given a prompt of 400,000
 * characters and answering 128,000 tokens, held 243 MiB at most in three runs.
 */
export function sessionPlaces({ platform, free, total, limit }: Memory): number {
  const given = platform === 'linux' ? free : total;
  return Math.max(1, Math.floor(Math.min(given, limit || Infinity) / (243 * 1024 * 1024)));
}

/** What this machine says now. */
const memory = (): Memory => ({
  platform: process.platform,
  free: freemem(),
  total: totalmem(),
  limit: process.constrainedMemory(),
});

/** What runs the sessions. */
export interface Machine {
  /** How many it holds at once. */
  readonly places?: number;
  /** When it is taken back, in milliseconds since the epoch. */
  readonly endsAt?: number;
  readonly now?: () => number;
}

/** Runs at most `places` tasks at once, the others in the order they came. */
function queue(places: number) {
  const waiting: (() => void)[] = [];
  let free = places;
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((begin) => waiting.push(begin));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/**
 * The real dispatcher: each model request of Spec is one Claude Code session under srt, through the tool `spec.json`
 * (profile `reviewer`, the host auth proxy, the launcher prompt `prompts/spec.md`), started as every session of the
 * launcher is (`codeToolSession`). The model and effort are those of the request, the prompt goes on stdin, the bound
 * is the operator's `session_limit_seconds`. The reply is the session's result; the served model and the session are
 * those the stream names, one each, never taken from the request. Only a Claude account billed as the host pays its
 * sessions is served: `billing` is the host's (`hostBilling`), the one the proxy of each session holds the credential
 * of; an account billed otherwise is refused before any session (`SPEC_BILLING_MISMATCH`, journal 283). Once the API
 * has refused a session for what `WAITS` names, or the host could not start one, no other is started: they would end in
 * the same way. Nor is one once the machine is about to be taken back, and the clock stops those that still run (`endsAt`).
 */
export const claudeSessions =
  (
    session: StepSession,
    billing: SpecBilling,
    { places = sessionPlaces(memory()), endsAt = Infinity, now = Date.now }: Machine = {},
  ) =>
  (limitSeconds: number): ClaudeModelDispatcher => {
    const inTurn = queue(places);
    let stops: RunPaused | undefined;
    const answer = async (invocation: SpecInvocation, account: SpecAccount) => {
      if (stops) throw stops;
      const left = Math.floor((endsAt - now()) / 1000);
      if (left < 1) throw new RunPaused('SPEC_TIME_SPENT');
      const argv = [...SESSION_ARGUMENTS, '--model', invocation.model];
      if (invocation.effort !== undefined) argv.push('--effort', invocation.effort);
      const chunks: Buffer[] = [];
      const { exitCode, stopped } = await session(
        'spec.json',
        argv,
        invocation.prompt,
        Math.min(limitSeconds, left),
        (chunk) => chunks.push(Buffer.from(chunk)),
      ).catch((error: unknown) => {
        if (!(error instanceof SandboxError)) throw error;
        throw (stops = new RunPaused('SPEC_HOST_UNAVAILABLE', error.message));
      });
      const stream = Buffer.concat(chunks).toString();
      const { models, sessions, ...seen } = observed(stream);
      const measure = measureSession(stream);
      if (exitCode !== 0 || stopped || !measure.completed) {
        if (seen.waits) throw (stops = new RunPaused(seen.waits));
        if (stopped && left <= limitSeconds) throw new RunPaused('SPEC_TIME_SPENT');
        throw Error('SPEC_SESSION_REFUSED');
      }
      const [model] = models;
      if (model === undefined || models.length > 1) throw Error('SPEC_SERVED_MODEL_UNOBSERVED');
      const [session_id] = sessions;
      if (session_id === undefined || sessions.length > 1) throw Error('SPEC_SESSION_UNOBSERVED');
      return {
        text: measure.report,
        route: { provider: 'anthropic' as const, model },
        account: account.account,
        billing,
        session_id,
      };
    };
    return {
      billing,
      authorize: async (account: SpecAccount) =>
        account.route.provider === 'anthropic' && account.billing === billing,
      async invoke(invocation: SpecInvocation, account: SpecAccount) {
        if (account.route.provider !== 'anthropic') throw Error('SPEC_PROVIDER_UNSUPPORTED');
        if (account.billing !== billing) throw Error('SPEC_BILLING_MISMATCH');
        return inTurn(() => answer(invocation, account));
      },
    };
  };
