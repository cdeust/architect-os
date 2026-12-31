import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Assembly, BuildPull, CommitRequest, TreeChange } from '../../src/domain/upstream-ports.js';
import { GhPull } from '../../src/infrastructure/gh-pull.js';
import { GitAssembly } from '../../src/infrastructure/git-assembly.js';
import { InMemoryPull } from '../../src/infrastructure/in-memory-upstream.js';
import { hostOf, temporaryDirectory } from './fixtures.js';
import { content } from './their-version.js';
import { Given, REPOSITORY, Then, When, type DeliverWorld } from './support.js';
import {
  history,
  list,
  real,
  shareEntries,
  startHistory,
  UNKNOWN_COMMIT,
  writeExecutable,
} from './upstream-history.js';

// The adapters of a proposed branch over git and the client of the forge, and their in-memory doubles.

Given(
  /^the (in-memory|git) history of a commit "([^"]*)" that holds "([^"]*)"$/,
  function (this: DeliverWorld, adapter: string, label: string, files: string) {
    startHistory(this, adapter);
    history(this).commit(label, [], list(files));
  },
);

Given(
  'a commit {string} over {string} that changes {string}',
  function (label: string, parents: string, edits: string) {
    history(this).commit(label, list(parents), list(edits));
  },
);

Given(
  'a commit {string} over {string} with an executable {string}, a link {string} and a file whose name git quotes',
  function (label: string, _parent: string, executable: string, link: string) {
    const { writer, record } = real(this);
    writeExecutable(join(writer, executable));
    symlinkSync(executable, join(writer, link));
    writeFileSync(join(writer, 'é "x"\t\n'), 'odd\n');
    record(label);
  },
);

Given(
  'a commit {string} over {string} whose tree holds a name that is not UTF-8',
  function (label: string, parent: string) {
    const h = real(this);
    const blob = h.git(h.writer, 'rev-parse', 'HEAD:README.md').trim();
    // The second one is `é` in UTF-8.
    const names = ['bad-\u00ff', '\u00c3\u00a9'].map((name) => `100644 blob ${blob}\t${name}\0`);
    shareEntries(h, label, parent, names.join(''));
  },
);

const described = (changes: readonly TreeChange[]): string =>
  changes
    .map(({ path, before, after }) => {
      if (before === undefined) return `added ${path}`;
      return `${after === undefined ? 'removed' : 'changed'} ${path}`;
    })
    .join(', ');

const between = (world: DeliverWorld, from: string, to: string): readonly TreeChange[] => {
  const { assembly, hashOf } = history(world);
  return assembly.changes(hashOf(from), hashOf(to));
};

const committed = (world: DeliverWorld): string => world.state['committed'] as string;

Then(
  'the difference from {string} to {string} is {string}',
  function (from: string, to: string, expected: string) {
    assert.equal(described(between(this, from, to)), expected);
  },
);

Then(
  'each side of the difference from {string} to {string} is a regular file or nothing',
  function (from: string, to: string) {
    const sides = between(this, from, to).flatMap(({ before, after }) => [before, after]);
    assert.deepEqual([...new Set(sides.map((side) => side?.mode))].sort(), ['100644', undefined]);
  },
);

const MARKED = '\uFEFFa.ts';

Given(
  'the git history of a commit that holds one file, whose name begins with a byte order mark',
  function () {
    startHistory(this, 'git');
    const { writer, record } = real(this);
    writeFileSync(join(writer, MARKED), 'text\n');
    record('marked');
  },
);

Then('the paths of that commit are this name alone', function () {
  const { assembly, hashOf } = history(this);
  assert.deepEqual(assembly.paths(hashOf('marked')), [MARKED]);
});

Then('the paths of {string} are {string}', function (label: string, expected: string) {
  const { assembly, hashOf } = history(this);
  assert.deepEqual(assembly.paths(hashOf(label)), list(expected));
});

function requested(world: DeliverWorld, from: string, to: string, parent: string): CommitRequest {
  const { hashOf } = history(world);
  return {
    parent: hashOf(parent),
    changes: between(world, from, to),
    message: 'Fix the parser',
    author: { name: 'Ada Lovelace', email: 'ada@example.invalid' },
    datedAs: hashOf(to),
  };
}

Then(
  'the difference from {string} to {string} is committed on {string} through a temporary index',
  function (from: string, to: string, parent: string) {
    const { work, assembly } = real(this);
    const program = join(temporaryDirectory(this), 'git-noting-its-index');
    const note = `[ -z "$GIT_INDEX_FILE" ] || printf '%s\\n' "$GIT_INDEX_FILE" >> '${program}.index'`;
    writeFileSync(program, `#!/bin/sh\n${note}\nexec git "$@"\n`, { mode: 0o755 });
    const request = requested(this, from, to, parent);
    assert.equal(new GitAssembly(work, program).commit(request), assembly.commit(request));
    const [index, ...others] = new Set(readFileSync(`${program}.index`, 'utf8').trimEnd().split('\n'));
    assert.deepEqual(others, []);
    assert.ok(index!.startsWith(join(tmpdir(), 'aos-index-')), index!);
    assert.ok(!existsSync(dirname(index!)));
  },
);

When(
  'the difference from {string} to {string} is committed on {string}',
  function (from: string, to: string, parent: string) {
    const { assembly } = history(this);
    const request = requested(this, from, to, parent);
    this.state['left'] = this.state['signs'] === true ? checkoutState(this) : undefined;
    this.state['request'] = request;
    this.state['committed'] = assembly.commit(request);
  },
);

Then('the commit follows {string} alone', function (label: string) {
  const { target, hashOf } = history(this);
  assert.deepEqual(target.parents(committed(this)), [hashOf(label)]);
});

Then('the paths of the commit are {string}', function (expected: string) {
  assert.deepEqual(history(this).assembly.paths(committed(this)), list(expected));
});

Then(
  'the difference from {string} to the commit is the one from {string} to {string}',
  function (parent: string, from: string, to: string) {
    const { assembly, hashOf } = history(this);
    const expected = between(this, from, to);
    assert.ok(expected.length > 0);
    assert.deepEqual(assembly.changes(hashOf(parent), committed(this)), expected);
  },
);

Then('the same request writes the same commit', function () {
  assert.equal(history(this).assembly.commit(this.state['request'] as CommitRequest), committed(this));
});

Given('the configuration of the checkout names another identity and signs every commit', function () {
  const { work, git } = real(this);
  git(work, 'config', 'user.name', 'Somebody');
  git(work, 'config', 'user.email', 'somebody@example.invalid');
  git(work, 'config', 'commit.gpgSign', 'true');
  git(work, 'config', 'gpg.program', '/usr/bin/false');
  this.state['signs'] = true;
});

/** Everything the adapters must leave as it is: the position, the index and the worktree, and every reference. */
const checkoutState = (world: DeliverWorld): string => {
  const { work, git } = real(world);
  return [
    git(work, 'symbolic-ref', 'HEAD'),
    git(work, 'status', '--porcelain'),
    git(work, 'ls-files', '--stage'),
    git(work, 'for-each-ref'),
  ].join('\n');
};

Then('the worktree of the checkout, its index and its references are as they were', function () {
  assert.equal(checkoutState(this), this.state['left']);
});

Then(
  'git reads the commit as written and committed by {string} at the date of {string}, saying {string}',
  function (author: string, dated: string, message: string) {
    const { work, git, hashOf } = real(this);
    const date = git(work, 'show', '--no-patch', '--format=%cd', '--date=raw', hashOf(dated)).trim();
    const format = '--format=%an <%ae>|%ad|%cn <%ce>|%cd|%G?|%B';
    assert.equal(
      git(work, 'show', '--no-patch', '--date=raw', format, committed(this)),
      `${author}|${date}|${author}|${date}|N|${message}\n\n`,
    );
  },
);

Then('git reads the modes of the commit as {string}', function (modes: string) {
  const { work, git } = real(this);
  const shown = git(work, 'ls-tree', '-z', committed(this))
    .split('\0')
    .map((entry) => entry.replace(/ \w+ \w+\t/, ' '))
    .filter((entry) => list(modes).some((mode) => mode.split(' ')[1] === entry.split(' ')[1]));
  assert.deepEqual(shown, list(modes));
});

Then(
  'the difference from {string} to {string} throws {string}',
  function (from: string, to: string, message: string) {
    assert.throws(() => between(this, from, to), { message });
  },
);

Then('the paths of {string} are refused for the file {string} alone', function (label: string, file: string) {
  const { assembly, hashOf } = history(this);
  const reason = "le dépôt du mainteneur contient un nom de fichier qui n'est pas en UTF-8";
  assert.deepEqual(assembly.paths(hashOf(label)), { reason, files: [file] });
});

Then('the paths of an unknown commit throw {string}', function (message: string) {
  assert.throws(() => history(this).assembly.paths(UNKNOWN_COMMIT), { message });
});

Then('the paths read by a program that does not exist throw {string}', function (message: string) {
  const assembly = new GitAssembly(temporaryDirectory(this), '/no/such/git');
  assert.throws(() => assembly.paths(UNKNOWN_COMMIT), { message });
});

// The merge of three contents.

const bytesOf = (words: string): Buffer => Buffer.from(content(words) as string, 'latin1');

Given(
  'the contents {string}, {string} and {string} in its store',
  function (before: string, after: string, theirs: string) {
    const { put, assembly, hashOf } = history(this);
    put('three', ['start'], { before: content(before), after: content(after), theirs: content(theirs) });
    const added = assembly.changes(hashOf('start'), hashOf('three'));
    this.state['three'] = ['before', 'after', 'theirs'].map(
      (path) => added.find((change) => change.path === path)!.after!.object,
    );
  },
);

const mergedBy = (world: DeliverWorld, assembly: Assembly): string | undefined => {
  const [before, after, theirs] = world.state['three'] as [string, string, string];
  return assembly.merge(before, after, theirs);
};

Then('their merge is {string}', function (words: string) {
  const { assembly } = history(this);
  const merged = mergedBy(this, assembly);
  if (words === 'refused') return assert.equal(merged, undefined);
  assert.equal(assembly.text(merged!), bytesOf(words).toString('latin1'));
  // The object is in the store under its own name, with nothing git printed around it.
  assert.match(merged!, /^[0-9a-f]{40}$/);
});

/** The git of the machine, but for its merge, which ends as the scenario says. */
function endingMerge(world: DeliverWorld, ending: string): GitAssembly {
  const program = join(temporaryDirectory(world), 'git-ending');
  const end = ending === 'is killed' ? 'kill -9 $$' : ending.replace('exits', 'exit');
  const script = `#!/bin/sh\nfor arg in "$@"; do [ "$arg" = merge-file ] && ${end}; done\nexec git "$@"\n`;
  writeFileSync(program, script, { mode: 0o755 });
  return new GitAssembly(real(world).work, program);
}

Then(
  /^their merge by a git that (.+) throws "([^"]*)"$/,
  function (this: DeliverWorld, ending: string, message: string) {
    assert.throws(() => mergedBy(this, endingMerge(this, ending)), { message });
  },
);

Then('their merge by a git that exits 127 is "refused"', function () {
  assert.equal(mergedBy(this, endingMerge(this, 'exits 127')), undefined);
});

Then('the text of an unknown object throws {string}', function (message: string) {
  assert.throws(() => history(this).assembly.text(UNKNOWN_COMMIT), { message });
});

// The branch of the maintainer.

Given('the branch of the maintainer is at {string}', function (label: string) {
  history(this).setUpstream(label);
});

Then('the tip of the maintainer is {string}', function (label: string) {
  const { upstream, hashOf } = history(this);
  assert.equal(upstream.tip(), hashOf(label));
});

Given('the maintainer alone holds a commit {string} with a tag', function (label: string) {
  const { writer, maintainer, git, record, setUpstream } = real(this);
  writeFileSync(join(writer, `${label}.md`), 'theirs\n');
  record(label, 'alone');
  setUpstream(label);
  git(writer, 'push', '--quiet', maintainer, 'HEAD:refs/tags/their-tag');
});

Then(
  'the tip of the maintainer is {string}, which changes no reference of the checkout',
  function (label: string) {
    const before = checkoutState(this);
    const { upstream, hashOf } = history(this);
    assert.equal(upstream.tip(), hashOf(label));
    assert.equal(checkoutState(this), before);
  },
);

Then('the tip of the maintainer throws {string}', function (message: string) {
  assert.throws(() => history(this).upstream.tip(), { message });
});

// The conversation of the merged pull request.

const FAKE_GH = `${REPOSITORY}tools/deliver/fixtures/fake-gh.mjs`;
const NUMBER = 7;
const COMMENTS = `repos/operator/project/issues/${NUMBER}/comments`;

interface Conversation {
  pull: BuildPull;
  /** The answers file of the scripted client. */
  file: string;
  /** What the client answers when it reads, once `text` was written. */
  holds(texts: readonly string[]): void;
}

const pages = (texts: readonly string[]): string =>
  JSON.stringify(texts.map((body) => [{ id: 1, body }])).slice(1, -1);

function ghConversation(
  world: DeliverWorld,
  texts: readonly string[],
  refused?: 'read' | 'write',
): Conversation {
  const file = join(temporaryDirectory(world), 'answers.json');
  const answer = (act: 'read' | 'write', stdout: string) =>
    refused === act ? { exit: 1, stdout: 'secret' } : { stdout };
  const holds = (held: readonly string[]): void =>
    writeFileSync(
      file,
      JSON.stringify({
        [COMMENTS]: answer('read', pages(held)),
        [`--method POST ${COMMENTS}`]: answer('write', '{}'),
      }),
    );
  holds(texts);
  const gh = { program: process.execPath, prefix: [FAKE_GH, file] };
  return { pull: new GhPull('operator/project', NUMBER, gh, process.cwd(), hostOf(world)), file, holds };
}

function inMemoryConversation(texts: readonly string[]): Conversation {
  const pull = new InMemoryPull();
  pull.said.push(...texts);
  return { pull, file: '', holds: () => undefined };
}

const conversation = (world: DeliverWorld): Conversation => world.state['conversation'] as Conversation;

Given(
  /^the (in-memory|gh) conversation of the pull request 7, which says "([^"]*)"$/,
  function (this: DeliverWorld, adapter: string, said: string) {
    this.state['said'] = list(said);
    this.state['conversation'] =
      adapter === 'gh' ? ghConversation(this, list(said)) : inMemoryConversation(list(said));
  },
);

Given(
  /^the gh conversation of the pull request 7, whose client refuses to (read|write)$/,
  function (this: DeliverWorld, act: 'read' | 'write') {
    this.state['conversation'] = ghConversation(this, [], act);
  },
);

When('{string} is written in it', function (text: string) {
  const { pull, holds, file } = conversation(this);
  pull.comment(text);
  // The forge then holds the body the client was given.
  if (existsSync(`${file}.argv`)) {
    const argv = JSON.parse(readFileSync(`${file}.argv`, 'utf8')) as string[];
    holds([...(this.state['said'] as string[]), argv.at(-1)!.replace(/^body=/, '')]);
  }
});

Then('the conversation is {string}', function (expected: string) {
  assert.deepEqual(conversation(this).pull.comments(), list(expected));
});

Then('the client of the conversation received:', function (expected: string) {
  const calls = readFileSync(`${conversation(this).file}.argv`, 'utf8')
    .trimEnd()
    .split('\n');
  assert.deepEqual(
    calls.map((line) => (JSON.parse(line) as string[]).join(' ')),
    expected.split('\n'),
  );
});

Then(
  /^to (read|write) the conversation throws "([^"]*)"$/,
  function (this: DeliverWorld, act: string, message: string) {
    const { pull } = conversation(this);
    assert.throws(() => (act === 'read' ? pull.comments() : pull.comment('text')), { message });
  },
);

Then('to read a conversation by a program that does not exist throws {string}', function (message: string) {
  const gh = { program: '/no/such/gh', prefix: [] };
  const pull = new GhPull('operator/project', NUMBER, gh, process.cwd(), hostOf(this));
  assert.throws(() => pull.comments(), { message });
});
