// The gates of the runs of plan-spec.ts (journal §333): the work branch of the scenario's planning in memory, the
// ports of its runs, what the gate of the intent shows, and what the operator types there.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { hostBilling, InMemoryStageReceipts, InMemoryStageRepository } from '@architect-os/sandbox';
import { typist, type Typing } from '../../../../packages/sandbox/features/typist.js';
import type { CostLedger } from '../../src/domain/cost-ledger.js';
import type { ClaudeModelDispatcher } from '../../src/domain/dispatcher.js';
import type { UsageMeter } from '../../src/domain/usage-meter.js';
import { recordedCosts } from '../../src/infrastructure/in-memory-cost-ledger.js';
import { recordedUsage } from '../../src/infrastructure/in-memory-usage-meter.js';
import { loadPricing } from '../../src/infrastructure/pricing.js';
import type { PlanSpecPorts } from '../../src/plan-spec.js';

type World = { state: Record<string, unknown> };

/** The work branch of the scenario's planning and the receipts of its gates, in memory, kept across its runs. */
function workGate(world: World, step: string) {
  return ((world.state['work branch'] as ReturnType<typeof newGate> | undefined) ??= newGate(step));
}
const newGate = (step: string) => ({
  repository: new InMemoryStageRepository(`step/${step}`, { 'README.md': 'target\n' }),
  receipts: new InMemoryStageReceipts(),
});

/** The work branch of the scenario's planning. */
export const workBranch = (world: World, step: string) => workGate(world, step).repository;

/** The ports of `runPlanSpec` for a run of the scenario: its own, the public prices, and the scenario's work branch. */
export function planSpecPorts(
  world: World,
  step: string,
  own: Pick<PlanSpecPorts, 'dispatcher' | 'meter' | 'ledger'>,
): PlanSpecPorts {
  return { ...own, pricing: loadPricing(), stages: () => workGate(world, step) };
}

/** The ports of a run with no turn: its recorded answers, a usage journal and a cost ledger of its own. */
export function recordedPorts(
  answers: ClaudeModelDispatcher,
): Pick<PlanSpecPorts, 'dispatcher' | 'meter' | 'ledger'> {
  return { dispatcher: () => answers, meter: recordedUsage(), ledger: () => recordedCosts() };
}

/** What a run of the stand-in request records, and the usage journal and the ledger the scenario gives it. */
interface StandIn {
  readonly limits: number[];
  readonly answers: ClaudeModelDispatcher;
  readonly usage: UsageMeter;
  readonly ledger: (session: string) => CostLedger;
}

/** The ports of a run of the stand-in request, as the scenario sets its dispatcher and its usage journal. */
export function scenarioPorts(world: World, step: string, run: StandIn): PlanSpecPorts {
  return planSpecPorts(world, step, {
    dispatcher(limitSeconds) {
      run.limits.push(limitSeconds);
      // As the entry makes it: billed as the host's Claude mode says, read when the dispatcher is made.
      if (world.state['dispatcher from the mode'] === true) hostBilling(process.env);
      return run.answers;
    },
    meter:
      world.state['meter fails'] === true
        ? {
            begin() {
              throw Error('the usage journal is not private');
            },
          }
        : ((world.state['meter'] as UsageMeter | undefined) ?? run.usage),
    ledger: run.ledger,
  });
}

/** The terminal of a start: the operator accepts the intent once it is shown; what the host writes goes to `err`. */
export function acceptingTerminal(err: string[]) {
  const operator = typist({ entries: ['accept\n'] });
  const write = (text: string) => err.push(text) && operator.stderr.write(text);
  return { stdin: operator.stdin, stderr: { isTTY: true, write } };
}

/** What the gate of the intent shows a description: its text and its digest, then the prompt. */
function intentGate(feature: string): string {
  return (
    'Define input (not Plan approval):\n\n' +
    feature +
    '\n\nDefine SHA-256: ' +
    createHash('sha256').update(feature).digest('hex') +
    '\nType accept to start Define with this revision, or stop to correct it: '
  );
}

/** The standard error after the gate of the intent, which a start that reaches it shows first, once. */
export function withoutIntentGate(stderr: string, feature: string): string {
  const shown = intentGate(feature);
  return stderr.startsWith(shown) ? stderr.slice(shown.length) : stderr;
}

/** What the operator types at the gate of the intent: `accept` once it is shown, unless the case says. */
const TYPED: Record<string, Typing> = {
  declined: { entries: ['stop\n'] },
  'input closed': { entries: [] },
  'typed before it was shown': { entries: [], ahead: 'accept\n' },
  'an empty line first': { entries: ['\n', 'accept\n'] },
  // A terminal gives one line it holds per read: every line held before the intent is shown is dropped.
  'two lines held, then stop': { entries: ['stop\n'], held: '1\naccept\n' },
  'three lines held, then stop': { entries: ['stop\n'], held: '1\n2\naccept\n' },
  'two lines held, then accept': { entries: ['accept\n'], held: '1\nstop\n' },
  'three lines held, then accept': { entries: ['accept\n'], held: 'x\ny\nz\n' },
  'a line and a line begun held, then accept': { entries: ['accept\n'], held: '1\nsto' },
};

/** The case of an accepted start: after an empty line asked again, after what the terminal held, or at once. */
export function intentVariant(after: string | null): string {
  if (!after) return 'accept';
  return after.endsWith('held') ? `${after}, then accept` : 'an empty line first';
}

/** The operator at the gate of the intent in the case `variant`, at a terminal unless its input is redirected. */
export function intentTerminal(variant: string) {
  return typist({
    ...(TYPED[variant] ?? { entries: ['accept\n'] }),
    redirected: variant === 'input redirected',
  });
}

/**
 * The gate of the intent as shown once: after an empty line, the host asks again with its prompt alone, from the
 * digests on, and the intent is not shown twice.
 */
export function askedOnce(text: string, variant: string): string {
  if (variant !== 'an empty line first') return text;
  const repeated = (text.length - text.indexOf('\n\nSource') - 2) / 2;
  const shown = text.slice(0, text.length - repeated);
  assert.equal(text.slice(shown.length), shown.slice(shown.indexOf('\n\nSource') + 2));
  return shown;
}
