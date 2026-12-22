// The ports of the watch (docs/design/anthropic-watch.md §3 and §5).
import type { GateJob, GateRun } from './gate-runs.js';

/** Why a source cannot be read: a closed list of fixed strings, never an error text nor anything read from a source. */
export type Reason =
  | 'hôte hors liste'
  | 'protocole refusé'
  | 'redirection refusée'
  | 'délai dépassé'
  | 'trop volumineux'
  | 'réseau'
  | 'contenu refusé'
  | `statut ${number}`;

export type Reading = { kind: 'text'; text: string } | { kind: 'unreadable'; reason: Reason };

/** Reads the text at an address: the only way the tool reaches a source. */
export interface Sources {
  fetch(url: string): Promise<Reading>;
}

/** A folder of text files, named by relative paths (the repository, or the folder given to `--keep`). */
export interface Files {
  /** The text of the file, or undefined when there is none. */
  read(path: string): string | undefined;
  exists(path: string): boolean;
  /** Writes the file, creating the folders above it. */
  write(path: string, text: string): void;
}

/** The runs the CI system kept of this repository. A read it refuses, or cannot read whole, throws a `BandsRefusal`. */
export interface CiRuns {
  /** The runs of a workflow file created from one UTC day to another, both included. */
  runs(workflow: string, from: string, to: string): Promise<readonly GateRun[]>;
  /** The conclusion of one attempt of a run. */
  conclusion(run: string, attempt: number): Promise<string | null>;
  /** The jobs of every attempt of a run. */
  jobs(run: string): Promise<readonly GateJob[]>;
}
