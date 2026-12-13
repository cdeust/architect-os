// What an interrupted delivery left, and what the next one makes of it (docs/design/journal/214.md). An intent says
// what a delivery was about to do, never that it did it: the remote alone says so. The decision is a closed table,
// over the open intents of the step, the commit of this delivery and where the remote has each branch.
import type { DeliveryEntry, DeliveryIntent, Effect } from './ports.js';

/** A record of the log of the deliveries, as far as the intents read it: an intent, or the step of an entry. */
export type LogRecord = { intent: DeliveryIntent } | { entry: Pick<DeliveryEntry, 'step'> };

/**
 * The intents of `step` that no entry of that step follows, oldest first. An entry closes the intents of its own step
 * alone, and one that names no step (written before the entries named theirs) closes nothing.
 */
export function openIntents(records: readonly LogRecord[], step: string): DeliveryIntent[] {
  let open: DeliveryIntent[] = [];
  for (const record of records) {
    if ('intent' in record) {
      if (record.intent.step === step) open.push(record.intent);
    } else if (record.entry.step === step) open = [];
  }
  return open;
}

/** Where the delivery stands with the intents another run left open. */
export type Resumption =
  | {
      refused: false;
      /** The distinct effects open intents of this very commit and receipt named: replayed, none doubled. */
      resumed: number;
      /** The distinct effects open intents of another commit named that hold nothing back: closed by the entry. */
      superseded: number;
    }
  /**
   * `branch`: a branch left at a commit this one does not extend. `target`: an intent of this commit and receipt made
   * under another target description, whose destination or repository may not be this one's.
   */
  | { refused: 'branch' | 'target' };

/** The branch an effect is about: the one pushed or deleted, or the head of the pull request. */
function branchOf(effect: Effect): string {
  return effect.kind === 'pull request' ? effect.head : effect.branch;
}

/**
 * `open`: the intents of the step that no entry closed. `remoteHead`: where the remote has a branch, as last fetched.
 * `extends`: whether the commit of this delivery descends from another, or is it.
 *
 * An intent of this commit, of this receipt and of this target applied is resumed; of this commit and receipt under
 * another target, it refuses the delivery: what was pushed or opened under that target is not this one's to take up,
 * whatever the receipt admitted (the target applied may change after admission). An intent of another commit is superseded when its branch
 * is not at the commit it named (absent, or moved by someone else: it is not this step's any more), or is at a commit
 * this one extends (the push of this delivery advances it). It refuses the delivery when its branch is still at the
 * commit it named and this commit does not extend it, whatever the effect was to be (a deletion that did not happen
 * leaves the branch as a push did): this delivery cannot take it over, and removing it is not its act, since nothing
 * shows the interrupted delivery is over.
 */
export function resumption(
  open: readonly DeliveryIntent[],
  current: { readonly hash: string; readonly admission: string; readonly target: string },
  remoteHead: (branch: string) => string | undefined,
  extendsCommit: (ancestor: string) => boolean,
): Resumption {
  // An effect is counted once however many interrupted runs recorded it: each run that is interrupted again writes its
  // intents again, and the entry counts the effects left open, not the runs that left them.
  const resumed = new Set<string>();
  const superseded = new Set<string>();
  for (const intent of open) {
    const effect = effectKey(intent);
    if (intent.hash === current.hash && intent.admission === current.admission) {
      if (intent.target !== current.target) return { refused: 'target' };
      resumed.add(effect);
      continue;
    }
    // Still where the interrupted delivery put it, or had it before deleting it, and not a commit this one extends.
    const left = remoteHead(branchOf(intent.effect)) === intent.hash;
    if (left && !extendsCommit(intent.hash)) return { refused: 'branch' };
    superseded.add(effect);
  }
  return { refused: false, resumed: resumed.size, superseded: superseded.size };
}

/**
 * What makes two intents the same effect: the commit, the receipt and the effect. Every effect is built with its fields
 * in one order, by the delivery or by the schema of the log, so its JSON is the same for the same effect.
 */
function effectKey({ hash, admission, effect }: DeliveryIntent): string {
  return JSON.stringify([hash, admission, effect]);
}
