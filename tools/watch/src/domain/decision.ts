// A decision that is proved (journal, §430): what it reads is named here by the caller, and every answer is in a table that
// a program of `rattle/` printed.

/** The yes or no facts a decision reads, each by the name its table gives it, in the order of the table. */
export type Facts = Readonly<Record<string, boolean>>;

/** Takes a decision. One without a table, or facts that are not those it reads, throws a `BandsRefusal`. */
export type Decide = (decision: string, facts: Facts) => string;
