import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { ProfileTemplate } from '@architect-os/sandbox';
import { ArchitectureRefused } from '../support/architecture-files.js';
import {
  ISOLATION_FILE,
  PROFILES,
  PROFILES_DIR,
  isolationImage,
  loadIsolation,
  loadProfiles,
  writeIsolationImage,
  type Profile,
  type Profiles,
} from '../support/isolation-image.js';
import { gitMerge } from '../support/git-merge.js';
import { cardsOf, isolationDefects } from '../support/isolation-reading.js';
import { putAt } from '../support/json-path.js';
import { isLoopback } from '../support/reach.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/isolation-diagram.feature on the view of the profiles: the committed file is what
// features/support/isolation-image.ts produces from the six profile files and the words of isolation.json, and
// isolation-reading.ts reads it back against those files. The tripwire reads the sentences of the other views, which are
// written by hand. The text of the file under test is the one the step "the text of the committed file" stores under
// `sourceText`.

const LISTS_OF_PATHS = ['allowWrite', 'allowRead', 'denyRead', 'denyWrite'] as const;

type ListName = 'writes' | 'closes' | 'reads' | 'denied reads' | 'reaches';

function listOf(template: ProfileTemplate, list: ListName): string[] {
  const { filesystem, network } = template.srt;
  switch (list) {
    case 'writes':
      return filesystem.allowWrite;
    case 'closes':
      return filesystem.denyWrite;
    case 'reads':
      return (filesystem.allowRead ??= []);
    case 'denied reads':
      return filesystem.denyRead;
    case 'reaches':
      return network.allowedDomains;
  }
}

const templates = (world: ArchitectWorld) => stored<Profiles>(world, 'profileTemplates');
const words = (world: ArchitectWorld) => stored<unknown>(world, 'isolationWords');
/** The view the profiles and the words of the scenario give. */
const made = (world: ArchitectWorld) => isolationImage(templates(world), words(world));

Given('the six committed profile files of packages\\/sandbox', function () {
  this.state['profileTemplates'] = loadProfiles(join(ROOT, PROFILES_DIR));
  this.state['isolationWords'] = loadIsolation(ROOT);
});

function profileOf(world: ArchitectWorld, name: string): ProfileTemplate {
  assert.ok(PROFILES.includes(name as Profile), `no profile ${name}`);
  return templates(world)[name as Profile];
}

When(
  'the profile {string} gains {string} in its {string} list',
  function (name: string, item: string, list: ListName) {
    listOf(profileOf(this, name), list).push(item);
  },
);

When(
  'the profile {string} loses {string} from its {string} list',
  function (name: string, item: string, list: ListName) {
    const items = listOf(profileOf(this, name), list);
    assert.ok(items.includes(item), `${name} does not hold ${item}`);
    items.splice(items.indexOf(item), 1);
  },
);

// Two branches, one base: each opens one more path in one profile and regenerates the view, which git merges.
When(
  'one branch gives {string} to the {string} list of {string} and another gives {string} to that of {string}, each regenerating the view of the profiles',
  function (first: string, list: ListName, one: string, second: string, other: string) {
    const branch = (...gains: [name: string, item: string][]) => {
      const own = structuredClone(templates(this));
      for (const [name, item] of gains) listOf(own[name as Profile], list).push(item);
      return isolationImage(own, words(this));
    };
    const [ours, theirs] = [branch([one, first]), branch([other, second])];
    this.state['isolationMerge'] = gitMerge({ base: made(this), ours, theirs });
  },
);

Then('git does not merge the view of the profiles', function () {
  const { status } = stored<{ status: number | null }>(this, 'isolationMerge');
  assert.ok(status !== null && status > 0, 'git merged the view of the profiles');
});

When('the profile {string} sets {string} to {string}', function (name: string, key: string, value: string) {
  profileOf(this, name).env.set[key] = value;
});

When(/^the words of the profiles have "([^"]+)" at (.+)$/, function (path: string, value: string) {
  putAt(words(this), path, value);
});

When('the words of the profiles are the text {string}', function (text: string) {
  this.state['isolationWords'] = text;
});

Then('the view of the profiles is what its files give', function () {
  assert.equal(stored<string>(this, 'sourceText'), made(this), 'regenerate with: npm run diagram:isolation');
});

Then('the view of the profiles is not what its files give', function () {
  assert.notEqual(stored<string>(this, 'sourceText'), made(this));
});

Then('the view of the profiles, read back, says what each profile file gives', function () {
  assert.deepEqual(isolationDefects(stored<string>(this, 'sourceText'), templates(this)), []);
});

// The whole of the reason, quotes included: {string} would stop at the first one.
Then(/^the view of the profiles, read back, is refused for exactly '(.*)'$/, function (reason: string) {
  assert.deepEqual(isolationDefects(stored<string>(this, 'sourceText'), templates(this)), [reason]);
});

Then('the view of the profiles, read back, is refused for exactly', function (table: { raw(): string[][] }) {
  assert.deepEqual(
    isolationDefects(stored<string>(this, 'sourceText'), templates(this)),
    table.raw().map((row) => row[0]),
  );
});

Then('the view they give says what each profile file gives', function () {
  assert.deepEqual(isolationDefects(made(this), templates(this)), []);
});

Then('the paths and hosts the words leave out are {string}', function (left: string) {
  const given = (words(this) as { words: Record<string, string> }).words;
  const held = PROFILES.flatMap((name) => {
    const { filesystem, network } = templates(this)[name].srt;
    const hosts = network.allowedDomains.filter((domain) => !isLoopback(domain));
    return [...LISTS_OF_PATHS.flatMap((list) => filesystem[list] ?? []), ...hosts];
  });
  assert.equal([...new Set(held)].filter((value) => !Object.hasOwn(given, value)).join(', '), left);
});

Then(
  'the card {string} they give says {string} under {string}',
  function (id: string, value: string, label: string) {
    const said = cardsOf(made(this)).get(id)?.get(label);
    assert.ok(said?.includes(value), `${id}, ${label}: ${said?.join(', ') ?? 'no such section'}`);
  },
);

Then('the card {string} they give has no section {string}', function (id: string, label: string) {
  assert.equal(cardsOf(made(this)).get(id)?.has(label), false);
});

Then('the view they give says {string}', function (text: string) {
  assert.ok(made(this).includes(text), `the view does not hold ${text}`);
});

Then('the view they give does not say {string}', function (text: string) {
  assert.ok(!made(this).includes(text), `the view holds ${text}`);
});

Then(/^the view of the profiles is refused, because '(.*)'$/, function (reason: string) {
  assert.throws(
    () => made(this),
    (error) => {
      assert.ok(error instanceof ArchitectureRefused, String(error));
      assert.ok(error.reasons.includes(reason), `expected '${reason}' in:\n${error.reasons.join('\n')}`);
      return true;
    },
  );
});

/** The tripwire of the image of the architecture: a template string (`${`), a network list host (port left out), any case. */
function tripwire(svg: string, profiles: Profiles): string[] {
  const findings: string[] = [];
  for (const template of svg.matchAll(/[^\s<>"]*\$\{[^\s<>"]*/g))
    findings.push(`a template string: ${template[0]}`);
  const lower = svg.toLowerCase();
  const hosts = new Set(
    Object.values(profiles)
      .flatMap((template) => template.srt.network.allowedDomains)
      .map((host) => host.replace(/:.*$/, '')),
  );
  for (const host of hosts)
    if (lower.includes(host.toLowerCase())) findings.push(`a host of a network list: ${host}`);
  return findings;
}

Then('the image of the architecture passes its tripwire', function () {
  assert.deepEqual(tripwire(stored<string>(this, 'sourceText'), templates(this)), []);
});

Then(
  'the image of the architecture is stopped by its tripwire for exactly',
  function (table: { raw(): string[][] }) {
    assert.deepEqual(
      tripwire(stored<string>(this, 'sourceText'), templates(this)),
      table.raw().map((row) => row[0] as string),
    );
  },
);

/**
 * Everything under `dir`, by its path relative to `root`: a directory ends with "/" and is listed as such, a file with
 * what identifies a write (its size, its inode, the nanosecond of its last modification and of its last change) and its
 * content, so that a file rewritten with the same bytes is not the same entry, by its times. The time of a directory
 * is left out: the first file written in it moves it.
 */
function snapshot(root: string, dir = root): Map<string, string> {
  const entries = new Map<string, string>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const name = relative(root, path);
    if (entry.isDirectory()) {
      entries.set(`${name}/`, 'directory');
      for (const [k, v] of snapshot(root, path)) entries.set(k, v);
    } else {
      const stat = statSync(path, { bigint: true });
      entries.set(
        name,
        `file ${stat.size} ${stat.ino} ${stat.mtimeNs} ${stat.ctimeNs} ${readFileSync(path, 'utf8')}`,
      );
    }
  }
  return entries;
}

Given(
  'a temporary copy of the repository holding the six profiles, the words of their view and a folder of diagrams',
  function () {
    const root = mkdtempSync(join(tmpdir(), 'aos-isolation-diagram-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'packages', 'sandbox'), { recursive: true });
    cpSync(join(ROOT, PROFILES_DIR), join(root, PROFILES_DIR), { recursive: true });
    mkdirSync(join(root, 'docs', 'diagrams'), { recursive: true });
    writeFileSync(join(root, 'docs', 'diagrams', 'architecture.svg'), 'another image');
    mkdirSync(join(root, 'docs', 'diagrams', 'architecture'));
    cpSync(join(ROOT, ISOLATION_FILE), join(root, ISOLATION_FILE));
    this.state['copyRoot'] = root;
    this.state['snapshots'] = [snapshot(root)];
  },
);

When('the function of the script is run on the copy', function () {
  const root = stored<string>(this, 'copyRoot');
  this.state['wrote'] = [
    ...((this.state['wrote'] as boolean[] | undefined) ?? []),
    writeIsolationImage(root),
  ];
  (this.state['snapshots'] as Map<string, string>[]).push(snapshot(root));
});

Then('the copy listed before the runs holds exactly', function (table: { raw(): string[][] }) {
  assert.deepEqual(
    [...(stored<Map<string, string>[]>(this, 'snapshots')[0] as Map<string, string>).keys()].sort(),
    table.raw().map((row) => row[0] as string),
  );
});

Then('the first run wrote exactly one file, {string}', function (file: string) {
  const [before, first] = stored<Map<string, string>[]>(this, 'snapshots') as [
    Map<string, string>,
    Map<string, string>,
  ];
  const changed = [...first.keys()].filter((path) => before.get(path) !== first.get(path));
  assert.deepEqual(changed, [file]);
  assert.deepEqual(
    [...before.keys()].filter((path) => !first.has(path)),
    [],
  );
  assert.equal(readFileSync(join(stored<string>(this, 'copyRoot'), file), 'utf8'), made(this));
});

Then('the second run changed nothing in the copy', function () {
  const [, first, second] = stored<Map<string, string>[]>(this, 'snapshots') as [
    Map<string, string>,
    Map<string, string>,
    Map<string, string>,
  ];
  assert.deepEqual([...second], [...first]);
});

Then('the runs wrote {string}', function (expected: string) {
  assert.deepEqual(stored<boolean[]>(this, 'wrote').map(String).join(', '), expected);
});
