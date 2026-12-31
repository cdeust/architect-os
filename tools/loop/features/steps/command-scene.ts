// The job of the loop on a step branch, as the scenarios of features/command.feature see it: its event, its
// environment, the forge on the loopback, and the Intent that forge serves.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAUNCHER_TARGET } from '@architect-os/sandbox/delivery-target';
import type { loopEvent } from '../../src/infrastructure/workflow-event.js';
import { startGitHub, type GitHubServer } from './github-server.js';
import { BRANCH, documentPath, REPOSITORY, type Story } from './story.js';
import { REPOSITORY_ROOT, type LoopWorld } from './support.js';

export interface Scene {
  event: Record<string, unknown>;
  story?: Story;
  base?: string;
  target?: Record<string, unknown>;
  env: Record<string, string | undefined>;
  argv: string[];
  github?: GitHubServer;
  read?: ReturnType<typeof loopEvent>;
  code?: number;
  stdout: string;
  stderr: string;
  summary: string;
  outputs: string;
  /** The bytes of the event file, when they are not the event written as JSON. */
  eventText?: string;
  /** Where the description of the target is, when the job is one of another repository. */
  placed?: string;
  /** The message every read of a forge that fails otherwise than by a refusal throws. */
  forgeFailure?: string;
}

export const scene = (world: LoopWorld): Scene => world.state['loopCommand'] as Scene;

/** The run of the entry GitHub completed for a push of `step/demo`, as `workflow_run` carries it. */
export const runOf = (head: string): Record<string, unknown> => ({
  event: 'push',
  path: '.github/workflows/loop-entry.yml',
  conclusion: 'success',
  head_branch: BRANCH,
  head_sha: head,
  head_repository: { full_name: REPOSITORY },
});

export const feature =
  '# Intent: Read a file\n\nAuthor: Team\nStatus: ready\n\n## Problem\n\nUnclear.\n\n## Proposed outcome\n\nLire été.\n\n## Affected users and systems\n\nReaders.\n\n## Constraints\n\nLow.';
export const source = '<!-- private note -->\n' + feature + '  \n';
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export function serveIntent(server: GitHubServer, story: Story, problem?: string): void {
  const at = story.lastDocument!;
  const paths = story.commits[at]!.tree;
  assert.ok(Array.isArray(paths) && paths.includes(documentPath('intent')));
  const bytes = Buffer.from(
    problem === 'draft'
      ? source.replace('ready', 'draft')
      : problem?.startsWith('provider ')
        ? source.replace('Status: ready', 'Status: ready\nProvider: ' + problem.slice(9))
        : source,
  );
  if (problem === 'invalid UTF-8') bytes[bytes.length - 2] = 255;
  const sha = createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex');
  const entry = {
    path: problem === 'wrong path' ? 'steps/_review/other/intent.md' : documentPath('intent'),
    type: problem === 'submodule' ? 'commit' : 'blob',
    mode: problem === 'symlink' ? '120000' : '100644',
    size: bytes.length,
    sha,
  };
  const tree = {
    truncated: false,
    tree: paths.map((path) =>
      path === documentPath('intent') ? entry : { path, type: 'blob', mode: '100644', sha: at },
    ),
  };
  if (problem === 'substituted content') bytes[bytes.length - 2] = 33;
  const blob = {
    encoding: 'base64',
    sha: problem === 'wrong blob' ? at : sha,
    size: bytes.length,
    content: bytes.toString('base64').replace(/(.{60})/g, '$1\n'),
  };
  if (problem === 'wrong length') blob.size++;
  if (problem === 'missing size') Reflect.deleteProperty(entry, 'size');
  if (problem === 'wrong byte count') {
    entry.size++;
    blob.size++;
  }
  if (problem === 'damaged base64') blob.content += '!';
  const root = '/repos/' + REPOSITORY + '/git/';
  server.faults.set(root + 'trees/' + at, { status: 200, body: JSON.stringify(tree) });
  server.faults.set(root + 'blobs/' + sha, {
    status: problem === 'unavailable blob' ? 502 : 200,
    body: JSON.stringify(blob),
  });
}

/** The job on the branch `told` wrote, served through the API on the loopback, its push completing the entry. */
export async function stepBranch(world: LoopWorld, told: Story): Promise<void> {
  const server = await startGitHub(world, REPOSITORY, told);
  if (told.lastDocument) serveIntent(server, told);
  const target = JSON.parse(readFileSync(join(REPOSITORY_ROOT, LAUNCHER_TARGET), 'utf8')) as Record<
    string,
    unknown
  >;
  world.state['loopCommand'] = {
    event: { workflow_run: runOf(told.refs[BRANCH]!) },
    story: told,
    base: told.refs['main']!,
    target,
    github: server,
    env: {
      GITHUB_EVENT_PATH: '/run/event.json',
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_TOKEN: server.token,
      GITHUB_API_URL: server.api,
      GITHUB_STEP_SUMMARY: '/run/summary.md',
      GITHUB_OUTPUT: '/run/outputs',
    },
    argv: ['decide'],
    stdout: '',
    stderr: '',
    summary: '',
    outputs: '',
  } satisfies Scene;
}

export function jobInputs(found: Scene) {
  return {
    env: found.env,
    readText: (path: string) => {
      if (path === '/run/event.json') return found.eventText ?? JSON.stringify(found.event);
      if (path === (found.placed ?? LAUNCHER_TARGET)) return JSON.stringify(found.target);
      if (path === 'tools/plan/intent-form.json') return readFileSync(join(REPOSITORY_ROOT, path), 'utf8');
      throw new Error(`no file ${path}`);
    },
  };
}
