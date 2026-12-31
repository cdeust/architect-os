// The place of a session of the host (`responses-agent.ts`) without srt: the real tools (`tool-guest.ts`) play in this
// process, on a folder of the test, with the settings.json the real profile gives. What srt itself closes is played by
// features/sandbox/session-tools.feature.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { frames } from '../../src/frames.js';
import type { Sandbox, SandboxExit, SandboxRequest } from '../../src/port.js';
import { loadTemplate, resolveProfile } from '../../src/profile.js';
import type { SessionPlace } from '../../src/responses-agent.js';
import { serveTools, type GuestPlace } from '../../src/tool-guest.js';
import { PKG } from './helpers.js';

/** Folders of one test: the worktree of a session, and the home its profile protects. */
export function sessionFolders() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tools-')));
  const worktree = join(root, 'repo', '.claude', 'worktrees', 'w');
  mkdirSync(worktree, { recursive: true });
  mkdirSync(join(root, 'home', '.ssh'), { recursive: true });
  return { root, worktree, home: join(root, 'home') };
}
export type SessionFolders = ReturnType<typeof sessionFolders>;

/** What the profile writes for a session on `cwd`: the settings.json its tools obey. */
export function guestPlace(root: string, profile: string, cwd: string): GuestPlace {
  const own = mkdtempSync(join(root, 'sandbox-'));
  const vars = {
    home: join(root, 'home'),
    runtime: join(root, 'runtime'),
    repo: dirname(dirname(dirname(cwd))),
    worktree: cwd,
    worktreeName: basename(cwd),
    tmp: join(own, 'tmp'),
    config: join(own, 'config'),
    sandboxes: join(root, 'sandboxes'),
    inputs: cwd,
    authProxyPort: '9',
    sessionToken: '',
  };
  mkdirSync(vars.tmp);
  mkdirSync(vars.config);
  const { files } = resolveProfile(loadTemplate(join(PKG, 'profiles'), profile), vars);
  const settings = join(vars.config, 'settings.json');
  writeFileSync(settings, JSON.stringify(files[settings]));
  return { worktree: cwd, outputs: join(vars.tmp, 'commands'), settings };
}

type Guest = (
  stdin: PassThrough,
  stdout: PassThrough,
  request: SandboxRequest,
  stderr: PassThrough,
) => unknown;

/** A place whose sandboxes are recorded, and play `guest`: the real tools unless a test gives another program. */
export function memoryPlace(root: string, guest?: Guest) {
  const started: { request: SandboxRequest; variables: Readonly<Record<string, string>>; stops: number }[] =
    [];
  const tools: Guest = (stdin, stdout, { profile, cwd }) =>
    serveTools(frames(stdin), stdout, guestPlace(root, profile, cwd));
  const place: SessionPlace = {
    node: '/fixture/node',
    guest: '/fixture/tool-guest-main.mjs',
    lineBytes: 1024 * 1024,
    readLauncher: (file) => readFileSync(join(PKG, file), 'utf8'),
    runner: (variables) => ({
      async start(request): Promise<Sandbox> {
        const session = { request, variables, stops: 0 };
        started.push(session);
        const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()];
        const exit: SandboxExit = { code: null, signal: 'SIGTERM' };
        void (guest ?? tools)(stdin, stdout, request, stderr);
        const stop = async () => {
          session.stops++;
          stdin.end();
          stdout.end();
          return exit;
        };
        return { stdin, stdout, stderr, exited: Promise.resolve(exit), stop };
      },
    }),
  };
  return { place, started };
}
