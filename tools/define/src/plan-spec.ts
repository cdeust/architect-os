import { readFileSync } from 'node:fs';
import { quoted, refusalsOf, refusalsSentence } from '@architect-os/sandbox';
import { readPrivateText } from '@architect-os/sandbox/private-text';
import { join, resolve } from 'node:path';
import { specHostAnswer, specPlanningConfig } from '@architect-os/contracts';
import type { ApiPricing } from '@architect-os/contracts';
import type { ClaudeModelDispatcher } from './domain/dispatcher.js';
import { costLine, planningCost } from './domain/planning-cost.js';
import type { UsageMeter } from './domain/usage-meter.js';
import type { CostLedger } from './domain/cost-ledger.js';
import {
  admittedSession,
  planningDirectory,
  runGroundedPlanning,
  runSpecPlanning,
  type WorkstationGrounding,
} from './planning.js';
import { verifyIntent, type IntentTerminal } from './infrastructure/intent-decision.js';

interface PlanSpecProcess extends IntentTerminal {
  readonly argv: readonly string[];
  readonly execPath: string;
  readonly stdout: { write(text: string): unknown };
}

const USAGE = 'usage: plan:spec <start|resume> <session> <prd-gen-plugin-root> <request.json> [answer.json]';

/**
 * The two local entries share the host dispatcher and its accounting. Grounded planning accepts a single start
 * and returns the private policy path alongside the two reviewed files. Only interactive planning accepts
 * a resume command. A pull review can revalidate a completed Define before its first Plan.
 * Exit 0 means reviewed, 1 needs attention, 2 is a named refusal and 3 a producer or transport failure.
 * Once the host accepts the request, stderr ends with a usage summary. OpenAI reports the journal counts.
 * The Claude estimate uses the public price sheet. The host can also show the proxy's last refusal (§284).
 */
export async function runPlanSpec(
  proc: PlanSpecProcess,
  dispatcher: () => ClaudeModelDispatcher,
  meter: UsageMeter,
  pricing: ApiPricing,
  ledger: (session: string) => CostLedger,
  ground?: (request: ReturnType<typeof specPlanningConfig.parse>, root: string) => WorkstationGrounding,
): Promise<number> {
  const refuse = (error: string, code: number) => {
    proc.stderr.write(`architect-os plan:spec: ${error}\n`);
    return code;
  };
  const [mode, name, root, requestFile, answerFile, ...extra] = proc.argv.slice(2);
  if (ground && (mode !== 'start' || answerFile !== undefined)) return refuse('SPEC_GROUNDING_USAGE', 2);
  if ((mode !== 'start' && mode !== 'resume') || !name || !root || !requestFile || extra.length > 0)
    return refuse(USAGE, 2);
  // Nothing is written for a run the host refuses: not its journal, not its cost (journal 283).
  try {
    admittedSession(name);
  } catch (error) {
    return refuse((error as Error).message, 2);
  }
  const invalidRequest = 'SPEC_REQUEST_INVALID';
  let request: ReturnType<typeof specPlanningConfig.parse>;
  let answer: ReturnType<typeof specHostAnswer.parse> | undefined;
  try {
    // The bytes as JSON.parse reads them: a Buffer is read as its UTF-8 string, so no encoding is named.
    const read = (file: string): unknown => JSON.parse(String(readFileSync(resolve(file))));
    request = specPlanningConfig.parse(
      ground
        ? JSON.parse(readPrivateText(requestFile, process.getuid!(), invalidRequest))
        : read(requestFile),
    );
    answer = answerFile === undefined ? undefined : specHostAnswer.parse(read(answerFile));
  } catch {
    return refuse(invalidRequest, 2);
  }
  let host: ClaudeModelDispatcher;
  try {
    host = dispatcher();
  } catch {
    // The dispatcher is made billed as the host's Claude mode: an unknown mode makes none.
    return refuse('SPEC_CLAUDE_AUTH_INVALID', 2);
  }
  // A request prepared under another Claude mode than the one this host pays by is refused before Spec starts, never
  // turn after turn (journal 283).
  const accounts = [
    request.drafter,
    request.reviewer,
    ...(request.panel_reviewer ? [request.panel_reviewer] : []),
  ];
  if (accounts.some((account) => account.billing !== host.billing)) return refuse('SPEC_BILLING_MISMATCH', 2);
  let binding: WorkstationGrounding | undefined;
  try {
    if (request.intent_source && (ground || host.preflight))
      verifyIntent(request, !!ground && accounts.some(({ route }) => route.provider === 'openai'));
    binding = ground?.(request, resolve(root));
  } catch (error) {
    const message = (error as Error).message;
    return refuse(/^SPEC_[A-Z_]+$/.test(message) ? message : 'SPEC_GROUNDING_INVALID', 2);
  }
  if (host.preflight && !(await host.preflight(accounts))) return refuse('SPEC_ROUTE_REFUSED', 2);
  let answered: () => readonly string[];
  try {
    answered = meter.begin();
  } catch {
    answered = () => {
      throw Error('PLAN_COST_UNAVAILABLE');
    };
  }
  try {
    const outcome = binding
      ? await runGroundedPlanning(proc.execPath, resolve(root), name, request, host, proc, binding)
      : await runSpecPlanning(
          proc.execPath,
          resolve(root),
          name,
          request,
          host,
          mode === 'resume',
          answer,
          proc,
        );
    // The outcome carries the producer's texts (a question, its options, the reasons of an outcome), written by a model
    // and read by the operator: `quoted` writes a character no one sees as an escape (journal §285).
    if (outcome.status !== 'reviewed') {
      proc.stdout.write(`${quoted(outcome)}\n`);
      return 1;
    }
    const directory = planningDirectory(name);
    const files = {
      define: join(directory, 'define.json'),
      reviewed_plan: join(directory, 'reviewed-plan.json'),
    };
    proc.stdout.write(`${quoted({ ...outcome, ...files })}\n`);
    return 0;
  } catch (error) {
    const message = String((error as Error).message);
    if (message === 'LOCAL_STAGE_INVALID') return refuse('SPEC_LOCAL_STAGE_INVALID', 2);
    if (message.startsWith('SPEC_') || message === 'RUNTIME_ENTRY_REQUIRED') return refuse(message, 2);
    return refuse('SPEC_PLANNING_FAILED', 3);
  } finally {
    let line: string;
    try {
      const lines = answered();
      // Why the account refused, read from the lines the proxy wrote: the session's own refusal hides it (journal 284).
      const refused = refusalsSentence(refusalsOf(lines), 'of this command');
      if (refused !== undefined) proc.stderr.write(`architect-os plan:spec: ${refused}\n`);
      const command = planningCost(lines, pricing);
      const planning = ledger(name).add(command);
      // The public Claude price sheet cannot establish consumption of an included ChatGPT allowance.
      line = accounts.every(({ route }) => route.provider === 'openai')
        ? `OpenAI ${host.billing} selected. Usage records for this command ${command.answers}, session total ${planning.answers}, unreadable ${planning.unreadable}. Remaining allowance and charges are unknown.`
        : costLine(command, planning, pricing, host.billing);
    } catch {
      line =
        'estimated cost unavailable (PLAN_COST_UNAVAILABLE): the usage or cost journal could not be read';
    }
    proc.stderr.write(`architect-os plan:spec: ${line}\n`);
  }
}
