import { readFileSync } from 'node:fs';
import { quoted, refusalsOf, refusalsSentence, type StageGate } from '@architect-os/sandbox';
import { join, resolve } from 'node:path';
import { specPlanningConfig } from '@architect-os/contracts';
import type { ApiPricing } from '@architect-os/contracts';
import type { ClaudeModelDispatcher } from './domain/dispatcher.js';
import { costLine, planningCost } from './domain/planning-cost.js';
import type { UsageMeter } from './domain/usage-meter.js';
import type { CostLedger } from './domain/cost-ledger.js';
import { admittedSession, planningDirectory, runSpecPlanning } from './planning.js';
import type { IntentTerminal } from './infrastructure/intent-decision.js';

interface PlanSpecProcess extends IntentTerminal {
  readonly argv: readonly string[];
  readonly execPath: string;
  readonly stdout: { write(text: string): unknown };
}

/** What the command reads and writes beyond its process: the models, their cost, and the work branch. */
export interface PlanSpecPorts {
  /** The dispatcher of the model turns of Spec, made for the session bound. */
  readonly dispatcher: (limitSeconds: number) => ClaudeModelDispatcher;
  readonly meter: UsageMeter;
  readonly pricing: ApiPricing;
  readonly ledger: (session: string) => CostLedger;
  /** The work branch `step/<plan step>` that receives each accepted gate, and the issuer of its receipts (§333). */
  readonly stages: () => StageGate;
}

const USAGE = 'usage: plan:spec <start|resume> <session> <prd-gen-plugin-root> <request.json>';

/**
 * `npm run plan:spec`: drive the pinned Spec bundle through drafting and independent review, each model request of
 * Spec answered by the dispatcher `dispatcher` makes for the operator's session bound (the entry gives the real one,
 * a Claude session under srt through `spec.json`). Exit 0 prints
 * the reviewed outcome with the paths of `define.json` and `reviewed-plan.json`, which `plan prepare` reads; exit 1
 * prints an outcome that is not reviewed (a plan that needs attention, a failed run, a run the operator stopped at the
 * gate of the specification); exit 2 refuses by name, a question asked without a terminal included (every answer is
 * typed by the operator at the terminal, journal §333); exit 3 is a transport or producer failure. Once the host has accepted the request and
 * its billing, whatever the outcome, the standard error ends with the cost of the answers this command was given and of
 * the planning so far, estimated at the public API price of `pricing` from the lines `meter` read and the costs `ledger`
 * keeps for the session, never an invoice; a cost the host cannot read is named, and changes no exit code
 * (docs/design/journal/283.md). Before it, when answers of this command were refused, a line says how many and why the
 * last was: its status, type, quoted message and request id, as the proxy recorded them (journal 284).
 */
export async function runPlanSpec(proc: PlanSpecProcess, ports: PlanSpecPorts): Promise<number> {
  const { dispatcher, meter, pricing, ledger } = ports;
  const refuse = (error: string, code: number) => {
    proc.stderr.write(`architect-os plan:spec: ${error}\n`);
    return code;
  };
  const [mode, name, root, requestFile, ...extra] = proc.argv.slice(2);
  if ((mode !== 'start' && mode !== 'resume') || !name || !root || !requestFile || extra.length > 0)
    return refuse(USAGE, 2);
  // Nothing is written for a run the host refuses: not its journal, not its cost (journal 283).
  try {
    admittedSession(name);
  } catch (error) {
    return refuse((error as Error).message, 2);
  }
  let request: ReturnType<typeof specPlanningConfig.parse>;
  try {
    // The bytes as JSON.parse reads them: a Buffer is read as its UTF-8 string, so no encoding is named.
    const read = (file: string): unknown => JSON.parse(String(readFileSync(resolve(file))));
    request = specPlanningConfig.parse(read(requestFile));
  } catch {
    return refuse('SPEC_REQUEST_INVALID', 2);
  }
  let host: ClaudeModelDispatcher;
  try {
    host = dispatcher(request.session_limit_seconds);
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
  let answered: () => readonly string[];
  try {
    answered = meter.begin();
  } catch {
    answered = () => {
      throw Error('PLAN_COST_UNAVAILABLE');
    };
  }
  try {
    const outcome = await runSpecPlanning(
      { node: proc.execPath, root: resolve(root) },
      name,
      { request, model: host, resume: mode === 'resume' },
      { terminal: proc, stages: ports.stages },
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
      line = costLine(command, ledger(name).add(command), pricing, host.billing);
    } catch {
      line =
        'estimated cost unavailable (PLAN_COST_UNAVAILABLE): the usage or cost journal could not be read';
    }
    proc.stderr.write(`architect-os plan:spec: ${line}\n`);
  }
}
