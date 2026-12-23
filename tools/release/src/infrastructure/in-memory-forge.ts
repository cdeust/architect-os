import type { Change, Environment } from '../domain/channel.js';
import type { Forge } from '../domain/ports.js';
import type { Version } from '../domain/version.js';

/** What GitHub holds, for a scenario: its lists are written by the calls that change them. */
export interface HeldForge {
  readonly versions: Version[];
  readonly records: Record<Environment, Change[]>;
  /** The mark GitHub gives one release, and the one its public address already serves. */
  latest: string | null;
  served: string | null;
  /** The releases marked as ones users are not sent to. */
  readonly withdrawn: string[];
  readonly passed: string[];
  /** The commits of main, oldest first. */
  readonly history: string[];
  approvers: string[];
  approvals: Record<string, string[]>;
}

/** `Forge` over what a scenario holds. */
export class InMemoryForge implements Forge {
  constructor(private readonly held: HeldForge) {}

  async versions(): Promise<readonly Version[]> {
    return this.held.versions;
  }
  async records(environment: Environment): Promise<readonly Change[]> {
    return this.held.records[environment];
  }
  async latest(): Promise<string | null> {
    return this.held.latest;
  }
  async latestForUsers(): Promise<string | null> {
    return this.held.served;
  }
  async gatePassed(commit: string): Promise<boolean> {
    return this.held.passed.includes(commit);
  }
  async holds(version: string, sought: string): Promise<boolean> {
    const at = this.held.history.indexOf(sought);
    return at >= 0 && at <= this.held.history.indexOf(version);
  }
  async approvers(): Promise<readonly string[]> {
    return this.held.approvers;
  }
  async approvedBy(run: string): Promise<readonly string[]> {
    return this.held.approvals[run] ?? [];
  }
  async recommend({ tag }: Version): Promise<void> {
    this.held.latest = tag;
    this.held.served = tag;
    this.held.withdrawn.splice(0, Infinity, ...this.held.withdrawn.filter((held) => held !== tag));
  }
  async withdraw({ tag }: Version): Promise<void> {
    this.held.withdrawn.push(tag);
  }
  async record(environment: Environment, _version: Version, { tag, reason }: Change): Promise<void> {
    this.held.records[environment].push({ tag, reason });
  }
}
