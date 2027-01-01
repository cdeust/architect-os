// What the scenarios of the contract of the forge share: the history, the API of GitHub on the loopback, its last answer.
import { GitHubForge } from '../../src/infrastructure/github-forge.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { REPOSITORY, type Story } from './story.js';
import type { LoopWorld } from './support.js';

export interface Scene {
  story: Story;
  github?: GitHubServer;
  /** What the last call through the API gave, or the message it was refused with. */
  answer?: unknown;
  refusal?: string;
}

export const scene = (world: LoopWorld): Scene => world.state['forgeContract'] as Scene;

export async function github(world: LoopWorld): Promise<GitHubServer> {
  const found = scene(world);
  found.github ??= await startGitHub(world, REPOSITORY, found.story);
  return found.github;
}

export const reader = (server: GitHubServer): GitHubForge =>
  new GitHubForge({ api: server.api, repository: REPOSITORY, token: server.token });
