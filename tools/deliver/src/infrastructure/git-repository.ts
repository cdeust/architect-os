import { closedGitOptions, hostConfiguredGitEnvironment } from '@architect-os/sandbox/git-closed';
import {
  checkoutIsClean,
  containsGitlink,
  passChangedPaths,
  visibleNestedMarker,
} from '@architect-os/sandbox/git-worktree';
import type { Repository } from '../domain/ports.js';
import { closedEnvironment, runToEndBytes, type Finished, type HostEnvironment } from './host-process.js';

/**
 * A token of the forge, and the https address of the one repository git authenticates with it for
 * (docs/design/journal/213.md): what the git of a delivery is given when its target requires an application.
 */
export interface TokenCredential {
  readonly token: string;
  /** `https://<host>/<owner>/<name>`, without `.git`. */
  readonly address: string;
}

/**
 * The token the client of the forge takes from the host, by the order it follows (`GH_TOKEN`, then `GITHUB_TOKEN`),
 * among the variables `host` gives: git is then given the same one. Undefined when the host sets neither.
 */
export function forgeToken(host: HostEnvironment): string | undefined {
  const given = closedEnvironment(host, {});
  return [given['GH_TOKEN'], given['GITHUB_TOKEN']].find((value) => value !== undefined && value !== '');
}

/**
 * The configuration git reads from its environment (git-config(1), `GIT_CONFIG_COUNT`), so that the token is on no
 * command line: for the address, with and without `.git`, the headers of the host are dropped (an empty value resets
 * the list) and the token is sent as the HTTP password of `x-access-token` (GitHub, « Authenticating as a GitHub App
 * installation »); the list of credential helpers is emptied, so that a refused token never falls back on a
 * credential the operator stored. The environment is read after every file, and the address is the whole of the
 * repository: no entry of a file matches it more closely.
 */
export function tokenConfiguration({ token, address }: TokenCredential): Record<string, string> {
  const header = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  const entries: (readonly [string, string])[] = [['credential.helper', '']];
  for (const url of [address, `${address}.git`]) {
    entries.push([`http.${url}.extraHeader`, ''], [`http.${url}.extraHeader`, header]);
  }
  const variables: Record<string, string> = { GIT_CONFIG_COUNT: String(entries.length) };
  entries.forEach(([key, value], index) => {
    variables[`GIT_CONFIG_KEY_${index}`] = key;
    variables[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return variables;
}

/**
 * Runs git in `cwd` and gives its exit code and what it printed; throws only when git did not run to its end (not found,
 * or a signal). What precedes its subcommand and its whole environment come from packages/sandbox/src/git-closed.ts,
 * with the variables `host` took by the names of deliver.json: the delivery pushes with the credential of the host,
 * or, given a `credential`, with that token and no other.
 */
export function closedGit(
  git: string,
  cwd: string,
  host: HostEnvironment,
  args: string[],
  credential?: TokenCredential,
): Finished<Buffer> & { err: Buffer } {
  const finished = runToEndBytes(
    git,
    [...closedGitOptions(), ...args],
    cwd,
    hostConfiguredGitEnvironment(closedEnvironment(host, {}), {
      GIT_TERMINAL_PROMPT: '0',
      // `isSilence` reads what git says of a failure: in English, whatever language the host asks for.
      LANGUAGE: 'C',
      ...(credential === undefined ? {} : tokenConfiguration(credential)),
    }),
  );
  if (finished === undefined) throw new Error('git could not be run to its end');
  return finished;
}

/** `closedGit`, for a call that has to succeed: an exit code other than 0 and the ones `allowed` throws. */
export function closedGitRun(
  git: string,
  cwd: string,
  host: HostEnvironment,
  args: string[],
  ...allowed: number[]
): Finished<Buffer> {
  return succeeded(closedGit(git, cwd, host, args), args, ...allowed);
}

function succeeded(result: Finished<Buffer>, args: string[], ...allowed: number[]): Finished<Buffer> {
  if (result.status !== 0 && !allowed.includes(result.status))
    throw new Error(`git ${args[0]} exited with code ${result.status}`);
  return result;
}

/**
 * What libcurl says, behind `unable to access '<address>': `, when nothing answered or the connection was cut, with
 * OpenSSL, LibreSSL or GnuTLS, the one of the git of Ubuntu. https://github.com/curl/curl/tree/curl-8_5_0/lib
 */
const NO_CONNECTION = [
  /Could not resolve (host|proxy)|Failed to connect to |Could(n't| not) connect to server|Connection died/,
  /(timed out|timeout) after |SSL connection timeout|Timeout was reached/,
  /Empty reply from server|Recv failure|Send failure|Failure when receiving data|Failed sending /,
  /transfer closed with|Connection closed abruptly|Proxy CONNECT aborted|SSL_ERROR_SYSCALL|unexpected eof while reading/,
  /TLS connection was non-properly terminated|Error in the (pull|push) function/,
  /HTTP\/2 stream \d+ was |HTTP\/?2 framing layer/,
];
/** What git and ssh say of a transfer or a connection that was cut. */
const CUT =
  /RPC failed|early EOF|unexpected disconnect|ssh: (Could not resolve|connect to) host|Connection (closed|reset|timed out)/;
/** A server or a proxy that failed, or that is asked too soon. */
const LATER = /(returned error: |HTTP |response )(5\d\d|408|429)\b|rate limited by /;
/** An answer that no other question changes, and a disk that is full: curl 23 is a write that failed here. */
const REFUSED = /(returned error: |HTTP |response )4(?!08|29)\d\d\b|certificate|curl 23\b|No space left/;

/**
 * Whether git failed because the remote gave no answer: no network, a server that failed, a transfer cut, too many
 * requests. Git ends with 128 for this and for a refusal alike, so its words tell them apart, the addresses it quotes
 * left out. A refusal is a 4xx from the server or a proxy, except 408 and 429, or a certificate that is not accepted.
 *
 * `unable to access` stands before every failure of libcurl, a setting that can never work included. `answered` tells
 * them apart without knowing each word: the settings are the same for every question of this process, so once the
 * remote has answered, a failure to reach it is the network. Before, only the words known here are, and any other stops.
 */
function isSilence(said: string, answered: boolean): boolean {
  const parts = said.split(/'[^'\n]*'/);
  const says = (known: RegExp) => parts.some((part) => known.test(part));
  if (says(REFUSED)) return false;
  return (answered && says(/unable to access /)) || [...NO_CONNECTION, CUT, LATER].some(says);
}

/** An entry of the tree of a commit: its path, its object, and whether it is a regular file. */
export interface TreeEntry {
  path: string;
  object: string;
  regular: boolean;
}

/**
 * The entries of a listing `git ls-tree -r -z --full-tree <commit>` whose path `matches`,
 * `<mode> <type> <object>\t<path>\0`, compared byte for byte: a path is never given to git as a pathspec, whose magic
 * would read it otherwise. A regular file is of mode 100644 or 100755; a link (120000) or a nested repository (160000)
 * is not.
 */
export function treeEntries(listing: Buffer, matches: (path: string) => boolean): TreeEntry[] {
  return listing
    .toString()
    .split('\0')
    .filter((line) => matches(line.slice(line.indexOf('\t') + 1)))
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode, , object] = line.slice(0, tab).split(' ');
      return {
        path: line.slice(tab + 1),
        object: object as string,
        regular: mode === '100644' || mode === '100755',
      };
    });
}

/**
 * A push that can only create `ref`, and sends it alone: the empty lease requires that the ref does not exist, and a
 * `push.followTags` of the operator adds no tag. https://git-scm.com/docs/git-push
 */
export function createOnlyOptions(ref: string): string[] {
  return [`--force-with-lease=${ref}:`, '--no-follow-tags'];
}

/**
 * `Repository` over git, in the delivery worktree: admission checks and fixed argv started without a shell,
 * with a closed environment: the variables of the descriptive file that the host sets, those of
 * packages/sandbox/git-closed.json, `GIT_TERMINAL_PROMPT=0` and `LANGUAGE=C`. Nothing git prints is returned or shown: a method
 * gives the fact its port names, and a failure the port does not name throws a fixed message with the exit code.
 */
export class GitRepository implements Repository {
  /** The remote has answered this process once. */
  private answered = false;

  constructor(
    private readonly worktree: string,
    protected readonly remote: string | undefined,
    private readonly git: string,
    private readonly host: HostEnvironment,
    /** Given when the target requires an application: every call of git then authenticates with this token alone. */
    private readonly credential?: TokenCredential,
  ) {}

  holdsNestedRepository(): boolean {
    // Neither listing enters a nested repository, whatever the tree says of it.
    const index = this.run(['ls-files', '-s', '-z']).out;
    const head = this.run(['ls-tree', '-r', '-z', 'HEAD']).out;
    if (containsGitlink(index) || containsGitlink(head)) return true;
    // A marker found only because a tracked ignore file is no longer the recorded one is not reported here: that
    // tree is not clean, and `isClean` refuses it under its true name (the guard refuses the marker there too).
    const marker = visibleNestedMarker(this.worktree, head);
    return marker !== undefined && marker.changedIgnoreFile === undefined;
  }

  isClean(): boolean {
    return checkoutIsClean(this.worktree);
  }

  head(): string {
    return this.run(['rev-parse', '--verify', 'HEAD^{commit}']).out.toString().trim();
  }

  parents(hash: string): readonly string[] {
    return this.run(['rev-list', '--parents', '-n', '1', hash]).out.toString().trim().split(' ').slice(1);
  }

  changedPaths(parent: string, hash: string): readonly string[] {
    // Refuse to name a different path by substituting invalid bytes or dropping a leading BOM.
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    return passChangedPaths((args) => decoder.decode(this.run(args).out), parent, hash);
  }

  pushAddresses(): readonly string[] {
    return this.addresses('--push');
  }

  readAddresses(): readonly string[] {
    return this.addresses();
  }

  private addresses(...side: '--push'[]): readonly string[] {
    const { status, out } = this.run(['remote', 'get-url', ...side, '--all', this.remote as string], 2);
    if (status !== 0) return [];
    return out
      .toString()
      .split('\n')
      .filter((line) => line.length > 0);
  }

  fetch(): 'unanswered' | undefined {
    return this.refresh();
  }

  refresh(): 'unanswered' | undefined {
    // A `.gitmodules` of the tree can ask git to fetch inside a nested repository, with its own configuration.
    const args = ['fetch', '--quiet', '--prune', '--recurse-submodules=no', this.remote as string];
    const finished = this.start(args);
    if (finished.status !== 0 && isSilence(finished.err.toString(), this.answered)) return 'unanswered';
    succeeded(finished, args);
    this.answered = true;
    return undefined;
  }

  remoteHead(branch: string): string | undefined {
    const { status, out } = this.run(
      ['rev-parse', '--verify', '--quiet', `refs/remotes/${this.remote as string}/${branch}^{commit}`],
      1,
    );
    return status === 0 ? out.toString().trim() : undefined;
  }

  isAncestor(ancestor: string, descendant: string): boolean {
    return this.run(['merge-base', '--is-ancestor', ancestor, descendant], 1).status === 0;
  }

  push(hash: string, branch: string, createOnly?: true): 'pushed' | 'refused' {
    const ref = `refs/heads/${branch}`;
    const { status, out } = this.start([
      'push',
      createOnly ? '--porcelain' : '--quiet',
      '--recurse-submodules=no',
      ...(createOnly ? createOnlyOptions(ref) : []),
      this.remote as string,
      `${hash}:${ref}`,
    ]);
    // An identical existing ref may be reported as up to date even with an empty lease.
    // Git's porcelain marks only a newly created ref with '*'. https://git-scm.com/docs/git-push#_output
    if (
      createOnly &&
      !out
        .toString()
        .split('\n')
        .some((line) => line.startsWith(`*\t${hash}:${ref}\t`))
    )
      return 'refused';
    return status === 0 ? 'pushed' : 'refused';
  }

  committedFile(hash: string, path: string): Uint8Array | undefined {
    const entry = this.entries(hash, (found) => found === path)[0];
    if (entry?.regular !== true) return undefined;
    return this.run(['cat-file', 'blob', entry.object]).out;
  }

  committedEntries(hash: string, path: string): readonly { path: string; regular: boolean }[] {
    return this.entries(hash, (found) => found === path || found.startsWith(`${path}/`)).map((entry) => ({
      path: entry.path,
      regular: entry.regular,
    }));
  }

  /** Every entry of the tree of the commit matching `matches` (`treeEntries`). */
  private entries(hash: string, matches: (path: string) => boolean): TreeEntry[] {
    return treeEntries(this.run(['ls-tree', '-r', '-z', '--full-tree', hash]).out, matches);
  }

  deleteRemoteBranch(branch: string, expected: string): void {
    const ref = `refs/heads/${branch}`;
    this.run([
      'push',
      '--quiet',
      '--recurse-submodules=no',
      `--force-with-lease=${ref}:${expected}`,
      this.remote as string,
      `:${ref}`,
    ]);
  }

  /** Runs git; an exit code other than 0 and the ones `allowed` throws. */
  private run(args: string[], ...allowed: number[]): Finished<Buffer> {
    return succeeded(this.start(args), args, ...allowed);
  }

  /** Runs git and gives its exit code; throws only when git did not run to its end (not found, or a signal). */
  protected start(args: string[]): Finished<Buffer> & { err: Buffer } {
    return closedGit(this.git, this.worktree, this.host, args, this.credential);
  }
}
