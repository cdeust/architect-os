import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT, Then, When, stored } from './helpers.js';

/**
 * The git of the @claude bot (.github/claude/request.py, journal §192): the record of what the session changed and
 * the push of the publisher are given the closed git of the host, from packages/sandbox/git-closed.json through the
 * one Python reader of that file, and the record a store of its own. Each scenario lays the files out as the model job
 * has them: `control` (the files of the bot), `candidate` (the files of the target) and the home of the runner. The
 * job unpacks the objects of the fetch alone under `request-index` (features/descriptive/claude-bot-request.feature);
 * here a whole git directory stands there, with whatever a scenario leaves in it, to show that the record follows
 * none of it.
 */
const REQUEST = '.github/claude/request.py';
const CLOSED = 'packages/sandbox/git-closed.json';
const READER = 'tools/test-gate/with-tree-lock.py';

type World = Parameters<typeof stored>[0];

interface Layout {
  readonly dir: string;
  readonly control: string;
  readonly candidate: string;
  readonly temp: string;
  readonly home: string;
  readonly mark: string;
  readonly base: string;
}

// The git of the fixtures: no configuration of the machine, a fixed identity. Never the git under test.
const FIXTURE = {
  PATH: '/usr/bin:/bin',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'x',
  GIT_AUTHOR_EMAIL: 'x@example.invalid',
  GIT_COMMITTER_NAME: 'x',
  GIT_COMMITTER_EMAIL: 'x@example.invalid',
};
function fixtureGit(cwd: string, ...args: string[]): string {
  const result = spawnSync('/usr/bin/git', args, { cwd, env: FIXTURE, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

/** The base of every scenario: a text file, a binary one, a script, and a tracked file that an ignore file names. */
function commitBase(candidate: string, more: Record<string, string> = {}): string {
  fixtureGit(candidate, 'init', '--quiet', '.');
  const files: Record<string, string> = {
    'a.txt': 'first\n',
    'gone.dat': '\u0000\u0001\u0002',
    'run.sh': '#!/bin/sh\n',
    '.gitignore': '*.log\n',
    'kept.log': 'tracked though ignored\n',
    'd/crlf.txt': 'line\r\n',
    ...more,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(candidate, name)), { recursive: true });
    writeFileSync(join(candidate, name), text, 'latin1');
  }
  fixtureGit(candidate, 'add', '--force', '.');
  fixtureGit(candidate, 'commit', '--quiet', '-m', 'base');
  return fixtureGit(candidate, 'rev-parse', 'HEAD');
}

function layout(world: World, more: Record<string, string> = {}, request?: string): Layout {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-bot-record-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const control = join(dir, 'workspace/control');
  const candidate = join(dir, 'workspace/candidate');
  const temp = join(dir, 'temp');
  const home = join(dir, 'home');
  for (const file of [REQUEST, CLOSED, READER]) {
    mkdirSync(dirname(join(control, file)), { recursive: true });
    writeFileSync(join(control, file), readFileSync(join(ROOT, file)));
  }
  if (request !== undefined) writeFileSync(join(control, REQUEST), request);
  for (const made of [candidate, join(temp, 'proposal'), home]) mkdirSync(made, { recursive: true });
  const base = commitBase(candidate, more);
  renameSync(join(candidate, '.git'), join(temp, 'request-index'));
  return { dir, control, candidate, temp, home, mark: join(dir, 'RAN'), base };
}

interface Recorded {
  readonly status: number | null;
  readonly out: string;
  readonly patch: string | undefined;
}

/** `request.py record`, as the job runs it: the environment of a runner, whose home is the layout's. */
function record(at: Layout): Recorded {
  const result = spawnSync('python3', ['-I', join(at.control, REQUEST), 'record'], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: at.home,
      XDG_CONFIG_HOME: join(at.home, '.config'),
      RUNNER_TEMP: at.temp,
      GITHUB_WORKSPACE: join(at.dir, 'workspace'),
      BASE_SHA: at.base,
    },
  });
  const patch = join(at.temp, 'proposal/change.patch');
  return {
    status: result.status,
    out: `${result.stdout}${result.stderr}`,
    patch: existsSync(patch) ? readFileSync(patch, 'latin1') : undefined,
  };
}

/** The paths a patch names, each once, sorted. */
const paths = (patch: string): string[] =>
  [...patch.matchAll(/^diff --git a\/(\S+) b\/\S+$/gm)].map((found) => String(found[1])).sort();

/** The edits of a session: a change, a deletion, new files (one binary, one ignored), a mode, an ignored file changed. */
function edit(candidate: string): void {
  writeFileSync(join(candidate, 'a.txt'), 'second\n');
  rmSync(join(candidate, 'gone.dat'));
  writeFileSync(join(candidate, 'kept.log'), 'changed though ignored\n');
  writeFileSync(join(candidate, 'new.log'), 'ignored and never tracked\n');
  chmodSync(join(candidate, 'run.sh'), 0o755);
  mkdirSync(join(candidate, 'n'));
  writeFileSync(join(candidate, 'n/new.bin'), Buffer.from([0xff, 0x00, 0x0a]));
}
const EDITED = ['a.txt', 'gone.dat', 'kept.log', 'n/new.bin', 'run.sh'];

When('the record of the @claude bot is taken of a checkout the session did not touch', function () {
  this.state['recorded'] = record(layout(this));
});

Then('the patch of the record is empty', function () {
  const recorded = stored<Recorded>(this, 'recorded');
  assert.equal(recorded.status, 0, recorded.out);
  assert.equal(recorded.patch, '');
});

When('the record of the @claude bot is taken of a checkout the session edited', function () {
  const at = layout(this);
  edit(at.candidate);
  this.state['layout'] = at;
  this.state['recorded'] = record(at);
});

Then('the patch of the record names each file the session changed and no other', function () {
  const recorded = stored<Recorded>(this, 'recorded');
  assert.equal(recorded.status, 0, recorded.out);
  assert.deepEqual(paths(recorded.patch ?? ''), EDITED);
});

/** Calls a function of a request.py with the standard library alone, and prints what it returns or how it refuses. */
function drive(request: string, lines: string[], args: string[], home: string): string {
  const driver = [
    'import importlib.util, json, sys',
    'from pathlib import Path',
    'spec = importlib.util.spec_from_file_location("request", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'sys.modules["request"] = module',
    'spec.loader.exec_module(module)',
    'try:',
    ...lines.map((line) => `    ${line}`),
    'except module.ClosedGitRefused as refused:',
    '    print(f"refused: {refused}")',
    'except Exception as other:',
    '    print(f"failed: {type(other).__name__}")',
  ].join('\n');
  const result = spawnSync('python3', ['-I', '-c', driver, request, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

Then(
  'the publisher of the @claude bot, given that patch, pushes one commit whose files are those of the checkout',
  function () {
    const at = stored<Layout>(this, 'layout');
    const recorded = stored<Recorded>(this, 'recorded');
    // The forge, in place: a bare repository that holds the commit of the request at the tip of a branch.
    const remote = join(at.dir, 'remote.git');
    fixtureGit(at.dir, 'init', '--quiet', '--bare', remote);
    fixtureGit(
      at.dir,
      '--git-dir',
      join(at.temp, 'request-index'),
      'push',
      '--quiet',
      remote,
      `${at.base}:refs/heads/base`,
    );
    const patch = join(at.temp, 'proposal/change.patch');
    const out = drive(
      join(at.control, REQUEST),
      [
        'target = module.Target("claude/issue-3-9", sys.argv[3], "main", False)',
        'module.push(sys.argv[2], "token-of-the-trial", target, sys.argv[3], Path(sys.argv[4]).read_bytes(),',
        '            "2026-12-09T10:00:00Z", Path(sys.argv[5]))',
        'print("pushed")',
      ],
      [`file://${remote}`, at.base, patch, at.temp],
      at.home,
    );
    assert.equal(out, 'pushed');
    assert.equal(recorded.status, 0);
    const pushed = 'refs/heads/claude/issue-3-9';
    assert.equal(fixtureGit(at.dir, '--git-dir', remote, 'rev-parse', `${pushed}^`), at.base);
    assert.equal(
      fixtureGit(at.dir, '--git-dir', remote, 'log', '-1', '--format=%an <%ae> %aI', pushed),
      'Claude <claude[bot]@users.noreply.github.com> 2026-12-09T10:00:00Z',
    );
    // Every file of the pushed commit, with its mode and its bytes, against the checkout.
    const listed = fixtureGit(at.dir, '--git-dir', remote, 'ls-tree', '-r', pushed)
      .split('\n')
      .map((line) => {
        const [described, name] = line.split('\t') as [string, string];
        return `${described.split(' ')[0]} ${name}`;
      });
    assert.deepEqual(listed, [
      '100644 .gitignore',
      '100644 a.txt',
      '100644 d/crlf.txt',
      '100644 kept.log',
      '100644 n/new.bin',
      '100755 run.sh',
    ]);
    for (const name of ['a.txt', 'd/crlf.txt', 'kept.log', 'n/new.bin', 'run.sh']) {
      const blob = spawnSync('/usr/bin/git', ['--git-dir', remote, 'cat-file', 'blob', `${pushed}:${name}`], {
        env: FIXTURE,
      });
      assert.deepEqual(blob.stdout, readFileSync(join(at.candidate, name)), name);
    }
  },
);

/** A configuration that makes git run a command which leaves the mark: by a file monitor, and by a filter `x`. */
const hostile = (mark: string): string =>
  `[core]\n\tfsmonitor = "touch ${mark}; false"\n[filter "x"]\n\tclean = "touch ${mark}; cat"\n\tsmudge = "touch ${mark}; cat"\n`;
const FILTERED = '* filter=x\n';

/** What a session, or whoever reaches the runner, could have left for the git of the record to follow. */
const LEFT: Record<string, (at: Layout) => void> = {
  'a configuration in the home of the runner that names a file monitor and a filter': (at) => {
    mkdirSync(join(at.home, '.config/git'), { recursive: true });
    writeFileSync(join(at.home, '.config/git/config'), hostile(at.mark));
    writeFileSync(join(at.home, '.gitconfig'), hostile(at.mark));
    writeFileSync(join(at.home, '.config/git/attributes'), FILTERED);
    writeFileSync(join(at.candidate, '.gitattributes'), FILTERED);
  },
  'a configuration of the git directory of the request that names a file monitor and a filter': (at) => {
    writeFileSync(join(at.temp, 'request-index/config'), hostile(at.mark));
    writeFileSync(join(at.temp, 'request-index/info/attributes'), FILTERED);
    writeFileSync(join(at.candidate, '.gitattributes'), FILTERED);
  },
  'hooks in the git directory of the request': (at) => {
    for (const hook of ['pre-commit', 'post-index-change', 'reference-transaction', 'fsmonitor-watchman']) {
      const file = join(at.temp, 'request-index/hooks', hook);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `#!/bin/sh\ntouch ${at.mark}\n`);
      chmodSync(file, 0o755);
    }
  },
  'a common directory of the git directory of the request that leads into the checkout': (at) => {
    mkdirSync(join(at.candidate, 'zz/info'), { recursive: true });
    writeFileSync(join(at.candidate, 'zz/config'), hostile(at.mark));
    writeFileSync(join(at.candidate, 'zz/info/attributes'), FILTERED);
    writeFileSync(join(at.temp, 'request-index/commondir'), `${join(at.candidate, 'zz')}\n`);
  },
  'a git directory at the root of the checkout': (at) => {
    mkdirSync(join(at.candidate, '.git/info'), { recursive: true });
    writeFileSync(join(at.candidate, '.git/HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(at.candidate, '.git/config'), hostile(at.mark));
    writeFileSync(join(at.candidate, '.git/info/attributes'), FILTERED);
  },
};

When('the record of the @claude bot is taken of an edited checkout beside {}', function (kind: string) {
  const leave = LEFT[kind];
  assert.ok(leave !== undefined, `nothing left named "${kind}"`);
  const at = layout(this);
  writeFileSync(join(at.candidate, 'a.txt'), 'second\n');
  leave(at);
  this.state['layout'] = at;
  this.state['recorded'] = record(at);
});

Then('no command was run for it, and the patch holds the edit', function () {
  const at = stored<Layout>(this, 'layout');
  const recorded = stored<Recorded>(this, 'recorded');
  assert.ok(!existsSync(at.mark), 'the git of the record ran a command it was left');
  assert.equal(recorded.status, 0, recorded.out);
  assert.ok(paths(recorded.patch ?? '').includes('a.txt'), recorded.patch ?? '');
  assert.match(recorded.patch ?? '', /^\+second$/m);
});

/** A nested repository with a commit and a configuration that names a file monitor. */
function nest(at: Layout, name: string): void {
  const nested = join(at.candidate, name);
  mkdirSync(nested);
  fixtureGit(nested, 'init', '--quiet', '.');
  writeFileSync(join(nested, 's.txt'), 's\n');
  fixtureGit(nested, 'add', '.');
  fixtureGit(nested, 'commit', '--quiet', '-m', 'nested');
  writeFileSync(join(nested, '.git/config'), hostile(at.mark), { flag: 'a' });
}

const REFUSED: Record<
  string,
  { more?: Record<string, string>; leave?: (at: Layout) => void; reason: string }
> = {
  'a nested repository left in the checkout': {
    leave: (at) => nest(at, 'sub'),
    reason: 'the checkout holds a nested repository',
  },
  'a nested repository without a commit left in the checkout': {
    leave: (at) => {
      mkdirSync(join(at.candidate, 'deep/sub/.git'), { recursive: true });
      writeFileSync(join(at.candidate, 'deep/sub/.git/HEAD'), 'ref: refs/heads/main\n');
      writeFileSync(join(at.candidate, 'deep/sub/.git/config'), hostile(at.mark));
    },
    reason: 'the checkout holds a nested repository',
  },
  'a link named .git left below the root of the checkout': {
    leave: (at) => {
      mkdirSync(join(at.candidate, 'sub'));
      symlinkSync(join(at.temp, 'request-index'), join(at.candidate, 'sub/.git'));
    },
    reason: 'the checkout holds a nested repository',
  },
  'a file named .git left below the root of the checkout': {
    leave: (at) => {
      mkdirSync(join(at.candidate, 'sub'));
      writeFileSync(join(at.candidate, 'sub/.git'), `gitdir: ${join(at.temp, 'request-index')}\n`);
    },
    reason: 'the checkout holds a nested repository',
  },
  'a revision that holds an attributes file': {
    more: { 'd/.gitattributes': '*.txt text eol=crlf\n' },
    reason: 'the revision holds an attributes file: its edits cannot be recorded as they are',
  },
};

When('the record of the @claude bot is asked of {}', function (kind: string) {
  const given = REFUSED[kind];
  assert.ok(given !== undefined, `no checkout named "${kind}"`);
  const at = layout(this, given.more);
  given.leave?.(at);
  this.state['layout'] = at;
  this.state['recorded'] = record(at);
  this.state['reason'] = given.reason;
});

Then('the record fails with its reason, writes no patch and runs no command it was left', function () {
  const at = stored<Layout>(this, 'layout');
  const recorded = stored<Recorded>(this, 'recorded');
  assert.equal(recorded.status, 1, recorded.out);
  assert.match(recorded.out, new RegExp(`^ValueError: ${stored<string>(this, 'reason')}$`, 'm'));
  assert.equal(recorded.patch, undefined);
  assert.ok(!existsSync(at.mark), 'the git of the record ran a command it was left');
});

Then('a revision that records a nested repository is refused by the record of the @claude bot', function () {
  const at = layout(this);
  // The link to a commit, recorded in a second revision built with the git directory of the request.
  const git = (...args: string[]) =>
    fixtureGit(
      at.candidate,
      '--git-dir',
      join(at.temp, 'request-index'),
      '--work-tree',
      at.candidate,
      ...args,
    );
  git('update-index', '--add', '--cacheinfo', `160000,${at.base},sub`);
  const tree = git('write-tree');
  const revision = git('commit-tree', tree, '-p', at.base, '-m', 'with a link');
  git('read-tree', at.base);
  const recorded = record({ ...at, base: revision });
  assert.equal(recorded.status, 1, recorded.out);
  assert.match(recorded.out, /^ValueError: the revision holds a nested repository$/m);
  assert.equal(recorded.patch, undefined);
});

/**
 * The record as it could be written again, each a copy of request.py in its place: what the hostile files above then
 * make it run. The scenarios of the committed script are red on each of these copies.
 */
const WEAKER: Record<string, { from: string; to: string; leave: string }> = {
  'that reads the git directory of the request as its own': {
    from: '[*argv, "--git-dir", store, "--work-tree", str(workspace), *args],',
    to: '[*argv, "--git-dir", str(objects.parent), "--work-tree", str(workspace), *args],',
    leave: 'a configuration of the git directory of the request that names a file monitor and a filter',
  },
  'that starts git with the environment of the runner and no option of the closed git': {
    from: '        argv, environment = closed_git({"GIT_ALTERNATE_OBJECT_DIRECTORIES": str(objects)})\n',
    to: '        argv, environment = ["git"], {**os.environ, "GIT_ALTERNATE_OBJECT_DIRECTORIES": str(objects)}\n',
    leave: 'a configuration in the home of the runner that names a file monitor and a filter',
  },
};

Then('a record of the @claude bot {} runs the command it was left', function (kind: string) {
  const weaker = WEAKER[kind];
  assert.ok(weaker !== undefined, `no record named "${kind}"`);
  const committed = readFileSync(join(ROOT, REQUEST), 'utf8');
  assert.ok(committed.includes(weaker.from), `request.py has no "${weaker.from}"`);
  const at = layout(this, {}, committed.replace(weaker.from, weaker.to));
  writeFileSync(join(at.candidate, 'a.txt'), 'second\n');
  (LEFT[weaker.leave] as (at: Layout) => void)(at);
  record(at);
  assert.ok(existsSync(at.mark), 'the weaker record ran nothing: the scenario would not see it');
});

/** Copies of the descriptive file of the closed git, by name; null removes its reader from the files of the bot. */
const CLOSED_COPIES: Record<string, ((text: string) => string) | null> = {
  'that is not JSON': () => 'closed',
  'without its options': (text) => JSON.stringify({ ...(JSON.parse(text) as object), options: [] }),
  'that names the variable the record sets for itself': (text) => {
    const file = JSON.parse(text) as { environment: Record<string, string> };
    file.environment['GIT_ALTERNATE_OBJECT_DIRECTORIES'] = '/elsewhere';
    return JSON.stringify(file);
  },
  'that names a variable the publisher sets for itself': (text) => {
    const file = JSON.parse(text) as { environment: Record<string, string> };
    file.environment['GIT_CONFIG_COUNT'] = '0';
    return JSON.stringify(file);
  },
  'whose reader is not among the files of the bot': null,
};
const CLOSED_REFUSED =
  'The closed git of the host (packages/sandbox/git-closed.json) could not be read: no git started.';

/** A git that leaves the mark, first on the PATH: a script that started any git by name would run it. */
function trap(at: Layout): string {
  const bin = join(at.dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ntouch ${at.mark}\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return bin;
}

Then(
  'beside a closed git file {} the record and the push of the @claude bot start no git and say why',
  function (kind: string) {
    assert.ok(kind in CLOSED_COPIES, `no closed git file named "${kind}"`);
    const change = CLOSED_COPIES[kind];
    const at = layout(this);
    if (change === null) rmSync(join(at.control, READER));
    else
      writeFileSync(
        join(at.control, CLOSED),
        (change as (text: string) => string)(readFileSync(join(ROOT, CLOSED), 'utf8')),
      );
    writeFileSync(join(at.candidate, 'a.txt'), 'second\n');
    const pushed = drive(
      join(at.control, REQUEST),
      [
        'target = module.Target("claude/issue-3-9", sys.argv[2], "main", False)',
        'module.push("file:///nowhere.git", "token-of-the-trial", target, sys.argv[2], b"", "2026-12-09T10:00:00Z",',
        '            Path(sys.argv[3]))',
        'print("pushed")',
      ],
      [at.base, at.temp],
      at.home,
    );
    // The file that names only what the record sets is still read by the publisher, and the reverse.
    const spares = {
      record: kind === 'that names a variable the publisher sets for itself',
      push: kind === 'that names the variable the record sets for itself',
    };
    if (!spares.push) assert.equal(pushed, `refused: ${CLOSED_REFUSED}`);
    // Its git was started, and failed on a forge that is nowhere.
    else assert.equal(pushed, 'failed: CalledProcessError');
    const bin = trap(at);
    const result = spawnSync('python3', ['-I', join(at.control, REQUEST), 'record'], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: at.home,
        RUNNER_TEMP: at.temp,
        GITHUB_WORKSPACE: join(at.dir, 'workspace'),
        BASE_SHA: at.base,
      },
    });
    if (spares.record) {
      assert.equal(result.status, 0, result.stderr);
    } else {
      assert.equal(result.status, 2, result.stderr);
      assert.equal(
        `${result.stdout}${result.stderr}`,
        `::error title=Git of the @claude bot refused::${CLOSED_REFUSED}\n`,
      );
      assert.ok(!existsSync(join(at.temp, 'proposal/change.patch')));
    }
    assert.ok(!existsSync(at.mark), 'a git found by its name was started');
  },
);

/** What closed_git of a request.py gives beside a closed git file: the argv and the environment, whole. */
function closedOf(
  at: Layout,
  own: Record<string, string>,
): { argv: string[]; environment: Record<string, string> } {
  const out = drive(
    join(at.control, REQUEST),
    [
      'argv, environment = module.closed_git(json.loads(sys.argv[2]))',
      'print(json.dumps({"argv": argv, "environment": environment}))',
    ],
    [JSON.stringify(own)],
    at.home,
  );
  return JSON.parse(out) as { argv: string[]; environment: Record<string, string> };
}

Then(
  'the git of the @claude bot is given the options and the variables of the committed closed git file, and those of a second file beside a second file',
  function () {
    const committed = JSON.parse(readFileSync(join(ROOT, CLOSED), 'utf8')) as {
      options: string[];
      environment: Record<string, string>;
      machineIndependent: Record<string, string>;
    };
    const own = { GIT_TERMINAL_PROMPT: '0' };
    // What the reader of the file sets for itself (tools/test-gate/with-tree-lock.py, `OWN`).
    const reader = { PATH: '/usr/bin:/bin', LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' };
    const at = layout(this);
    assert.deepEqual(closedOf(at, own), {
      argv: ['/usr/bin/git', ...committed.options],
      environment: { ...committed.machineIndependent, ...committed.environment, ...reader, ...own },
    });
    const second = {
      ...committed,
      options: [...committed.options, '--literal-pathspecs'],
      environment: { ...committed.environment, GIT_FLUSH: '1' },
    };
    writeFileSync(join(at.control, CLOSED), JSON.stringify(second));
    assert.deepEqual(closedOf(at, own), {
      argv: ['/usr/bin/git', ...second.options],
      environment: { ...second.machineIndependent, ...second.environment, ...reader, ...own },
    });
  },
);

Then('request.py of the @claude bot starts no program but through its closed git and its guard', function () {
  const text = readFileSync(join(ROOT, REQUEST), 'utf8');
  // Every call that starts a program, by its first argument: the argv of the closed git, or the guard's.
  const started = [...text.matchAll(/subprocess\.run\(\s*\[([^\],]+),/g)].map((found) =>
    String(found[1]).trim(),
  );
  // Four gits (the name of a branch, the fetch, the record, the push) and the guard.
  assert.deepEqual(started.sort(), ['*argv', '*argv', '*argv', '*argv', 'sys.executable']);
  // No call the pattern above did not read, no other way to start a program, and never the environment of the runner.
  assert.equal([...text.matchAll(/subprocess\.(?!DEVNULL|PIPE)\w+/g)].length, started.length);
  assert.doesNotMatch(
    text,
    /os\.(system|exec|popen|spawn|posix_spawn)|\*\*os\.environ|env=os\.environ|dict\(os\.environ\)/,
  );
});
