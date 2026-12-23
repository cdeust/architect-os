import type { SpecAccount, SpecBilling, SpecInvocation, SpecRoute } from '@architect-os/contracts';

const PAUSES = {
  /** The account has reached its limit, or the API is overloaded: no model has read the request. */
  SPEC_MODEL_UNAVAILABLE: 'limit of the account or overload; what is answered is kept, resume the run later',
  /** The machine that runs the sessions is taken back at a given time, and this one had not ended. */
  SPEC_TIME_SPENT: 'the machine is taken back; what is answered is kept, resume the run',
  /** The API does not serve this account: no login that holds, a hold on it, or a bill to settle. */
  SPEC_ACCOUNT_REFUSED:
    'the API refuses the account; what is answered is kept, sign in again or settle its bill, then resume the run',
  /** The host could not start the session: no credential to read, no isolation. */
  SPEC_HOST_UNAVAILABLE:
    'the host could not start the session; what is answered is kept, put that right, then resume the run',
};

/** Not a refusal of the turn: the run stops where it is, and goes on from there later. `reason` is the host's own. */
export class RunPaused extends Error {
  constructor(
    readonly code: keyof typeof PAUSES,
    reason?: string,
  ) {
    super(`${code}: ${PAUSES[code]}${reason === undefined ? '' : `\n${reason}`}`);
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
