// Phase 3 of the delivery: the gate, and the append-only files it judged a base for.
import { onlyAppended } from '../domain/append-only.js';
import type { DeliveryEntry, Gate, Repository } from '../domain/ports.js';
import type { Stop } from './options.js';

/** What stands for the gate where the run of the trial branch is the one judge of the code (journal 499). */
export interface TrialGate {
  /** The commit of the destination the hosted Build started from. */
  readonly destination: string;
}

/** A green verdict of the gate for this commit, reused or played, and the destination commit it judged the commit against. */
async function judgedAgainst(entry: DeliveryEntry, gate: Gate): Promise<Stop | string> {
  let verdict = gate.verdict();
  if (verdict?.hash === entry.hash) entry.gate = 'reused';
  else {
    entry.gate = 'ran';
    if ((await gate.run()) !== 0) return { phase: 'porte', reason: 'porte rouge' };
    verdict = gate.verdict();
    if (verdict?.hash !== entry.hash) {
      return { phase: 'porte', reason: 'le verdict de la porte ne nomme pas ce commit' };
    }
  }
  return (
    verdict.destination ?? {
      phase: 'porte',
      reason: 'le verdict de la porte ne nomme pas de destination',
    }
  );
}

/**
 * Phase 3: the gate of this host, unless the trial is the judge; then the append-only files, from the destination commit
 * the change was judged against, or started from: the delivery compares nothing with the destination itself.
 */
export async function playGate(
  entry: DeliveryEntry,
  appendOnly: readonly string[],
  gate: Gate | TrialGate,
  repository: Repository,
): Promise<Stop | undefined> {
  let base: Stop | string;
  if ('destination' in gate) {
    entry.gate = 'trial';
    base = gate.destination;
  } else base = await judgedAgainst(entry, gate);
  if (typeof base !== 'string') return base;
  entry.base = base;
  for (const path of appendOnly) {
    if (!appendedOnly(repository, base, entry.hash, path)) {
      return { phase: 'porte', reason: "un fichier en ajout seul a changé ailleurs qu'à sa fin" };
    }
  }
  return undefined;
}

/**
 * An entry of `appendOnly`, a file or a directory, between the base and the commit: every file the base records there
 * keeps its bytes as the first bytes of the same file at the commit, and the commit records nothing there that is not a
 * regular file (a link in place of the directory, or in it). A file new at the commit is appended.
 */
function appendedOnly(repository: Repository, base: string, hash: string, path: string): boolean {
  if (repository.committedEntries(hash, path).some((found) => !found.regular)) return false;
  return repository
    .committedEntries(base, path)
    .every((found) =>
      onlyAppended(repository.committedFile(base, found.path), repository.committedFile(hash, found.path)),
    );
}
