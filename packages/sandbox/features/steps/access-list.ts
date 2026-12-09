import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  exposesAccessList,
  exposesPosixAccessList,
  requireNoAccessList,
  showsUnreadAccessList,
} from '../../src/state-journal.js';
import { Then, type SandboxWorld } from './helpers.js';

Then(
  'the access list read as {string} is {string}',
  function (this: SandboxWorld, listing: string, verdict: string) {
    const mac = 'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share\n';
    const listings: Record<string, string> = {
      'a macOS entry that allows': `${mac} 0: user:_www allow list,search\n`,
      'a macOS entry that only denies': `${mac} 0: group:everyone deny delete\n`,
      'a macOS directory without entry': 'drwxr-xr-x  3 me  staff  96  9 déc.  08:41 share\n',
      'a macOS deny entry then an allowing entry of another directory': `${mac} 0: group:everyone deny delete\n${mac} 0: user:_www allow list\n`,
    };
    assert.equal(exposesAccessList(listings[listing]!) ? 'exposed' : 'harmless', verdict);
  },
);

Then(
  'the posix access list of {string} read for the account {int} is {string}',
  function (this: SandboxWorld, kind: string, account: number, verdict: string) {
    const base = 'user::rwx\ngroup::r-x\nmask::r-x\nother::r-x\n';
    const head = (name: string) => `# file: ${name}\n# owner: root\n# group: root\n`;
    const lists: Record<string, string> = {
      'only the base entries': head('private') + base,
      'the account itself named': head('private') + base.replace('group::', 'user:1001:rwx\ngroup::'),
      'another account named on the parent':
        head('private') + base.replace('group::', 'user:1002:r-x\ngroup::'),
      'another account named on an ancestor that cannot write':
        head('private') + base + '\n' + head('home') + base.replace('group::', 'user:1002:r-x\ngroup::'),
      'another account named on an ancestor that can write':
        head('private') + base + '\n' + head('home') + base.replace('group::', 'user:1002:rwx\ngroup::'),
      'another account named whose write the mask removes':
        head('private') +
        base +
        '\n' +
        head('home') +
        'user::rwx\nuser:1002:rwx\t#effective:r-x\ngroup::r-x\nmask::r-x\nother::r-x\n',
      'a named group on an ancestor that can write':
        head('private') + base + '\n' + head('home') + base.replace('group::', 'group:1002:rwx\ngroup::'),
      'a default entry on the parent':
        head('private') + base + 'default:user::rwx\ndefault:group::r-x\ndefault:other::r-x\n',
      'a default entry on an ancestor':
        head('private') + base + '\n' + head('home') + base + 'default:user::rwx\ndefault:other::r-x\n',
    };
    assert.equal(exposesPosixAccessList(lists[kind]!, account) ? 'exposed' : 'harmless', verdict);
  },
);

/**
 * A probe in the place of `ls`: a shell script that insists on being called as the host calls it (an option, `--`,
 * the directories, the locale `C`) and prints what the system it stands for would print.
 */
function fakeProbe(directory: string, kind: string): string {
  const header = '#!/bin/sh\n[ "$2" = "--" ] && [ $# -ge 3 ] && [ "$LC_ALL" = "C" ] || exit 3\n';
  const mode = 'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share';
  const plain = 'drwx------  2 me me 4096 Dec  9 08:41 private';
  const cases: Record<string, string> = {
    'a macOS probe that lists an allowing entry': `-lde) printf '%s\\n' '${mode}' ' 0: user:_www allow list' ;;\n -ld) exit 3 ;;`,
    'a macOS probe that lists a deny entry only': `-lde) printf '%s\\n' '${mode}' ' 0: group:everyone deny delete' ;;\n -ld) exit 3 ;;`,
    'a probe without -e that shows a plus': `-lde) exit 2 ;;\n -ld) printf '%s\\n' 'drwx------+ 2 me me 4096 Dec  9 08:41 private' ;;`,
    'a probe without -e that shows none': `-lde) exit 2 ;;\n -ld) printf '%s\\n' '${plain}' ;;`,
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
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'proof-out-'));
    this.cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    const plus = ' and getfacl that ';
    const [lister, reader] = kind.includes(plus) ? kind.split(plus) : [kind, undefined];
    const probe = lister === 'the real ls' ? undefined : fakeProbe(base, lister!);
    const entries = 'user::rwx\ngroup::r-x\nmask::r-x\nother::r-x\n';
    const file = `# file: ${base}\n# owner: me\n# group: me\n`;
    const readers: Record<string, string | undefined> = {
      'finds no other account': file + entries,
      'finds another account that can write': file + entries.replace('group::', 'user:1002:rwx\ngroup::'),
      fails: undefined,
    };
    const acl =
      reader === 'is absent'
        ? join(base, 'absent')
        : reader === undefined
          ? undefined
          : fakeAclTool(base, readers[reader]);
    let outcome = 'accepted';
    try {
      requireNoAccessList([base], probe, acl, 1001);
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

Then(
  'the listing read as {string} leaves an access list unread: {string}',
  function (this: SandboxWorld, listing: string, verdict: string) {
    const listings: Record<string, string> = {
      'a Linux mode with a plus': 'drwx------+ 2 me me 4096 Dec  9 08:41 private\n',
      'a Linux mode without a plus': 'drwx------ 2 me me 4096 Dec  9 08:41 private\n',
      'a macOS directory with entries printed':
        'drwxr-xr-x+  3 me  staff  96  9 déc.  08:41 share\n 0: group:everyone deny delete\n',
    };
    assert.equal(showsUnreadAccessList(listings[listing]!) ? 'yes' : 'no', verdict);
  },
);
