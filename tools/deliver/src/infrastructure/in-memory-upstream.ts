import type { BuildPull, UpstreamRemote } from '../domain/upstream-ports.js';

/** The branch of a maintainer, at the commit the scenario says. */
export class InMemoryUpstream implements UpstreamRemote {
  constructor(public at: string) {}

  tip(): string {
    return this.at;
  }
}

/** A conversation, as the scenario starts it. */
export class InMemoryPull implements BuildPull {
  readonly said: string[] = [];

  comments(): readonly string[] {
    return this.said;
  }

  comment(text: string): void {
    this.said.push(text);
  }
}
