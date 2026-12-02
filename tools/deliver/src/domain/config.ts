// The descriptive file `tools/deliver/deliver.json` (docs/design/orchestration-fable-5-2.md §14, « Étape 1, la commande
// de livraison »): how the command works on this host, whatever it delivers to. What a delivery is told of one
// repository is the description of its target (`target.ts`). Its strict schema is in infrastructure
// (`deliver-schema.ts`), behind `ParseConfig`.

export interface DeliverConfig {
  description: string;
  /** Where the two outputs of the gate are written, under the reports directory of the admitted run. */
  gateLog: string;
  /** The log of the deliveries, a path that starts with `${state}/`. */
  log: string;
  /** The names of the host variables given to git and to the client of the forge; nothing else is. */
  environment: string[];
  /** The seconds between two questions asked to the forge. */
  pollSeconds: number;
  /**
   * How many times the pull request is asked for again, `pollSeconds` apart, while the forge still shows its head at
   * another commit than the delivered one: GitHub moves the head of a pull request after the push, not with it.
   */
  pullRequestPolls: number;
}

/** Checks a parsed JSON value against the schema of the file; the reason is one line naming each fault. */
export type ParseConfig = (
  raw: unknown,
) => { ok: true; config: DeliverConfig } | { ok: false; reason: string };
