// Steps of steps-publication.feature: the real `stepsFolder` in a throwaway repository whose .gitignore is the
// committed one, its rename replaced (src/steps-folder.ts, `PublishCalls`) to observe or stage what happens at the one
// visible gesture.
import assert from 'node:assert/strict';
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { HOST_PUBLISH_CALLS, stepsFolder, type PublishCalls } from '../../src/steps-folder.js';
import { git } from './tree-fingerprint.js';
import { Given, ROOT, Then, When, stored, type SandboxWorld } from './helpers.js';

interface Publication {
  repository: string;
  /** What was seen at the instant of the rename, before it. */
  atRename?: { target: boolean; files: string[]; brief?: string; untracked: string };
  error?: unknown;
}

const own = (world: SandboxWorld) => stored<Publication>(world, 'publication');

/** `\n` and `\u0000` written in a scenario are the characters they name. */
const unescape = (text: string): string => text.replaceAll('\\n', '\n').replaceAll('\\u0000', '\0');

const filesOf = (pairs: string[]): Record<string, string> =>
  Object.fromEntries(
    pairs.map((pair) => [pair.slice(0, pair.indexOf('=')), unescape(pair.slice(pair.indexOf('=') + 1))]),
  );

/** The untracked entries git sees under steps/, every file listed. */
const untracked = (repository: string): string =>
  git(repository, 'status', '--porcelain', '--untracked-files=all', '--', 'steps');

/** The folder prepared beside `steps/<name>`, the only entry of steps/ other than the name. */
const preparedOf = (steps: string, name: string): string => {
  const [prepared, ...others] = readdirSync(steps).filter((entry) => entry !== name);
  assert.equal(others.length, 0, `more than one prepared folder: ${readdirSync(steps).join(' ')}`);
  assert.ok(prepared !== undefined, 'no prepared folder beside the name');
  return join(steps, prepared);
};

function attempt(
  world: SandboxWorld,
  calls: Partial<PublishCalls>,
  name: string,
  files: Record<string, string>,
) {
  const state = own(world);
  try {
    stepsFolder(() => state.repository, { ...HOST_PUBLISH_CALLS, ...calls }).publish(name, files);
  } catch (error) {
    state.error = error;
  }
}

Given('a repository whose .gitignore is the committed one, with steps\\/ prepared', function () {
  const repository = mkdtempSync(join(tmpdir(), 'aos-publish-'));
  this.cleanups.push(() => rmSync(repository, { recursive: true, force: true }));
  git(repository, 'init', '-q');
  copyFileSync(join(ROOT, '.gitignore'), join(repository, '.gitignore'));
  git(repository, 'add', '.gitignore');
  git(repository, 'commit', '-q', '-m', 'ignore');
  stepsFolder(() => repository).prepare();
  this.state['publication'] = { repository } satisfies Publication;
});

When(
  'the host publishes {string} with {string} and {string}, observed at the rename',
  function (name: string, first: string, second: string) {
    const state = own(this);
    attempt(
      this,
      {
        rename: (from, to) => {
          const brief = join(from, 'brief.md');
          state.atRename = {
            target: existsSync(to),
            files: readdirSync(from).sort(),
            brief: existsSync(brief) ? readFileSync(brief, 'utf8') : undefined,
            untracked: untracked(state.repository),
          };
          renameSync(from, to);
        },
      },
      name,
      filesOf([first, second]),
    );
    assert.equal(state.error, undefined);
  },
);

When(
  'the host dies at the rename while publishing {string} with {string}',
  function (name: string, first: string) {
    const state = own(this);
    const steps = join(state.repository, 'steps');
    // A death stops the host at this instant: what is on disk now is all it leaves. The scenario keeps a copy of that
    // state by moving the prepared folder back once the publication has run its course.
    let left: string | undefined;
    const keep = mkdtempSync(join(tmpdir(), 'aos-publish-left-'));
    this.cleanups.push(() => rmSync(keep, { recursive: true, force: true }));
    attempt(
      this,
      {
        rename: (from) => {
          left = basename(from);
          // The prepared folder as the death leaves it, copied whole, file by file.
          mkdirSync(join(keep, left));
          for (const file of readdirSync(from)) copyFileSync(join(from, file), join(keep, left, file));
          throw Object.assign(new Error('death'), { code: 'EDEATH' });
        },
      },
      name,
      filesOf([first]),
    );
    assert.ok(left !== undefined);
    renameSync(join(keep, left), join(steps, left));
  },
);

When(
  '{} is planted at {string} just before the rename of {string}',
  function (kind: string, path: string, name: string) {
    const state = own(this);
    const target = join(state.repository, path);
    attempt(
      this,
      {
        rename: (from, to) => {
          if (kind === 'a file') writeFileSync(target, 'occupied\n');
          else if (kind === 'a dangling link') symlinkSync('nowhere', target);
          else if (kind === 'a link to a directory') symlinkSync(state.repository, target);
          else if (kind === 'a directory holding a file') {
            mkdirSync(target);
            writeFileSync(join(target, 'kept.md'), 'occupied\n');
          } else if (kind === 'an empty directory') mkdirSync(target);
          else assert.fail(`unknown kind: ${kind}`);
          renameSync(from, to);
        },
      },
      name,
      { 'brief.md': 'Brief\n' },
    );
  },
);

When('the rename of {string} fails with {string}', function (name: string, code: string) {
  attempt(
    this,
    {
      rename: () => {
        throw Object.assign(new Error(code), { code });
      },
    },
    name,
    { 'brief.md': 'Brief\n' },
  );
});

/** The descriptors this process holds open, by their numbers. */
const openDescriptors = (): string[] => readdirSync('/dev/fd').sort();

When(
  'the host publishes {string} with {string} and a rename that {word}, counting its open descriptors',
  function (name: string, first: string, outcome: string) {
    const before = openDescriptors();
    attempt(
      this,
      outcome === 'succeeds'
        ? {}
        : {
            rename: () => {
              throw Object.assign(new Error('EIO'), { code: 'EIO' });
            },
          },
      name,
      filesOf([first]),
    );
    assert.equal(own(this).error === undefined, outcome === 'succeeds');
    this.state['descriptorsAround'] = { before, after: openDescriptors() };
  },
);

Then('the publication left as many descriptors open as before it', function () {
  const { before, after } = stored<{ before: string[]; after: string[] }>(this, 'descriptorsAround');
  assert.deepEqual(after, before);
});

Then('the sync of the host refuses a closed descriptor with {string}', function (code: string) {
  const directory = mkdtempSync(join(tmpdir(), 'aos-sync-'));
  this.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const descriptor = openSync(directory, 'r');
  closeSync(descriptor);
  assert.throws(() => HOST_PUBLISH_CALLS.sync(descriptor, directory), { code });
});

When('the host publishes {string} with a file named {string}', function (name: string, file: string) {
  attempt(this, {}, name, { 'brief.md': 'Brief\n', [unescape(file)]: 'x' });
});

When(
  'the host publishes {string} with {string} under the umask {int}',
  function (name: string, first: string, mask: number) {
    const before = process.umask(parseInt(String(mask), 8));
    try {
      attempt(this, {}, name, filesOf([first]));
    } finally {
      process.umask(before);
    }
    assert.equal(own(this).error, undefined);
  },
);

When(
  'the host publishes {string} with {string} and {string}, its durability gestures logged',
  function (name: string, first: string, second: string) {
    const state = own(this);
    const steps = join(state.repository, 'steps');
    const log: string[] = [];
    // A path is logged relative to steps/, the prepared folder as `<prepared>`.
    const named = (path: string): string =>
      path === steps
        ? 'steps'
        : path.slice(steps.length + 1).replace(/^\.demo\.publishing-[^/]+/, '<prepared>');
    attempt(
      this,
      {
        sync: (descriptor, path) => {
          log.push(`sync ${named(path)}`);
          HOST_PUBLISH_CALLS.sync(descriptor, path);
        },
        rename: (from, to) => {
          log.push(`rename ${named(from)} ${named(to)}`);
          renameSync(from, to);
        },
      },
      name,
      filesOf([first, second]),
    );
    assert.equal(state.error, undefined);
    this.state['publicationLog'] = log;
  },
);

Then('the gestures were, in order:', function (table: { raw(): string[][] }) {
  assert.deepEqual(
    stored<string[]>(this, 'publicationLog'),
    table.raw().map(([line]) => line),
  );
});

Then('at the rename, {string} was absent', function (_path: string) {
  assert.equal(own(this).atRename?.target, false);
});

Then(
  'at the rename, the prepared folder held exactly {string}, with {string} reading {string}',
  function (names: string, _file: string, text: string) {
    const seen = own(this).atRename;
    assert.deepEqual(seen?.files, names.split(' '));
    assert.equal(seen?.brief, unescape(text));
  },
);

Then('at the rename, git saw nothing untracked in steps\\/', function () {
  assert.equal(own(this).atRename?.untracked, '');
});

Then('git sees nothing untracked in steps\\/', function () {
  const { repository } = own(this);
  // The prepared folder is there, and git does not see it.
  preparedOf(join(repository, 'steps'), 'demo');
  assert.equal(untracked(repository), '');
});

Then('git sees {string} and {string} as untracked', function (first: string, second: string) {
  assert.equal(untracked(own(this).repository), `?? ${first}\n?? ${second}`);
});

Then('the directory steps\\/ of the repository holds exactly {string}', function (names: string) {
  const listing = readdirSync(join(own(this).repository, 'steps'))
    .sort()
    .join(' ');
  assert.equal(listing, names);
});

Then('the entry {string} of the repository is absent', function (path: string) {
  assert.equal(lstatSync(join(own(this).repository, path), { throwIfNoEntry: false }), undefined);
});

Then('the real steps folder of that repository says that {string} does not exist', function (name: string) {
  assert.equal(stepsFolder(() => own(this).repository).held(name), undefined);
});

Then('the publication of {string} is refused with {string}', function (_name: string, message: string) {
  const { error } = own(this);
  assert.ok(error instanceof Error);
  assert.equal(error.message, message);
});

Then('the publication of {string} failed with the code {string}', function (_name: string, code: string) {
  const { error } = own(this);
  assert.ok(error instanceof Error);
  assert.equal((error as NodeJS.ErrnoException).code, code);
});

Then('the planted entry {string} is still {}', function (path: string, kind: string) {
  const { repository } = own(this);
  const target = join(repository, path);
  if (kind === 'a file') assert.equal(readFileSync(target, 'utf8'), 'occupied\n');
  else if (kind === 'a dangling link') assert.equal(readlinkSync(target), 'nowhere');
  else if (kind === 'a link to a directory') assert.equal(readlinkSync(target), repository);
  else assert.deepEqual(readdirSync(target), ['kept.md']);
});

Then('the repository holds {string} reading {string}', function (path: string, text: string) {
  assert.equal(readFileSync(join(own(this).repository, path), 'utf8'), unescape(text));
});

Then('the entry {string} of the repository has the mode {int}', function (path: string, mode: number) {
  const stats = lstatSync(join(own(this).repository, path));
  assert.equal(stats.mode & 0o777, parseInt(String(mode), 8));
});

Given(
  'the folder {string} of the repository holds the gates {string}',
  function (folder: string, files: string) {
    const target = join(own(this).repository, folder);
    mkdirSync(target);
    for (const file of files.split(' ')) writeFileSync(join(target, file), `the gate ${file}\n`);
  },
);

/** A link logged relative to steps/, the prepared folder as `<prepared>`. */
function loggedLinks(world: SandboxWorld, failing?: { file: string; code: string }): Partial<PublishCalls> {
  const steps = join(own(world).repository, 'steps');
  const log: string[] = [];
  world.state['publicationLinks'] = log;
  const named = (path: string): string =>
    path.slice(steps.length + 1).replace(/^\.demo\.publishing-[^/]+/, '<prepared>');
  return {
    link: (from, to) => {
      if (failing !== undefined && to.endsWith(`/${failing.file}`))
        throw Object.assign(new Error(`link failed: ${failing.code}`), { code: failing.code });
      log.push(`link ${named(from)} ${named(to)}`);
      linkSync(from, to);
    },
    // The folder of the step synchronised once its new names are there; the other syncs have their own scenario.
    sync: (descriptor, path) => {
      if (named(path) === 'demo') log.push('sync demo');
      HOST_PUBLISH_CALLS.sync(descriptor, path);
    },
  };
}

When(
  'the host publishes {string} with {string} and {string}, its links logged',
  function (name: string, first: string, second: string) {
    attempt(this, loggedLinks(this), name, filesOf([first, second]));
  },
);

When(
  'the link of {string} fails with {string} while publishing {string} with {string} and {string}',
  function (file: string, code: string, name: string, first: string, second: string) {
    attempt(this, loggedLinks(this, { file, code }), name, filesOf([first, second]));
  },
);

Then('the links were, in order:', function (table: { raw(): string[][] }) {
  const expected = table.raw().map(([line]) => line);
  assert.deepEqual(stored<string[]>(this, 'publicationLinks'), expected[0] === 'none' ? [] : expected);
});

Then(
  'the directory {string} of the repository holds exactly {string}',
  function (folder: string, names: string) {
    assert.deepEqual(readdirSync(join(own(this).repository, folder)).sort(), names.split(' '));
  },
);
