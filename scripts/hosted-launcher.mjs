// @ts-check
// What the hosted Spec, Plan and Build give the sessions they start (journal 420): the subscription of the job for the
// host proxy alone, the Claude Code of the lockfile, and an environment that names neither of the job's credentials.
import './require-run.mjs';
import { readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { resolveExecutable, subscriptionCredential } from '@architect-os/sandbox';
import { runLocations } from '@architect-os/sandbox/runtime-context';
import { machineIndependentGitEnvironment, NO_TIME_LIMIT } from '@architect-os/sandbox/git-closed';
import { hostGit } from '../packages/sandbox/dist/src/tree-fingerprint.js';

/**
 * The credential of the job, taken out of the environment of this process: a program it starts later without a closed
 * environment does not inherit it.
 */
export function takeSubscription(env = process.env) {
  const token = env.CLAUDE_CODE_OAUTH_TOKEN;
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return subscriptionCredential(token);
}

const SDK = '@anthropic-ai/claude-agent-sdk';
/** The package of the native Claude Code of this machine. */
export const NATIVE = SDK + '-' + process.platform + '-' + process.arch;

/**
 * What the text of a package-lock.json pins of it; undefined when it does not, or pins another than the SDK asks for.
 * @param {string} text @returns {{ version: string, integrity: string } | undefined}
 */
export function nativePinOf(text) {
  const { packages } = JSON.parse(text);
  const { version, integrity } = packages['node_modules/' + NATIVE] ?? {};
  const asked = packages['node_modules/' + SDK]?.optionalDependencies?.[NATIVE];
  return version && integrity && version === asked ? { version, integrity } : undefined;
}

// npm ci verifies the package archives. The SDK's native optional package has no .bin link.
// Select it from the folder it was installed in even if a different Claude is on the runner PATH.
/** @param {string} root what npm ci installed @param {string} lock the text of the lock file that pins it */
export function pathOfNative(root, lock) {
  const directory = join(root, 'node_modules', NATIVE);
  try {
    const pin = nativePinOf(lock);
    const installed = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    if (
      pin &&
      installed.name === NATIVE &&
      installed.version === pin.version &&
      resolveExecutable('claude', directory) === join(directory, 'claude')
    )
      return [directory, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter);
  } catch {
    // A name, a version and an executable in the exact directory are all required.
  }
  throw Error('LOOP_NATIVE_CLI_UNAVAILABLE');
}

/** The Claude Code of the launcher. */
export function executionPath() {
  const root = dirname(import.meta.dirname);
  return pathOfNative(root, readFileSync(join(root, 'package-lock.json'), 'utf8'));
}

/**
 * The process the sessions of a worktree see: the variables a session needs, the runtime binding of the admitted run,
 * and nothing else of the job. The caller has checked the root and the run.
 * @param {{ root: string, run: string, PATH: string, worktree: string }} launch
 */
export function sessionProcess({ root, run, PATH, worktree }) {
  const { HOME, USER, LOGNAME, SHELL, LANG, LC_ALL, LC_CTYPE } = process.env;
  const { ARCHITECT_OS_ADMISSION_BINDING, ARCHITECT_OS_HOST_XDG_CONFIG_HOME } = process.env;
  return {
    env: {
      HOME,
      USER,
      LOGNAME,
      PATH,
      SHELL,
      LANG,
      LC_ALL,
      LC_CTYPE,
      ...runLocations(root, run),
      ARCHITECT_OS_RUNTIME_ROOT: root,
      ARCHITECT_OS_RUN_DIR: run,
      ARCHITECT_OS_ADMISSION_BINDING,
      ARCHITECT_OS_HOST_XDG_CONFIG_HOME,
      INIT_CWD: worktree,
    },
    argv: [process.execPath],
    execPath: process.execPath,
    cwd: () => worktree,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  };
}

/**
 * The linked worktree of the planning sessions. The sandbox starts a session in a worktree only (`worktree.ts`), and
 * its profile `reviewer` cannot write there. `launcher` is the primary checkout of the job.
 * @param {string} launcher @param {string} name
 */
export function planningWorktree(launcher, name) {
  const worktree = join(launcher, '.claude', 'worktrees', name);
  try {
    // Same closed environment as the admission of a Build.
    const env = machineIndependentGitEnvironment({ GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' });
    hostGit(
      'planning',
      launcher,
      ['worktree', 'add', '-q', '--detach', worktree, 'HEAD'],
      env,
      NO_TIME_LIMIT,
    );
  } catch {
    throw Error('SPEC_WORKTREE_FAILED');
  }
  return worktree;
}

/**
 * The stderr of the hosted sessions and of Step in a public log. Two facts pass: the status and the type of the last
 * answer the subscription refused, as the host proxy names them (journal 284), and the code of a refusal Step names.
 * No message of the upstream, no detail of a refusal and no word of a session passes: `runCodeTool` pipes the stderr
 * of a session into this same stream.
 * @param {(entry: { message_refusal: { status: number, type: string | null } } | { step_refusal: string }) => void} report
 */
export function publicErrors(report) {
  const answer =
    /^architect-os auth proxy: [1-9]\d* answers? of this session refused; the last: (\d{3}) (?:no error type |([a-z_]{1,64}) )/;
  const step = /^architect-os step: ([A-Z][A-Z_]{1,63})(?::|\n|$)/;
  return new Writable({
    write(chunk, _encoding, done) {
      const line = String(chunk);
      const [, status, type] = answer.exec(line) ?? [];
      if (status) report({ message_refusal: { status: Number(status), type: type ?? null } });
      const [, code] = step.exec(line) ?? [];
      if (code) report({ step_refusal: code });
      done();
    },
  });
}
