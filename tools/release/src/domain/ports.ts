import type { Change, Environment } from './channel.js';
import type { Version } from './version.js';

/** What GitHub keeps of the versions and of the environments, read and written through one adapter. */
export interface Forge {
  /** Every published version. */
  versions(): Promise<readonly Version[]>;
  /** What was made live in an environment, oldest first. */
  records(environment: Environment): Promise<readonly Change[]>;
  /** The tag of the release GitHub calls the latest, or null when there is none. */
  latest(): Promise<string | null>;
  /** The tag a user without an account is sent to, or null. */
  latestForUsers(): Promise<string | null>;
  /** Whether the gate judged this commit of main and let it through. */
  gatePassed(commit: string): Promise<boolean>;
  /** Whether the commit of a version is `sought`, or comes after it. */
  holds(version: string, sought: string): Promise<boolean>;
  /** The accounts one of which must approve a job of the environment `production`. */
  approvers(): Promise<readonly string[]>;
  /** The accounts that approved `production` in this run. */
  approvedBy(run: string): Promise<readonly string[]>;
  /** Sends users to this version. */
  recommend(version: Version): Promise<void>;
  /** Marks a version as one users are not sent to. It stays there for who has it. */
  withdraw(version: Version): Promise<void>;
  record(environment: Environment, version: Version, change: Change, run: string): Promise<void>;
}
