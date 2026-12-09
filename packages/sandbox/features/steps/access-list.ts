import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  exposesAccessList,
  exposesPosixAccessList,
  requireNoAccessList,
  showsUnreadAccessList,
} from '../../src/state-journal.js';
import { Then, type SandboxWorld } from './helpers.js';

const MAC = 'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share\n';
const PLUS = 'drwx------+ 2 me me 4096 Dec  9 08:41 private\n';
const PLAIN = 'drwx------  2 me me 4096 Dec  9 08:41 private\n';

const exposing: Record<string, string> = {
  'a macOS entry that allows': `${MAC} 0: user:_www allow list,search\n`,
  'a macOS entry that only denies': `${MAC} 0: group:everyone deny delete\n`,
  'a macOS directory without entry': 'drwxr-xr-x  3 me  staff  96  9 déc.  08:41 share\n',
  'a macOS deny entry then an allowing entry of another directory': `${MAC} 0: group:everyone deny delete\n${MAC} 0: user:_www allow list\n`,
  'a macOS allowing entry after three spaces': `${MAC}   0: user:_www allow list\n`,
  'a macOS allowing entry of a two-digit index': `${MAC} 10: user:_www allow list\n`,
  'a macOS allowing word inside another line': `${MAC}note 0: user:_www allow list\n`,
};

Then(
  'the access list read as {string} is {string}',
  function (this: SandboxWorld, listing: string, verdict: string) {
    assert.equal(exposesAccessList(exposing[listing]!) ? 'exposed' : 'harmless', verdict);
  },
);

const unread: Record<string, string> = {
  'a Linux mode with a plus': PLUS,
  'a Linux mode without a plus': PLAIN,
  'a macOS directory with entries printed': `${MAC} 0: group:everyone deny delete\n`,
  'a plus and a deny entry after three spaces': `${MAC}   0: group:everyone deny delete\n`,
  'a plus and a deny entry of a two-digit index': `${MAC} 10: group:everyone deny delete\n`,
  'a plus and an entry word inside another line': `${MAC}note 0: group:everyone deny delete\n`,
  'a name that ends with a plus then a space': 'drwx------ 2 me me 4096 Dec  9 08:41 a+ b\n',
  'a plus on the second line': `total 4\n${PLUS}`,
};

Then(
  'the listing read as {string} leaves an access list unread: {string}',
  function (this: SandboxWorld, listing: string, verdict: string) {
    assert.equal(showsUnreadAccessList(unread[listing]!) ? 'yes' : 'no', verdict);
  },
);

const BASE = 'user::rwx\ngroup::r-x\nmask::r-x\nother::r-x\n';
const head = (name: string) => `# file: ${name}\n# owner: root\n# group: root\n`;
const named = (entry: string) => BASE.replace('group::', `${entry}\ngroup::`);
const posix: Record<string, string> = {
  'only the base entries': head('private') + BASE,
  'the account itself named': head('private') + named('user:1001:rwx'),
  'a group named with the number of the account on the parent': head('private') + named('group:1001:r-x'),
  'another account named on the parent': head('private') + named('user:1002:r-x'),
  'another account named on an ancestor that cannot write':
    head('private') + BASE + '\n' + head('home') + named('user:1002:r-x'),
  'another account named on an ancestor that can write':
    head('private') + BASE + '\n' + head('home') + named('user:1002:rwx'),
  'another account named whose write the mask removes':
    head('private') + BASE + '\n' + head('home') + named('user:1002:rwx\t#effective:r-x'),
  'a named group on an ancestor that can write':
    head('private') + BASE + '\n' + head('home') + named('group:1002:rwx'),
  'a default entry on the parent': head('private') + BASE + 'default:user::rwx\ndefault:other::r-x\n',
  'a default entry on an ancestor':
    head('private') + BASE + '\n' + head('home') + BASE + 'default:user::rwx\n',
  'a named entry of no permission on the parent': head('private') + named('user:1002:---'),
  'a named entry of no permission with trailing blanks': head('private') + named('user:1002:---  '),
  'a mask removing everything with trailing blanks':
    head('private') + named('user:1002:rwx\t#effective:---  '),
  'a default entry that names an account and can write, on an ancestor':
    head('private') + BASE + '\n' + head('home') + BASE + 'default:user:1002:rwx\n',
  'a line of blanks between the blocks': head('private') + BASE + '  \t\n' + head('home') + BASE,
  'an entry of a kind the reading does not know': head('private') + BASE + 'acl::r--\n',
  'a named entry on an ancestor before any header': named('user:1002:rwx'),
  'an owner line that looks like an entry': '# file: private\n# owner: 1002:rwx\n' + BASE,
};

Then(
  'the posix access list of {string} read for the account {int} is {string}',
  function (this: SandboxWorld, kind: string, account: number, verdict: string) {
    assert.equal(exposesPosixAccessList(posix[kind]!, account) ? 'exposed' : 'harmless', verdict);
  },
);

/**
 * A tool in the place of `ls`: a shell script that insists on being called as the host calls it (an option, `--`,
 * the directories, the locale `C`) and prints what the system it stands for would print.
 */
function fakeProbe(directory: string, kind: string): string {
  const header = '#!/bin/sh\n[ "$2" = "--" ] && [ $# -ge 3 ] && [ "$LC_ALL" = "C" ] || exit 3\n';
  const cases: Record<string, string> = {
    'a macOS probe that lists an allowing entry': `-lde) printf '%s\\n' '${MAC.trim()}' ' 0: user:_www allow list' ;;\n -ld) exit 3 ;;`,
    'a macOS probe that lists a deny entry only': `-lde) printf '%s\\n' '${MAC.trim()}' ' 0: group:everyone deny delete' ;;\n -ld) exit 3 ;;`,
    'a probe without -e that shows a plus': `-lde) exit 2 ;;\n -ld) printf '%s\\n' '${PLUS.trim()}' ;;`,
    'a probe without -e that shows none': `-lde) exit 2 ;;\n -ld) printf '%s\\n' '${PLAIN.trim()}' ;;`,
    'a probe that fails': '-lde|-ld) exit 5 ;;',
  };
  const path = join(directory, 'probe.sh');
  writeFileSync(path, `${header}case "$1" in\n ${cases[kind]!}\n *) exit 3 ;;\nesac\n`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

/** A tool in the place of `getfacl`, called as `getfacl -n -p -- <directories>`, that prints what it is given. */
function fakeAclTool(directory: string, listing: string | undefined): string {
  const path = join(directory, 'getfacl.sh');
  const body =
    listing === undefined
      ? 'exit 5\n'
      : `[ "$1" = "-n" ] && [ "$2" = "-p" ] && [ "$3" = "--" ] || exit 3\ncat <<'LISTING'\n${listing}LISTING\n`;
  writeFileSync(path, `#!/bin/sh\n${body}`, { mode: 0o755 });
  chmodSync(path, 0o755);
  return path;
}

Then(
  'the check of the access lists with {string} gives {string}',
  function (this: SandboxWorld, kind: string, verdict: string) {
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'access-list-'));
    this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    const joint = ' and getfacl that ';
    const [lister, reader] = kind.includes(joint) ? kind.split(joint) : [kind, undefined];
    const entries = 'user::rwx\ngroup::r-x\nmask::r-x\nother::r-x\n';
    const file = `# file: ${base}\n# owner: me\n# group: me\n`;
    const readers: Record<string, string | undefined> = {
      'finds no other account': file + entries,
      'finds another account that can write': file + entries.replace('group::', 'user:1002:rwx\ngroup::'),
      fails: undefined,
    };
    const tools = {
      ls: lister === 'the real ls' ? '/bin/ls' : fakeProbe(base, lister!),
      getfacl:
        reader === 'is absent'
          ? join(base, 'absent')
          : reader === undefined
            ? join(base, 'unused')
            : fakeAclTool(base, readers[reader]),
    };
    let outcome = 'accepted';
    try {
      requireNoAccessList([base], tools, 1001);
    } catch (error) {
      const message = (error as Error).message;
      outcome = /could not be read/.test(message)
        ? 'refused as unreadable'
        : /lets another account into/.test(message)
          ? 'refused as open'
          : message;
    }
    assert.equal(outcome, verdict);
  },
);

type Spawn = typeof childProcess.spawnSync;
type Call = { program: string; args: readonly string[]; locale: unknown; keys: string[] };

/** Runs `check` with a `spawnSync` that answers from `answer` and records how it was called. */
function withSpawn(answer: (call: Call) => { status: number; stdout: string }, check: () => void): Call[] {
  const calls: Call[] = [];
  const original = childProcess.spawnSync;
  (childProcess as { spawnSync: unknown }).spawnSync = ((
    program: string,
    args: readonly string[],
    options: { env: Record<string, string> },
  ) => {
    const call = { program, args, locale: options.env['LC_ALL'], keys: Object.keys(options.env) };
    calls.push(call);
    return answer(call);
  }) as Spawn;
  syncBuiltinESMExports();
  try {
    check();
  } finally {
    (childProcess as { spawnSync: unknown }).spawnSync = original;
    syncBuiltinESMExports();
  }
  return calls;
}

Then(
  'the check of the access lists runs {string} with {string}, then {string} with {string}, then {string} with {string}, in the locale {string}',
  function (
    this: SandboxWorld,
    first: string,
    firstOption: string,
    second: string,
    secondOption: string,
    third: string,
    thirdOptions: string,
    locale: string,
  ) {
    const calls = withSpawn(
      ({ program, args }) =>
        program === first && args[0] === firstOption
          ? { status: 2, stdout: '' }
          : program === second
            ? { status: 0, stdout: PLUS }
            : { status: 0, stdout: '# file: /x\n' + BASE },
      () => requireNoAccessList(['/x', '/y'], undefined, 1001),
    );
    assert.deepEqual(
      calls.map(({ program, args }) => [program, ...args]),
      [
        [first, firstOption, '--', '/x', '/y'],
        [second, secondOption, '--', '/x', '/y'],
        [third, ...thirdOptions.split(' '), '--', '/x', '/y'],
      ],
    );
    assert.deepEqual(
      calls.map(({ locale: value, keys }) => [value, keys]),
      calls.map(() => [locale, ['LC_ALL']]),
    );
  },
);

Then('the refusal of a listing of forty lines carries all forty', function (this: SandboxWorld) {
  const listing = Array.from(
    { length: 40 },
    (_, line) => `${MAC.trim()}\n ${line}: user:_www allow list`,
  ).join('\n');
  const message = (() => {
    try {
      withSpawn(
        () => ({ status: 0, stdout: `${listing}\n` }),
        () => requireNoAccessList(['/x']),
      );
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  })();
  assert.equal(message, `an access list lets another account into a private output:\n${listing}\n`);
});
