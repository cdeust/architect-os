import type {
  SpecAccount,
  SpecBilling,
  SpecHostAction,
  SpecInvocation,
  SpecRoute,
} from '@architect-os/contracts';

/** Positions in the private history and its ordered batch. A redraft can reuse both producer IDs. */
export interface SpecTurnContext {
  readonly role: 'generation' | 'review' | 'panel';
  readonly purpose: Extract<SpecHostAction, { kind: 'spawn_subagents' }>['purpose'];
  readonly batch: number;
  readonly index: number;
}

/**
 * The planning host authorizes the entire batch before reserving quota. Each invocation returns the
 * observed model and session (the message ID for a stateless Messages call), account and host billing.
 */
export interface ClaudeModelDispatcher {
  readonly billing: SpecBilling;
  authorize(account: SpecAccount): Promise<boolean>;
  invoke(
    invocation: SpecInvocation,
    account: SpecAccount,
    context?: SpecTurnContext,
  ): Promise<{
    text: string;
    route: SpecRoute;
    account: string;
    billing: SpecBilling;
    session_id: string;
  }>;
}
