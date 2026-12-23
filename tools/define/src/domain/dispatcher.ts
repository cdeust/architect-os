import type { SpecAccount, SpecBilling, SpecInvocation, SpecRoute } from '@architect-os/contracts';

const PAUSES = {
  /** The account has reached its limit, or the API is overloaded: no model has read the request. */
  SPEC_MODEL_UNAVAILABLE: 'limit of the account or overload; what is answered is kept, resume the run later',
  /** The machine that runs the sessions is taken back at a given time, and this one had not ended. */
  SPEC_TIME_SPENT: 'the machine is taken back; what is answered is kept, resume the run',
};

/** Not a refusal of the turn: the run stops where it is, and goes on from there later. */
export class RunPaused extends Error {
  constructor(readonly code: keyof typeof PAUSES) {
    super(`${code}: ${PAUSES[code]}`);
  }
}

/**
 * The planning host authorizes the entire batch before reserving quota. Each invocation returns the
 * observed model and session, account and host billing, or throws `RunPaused`.
 */
export interface ClaudeModelDispatcher {
  readonly billing: SpecBilling;
  authorize(account: SpecAccount): Promise<boolean>;
  invoke(
    invocation: SpecInvocation,
    account: SpecAccount,
  ): Promise<{
    text: string;
    route: SpecRoute;
    account: string;
    billing: SpecBilling;
    session_id: string;
  }>;
}
