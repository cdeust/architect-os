/**
 * The longest delay a timer of Node takes, about 24.8 days: with a longer one it fires after 1 ms
 * (nodejs.org/api/timers.html, `setTimeout`).
 */
export const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** The same in whole seconds, for a host that takes the duration of a session in seconds and arms a timer with it. */
export const LONGEST_TIMER_SECONDS = Math.floor(LONGEST_TIMER_MS / 1000);

/**
 * The options of an MCP request that lasts as long as its work. Without them the SDK gives up after 60 s
 * (`DEFAULT_REQUEST_TIMEOUT_MSEC`, @modelcontextprotocol/sdk/dist/esm/shared/protocol.d.ts), and it takes no request
 * without a timer.
 */
export const UNTIL_ANSWERED = { timeout: LONGEST_TIMER_MS } as const;
