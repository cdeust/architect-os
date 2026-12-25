import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILES, LIST, type PINS, RATTLE, READER, commit, files, git, put } from '../support/rattle-proof.js';
import { Given, ROOT, Then, stored } from './helpers.js';

/** What the committed folder rattle/ holds: its programs, their tables and the reader of these, and its toolchains. */

const folders = (holding: string): string[] =>
  readdirSync(RATTLE)
    .filter((name) => existsSync(join(RATTLE, name, holding)))
    .sort();
/** The weakened sets that name a file of this crate. */
const weakened = (crate: string): string[] =>
  readdirSync(join(RATTLE, 'weakened')).filter((file) =>
    readFileSync(join(RATTLE, 'weakened', file), 'utf8').includes(`\nRefused: ${crate}/`),
  );
/** The two sets of a decision: one weakens its code, the other its meaning, so that no refusal hides another one. */
const both = (decision: string): string[] => [`${decision}-meaning.patch`, `${decision}-rule.patch`];
/**
 * What has sets of its own beside those that name every program, whose refusal would hide that of the rest. A set
 * alone weakens the code and its meaning together: a property refuses it.
 */
const APART: Record<string, string[]> = {
  github_wait: both('reply'),
  gate_admission: ['unread.patch'],
  job_retry: [
    'fork.patch',
    'relost.patch',
    ...['echo', 'fault', 'job', 'newer', 'note', 'run'].flatMap(both),
  ],
};
/** The program that decides on a merge, whose first decision is the one that the sets of every program weaken. */
const MERGE = 'gate_admission';
/** Each decision after it has its own sets. */
function setsOf(program: string): string[] {
  const apart = APART[program] ?? [];
  if (program !== MERGE) return apart;
  const table = readFileSync(join(RATTLE, 'tables', `${program}.tsv`), 'utf8');
  const [first, ...others] = new Set(
    table.split('\n').flatMap((line) => line.split('\t').slice(0, -1).slice(0, 1)),
  );
  assert.ok(first !== undefined && others.length > 0);
  return [...apart, ...others.flatMap(both)];
}
Then(
  'each program of rattle\\/ has its table, each table its program, and each program is in three weakened sets and in those of its other decisions',
  () => {
    const programs = folders('src/main.rt');
    assert.deepEqual(
      programs.map((name) => `${name}.tsv`),
      readdirSync(join(RATTLE, 'tables')).sort(),
    );
    assert.ok(programs.length > 0);
    for (const name of programs)
      assert.deepEqual(
        weakened(name).sort(),
        [...setsOf(name), 'meaning.patch', 'printing.patch', 'rule.patch'].sort(),
        name,
      );
  },
);
Then('each crate that the programs share is in two weakened sets of its own', () => {
  const shared = folders('src/lib.rt');
  assert.ok(shared.length > 0);
  for (const name of shared)
    assert.deepEqual(weakened(name).sort(), ['library-code.patch', 'library-meaning.patch'], name);
});

/**
 * Each line of the tables asked of the reader by its facts, each fact a function that says it was asked. A fact is needed
 * while two lines that begin with the cells before it answer differently. What the reader does not do as the line says.
 */
const ASK = `
import json, pathlib, runpy, sys
reader = runpy.run_path(sys.argv[1])
asked, wrong = 0, []
for table in sorted(reader["TABLES"].glob("*.tsv")):
    rows = [line.split("\\t") for line in table.read_text().splitlines()]
    titles = {}
    for name, *cells, answer in rows:
        if name not in titles:
            titles[name] = cells
            continue
        asked += 1
        called = []
        facts = {
            fact: lambda fact=fact, cell=cell: called.append(fact) or cell == "1"
            for fact, cell in zip(titles[name], cells, strict=True)
        }
        said = reader["decide"](table.stem, name, **facts)
        whole = {fact: cell == "1" for fact, cell in zip(titles[name], cells, strict=True)}
        same = [row for row in rows if row[0] == name and row[1:-1] != titles[name]]
        needed = next(n for n in range(1, len(cells) + 1) if len({r[-1] for r in same if r[1:n + 1] == cells[:n]}) == 1)
        if said != answer or reader["decide"](table.stem, name, **whole) != answer or called != titles[name][:needed]:
            wrong.append([table.stem, name, *cells])
print(json.dumps([asked, wrong]))
`;
const python = (...args: string[]) => spawnSync('python3', ['-I', '-B', '-c', ...args], { encoding: 'utf8' });
Then(
  'the reader of the tables gives the answer of each line of each table, and asks no fact that changes nothing',
  () => {
    const { stdout, stderr } = python(ASK, join(ROOT, READER));
    assert.equal(stderr, '');
    const lines = readdirSync(join(RATTLE, 'tables')).flatMap((name) =>
      readFileSync(join(RATTLE, 'tables', name), 'utf8')
        .split('\n')
        .filter((line) => line !== '' && !line.endsWith('\tanswer')),
    );
    assert.ok(lines.length > 0);
    assert.deepEqual(JSON.parse(stdout), [lines.length, []]);
  },
);

const REFUSAL = `
import runpy, sys
reader = runpy.run_path(sys.argv[1])
try:
    said = reader["decide"]("probe", sys.argv[2], **{fact: lambda: True for fact in sys.argv[3:]})
    print(f"answered {said}")
except reader["Undecided"] as error:
    print(error)
`;
Given(
  /^the table "(\w+)" with the facts "(\w+)" and "(\w+)", whose lines are((?: [01]{2})*) ?$/,
  function (decision: string, one: string, two: string, lines: string) {
    const root = mkdtempSync(join(tmpdir(), 'aos-table-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    put(root, READER, FILES[`../${READER}`]!);
    const rows = lines
      .split(' ')
      .filter(Boolean)
      .map((cells) => [...cells, cells === '10' ? 'waits' : 'due']);
    const table = [[one, two, 'answer'], ...rows].map((cells) => `${[decision, ...cells].join('\t')}\n`);
    put(root, 'rattle/tables/probe.tsv', table.join(''));
    this.state['reader'] = join(root, READER);
  },
);
Then(
  /^the reader asked for "(\w+)" of ([\w ]+) refuses, and says "(.+)"$/,
  function (decision: string, facts: string, said: string) {
    const { stdout, stderr } = python(REFUSAL, stored<string>(this, 'reader'), decision, ...facts.split(' '));
    assert.deepEqual([stdout, stderr], [`${said}\n`, '']);
  },
);

/** The toolchains of the committed pins.json: every address over HTTPS, every content by its digest, nothing more. */
function assertPins(text: string): void {
  const pins = JSON.parse(text) as (typeof PINS)[];
  assert.ok(Array.isArray(pins) && pins.length > 0, 'pins.json has no toolchain');
  const held = (value: string, form: RegExp): string => {
    assert.match(value, form);
    return value;
  };
  const [https, digest] = [/^https:\/\/github\.com\/\S+$/, /^[0-9a-f]{64}$/];
  for (const { bazel, rattle, modules, claim, ...more } of pins) {
    assert.deepEqual(more, {});
    assert.deepEqual(bazel, { url: held(bazel.url, https), sha256: held(bazel.sha256, digest) });
    assert.deepEqual(rattle, {
      source: held(rattle.source, https),
      commit: held(rattle.commit, /^[0-9a-f]{40}$/),
      url: held(rattle.url, https),
      sha256: held(rattle.sha256, digest),
    });
    assert.deepEqual(modules, {
      'MODULE.bazel': held(modules['MODULE.bazel'], digest),
      'MODULE.bazel.lock': held(modules['MODULE.bazel.lock'], digest),
    });
    assert.deepEqual(claim, {
      program: held(claim.program, digest),
      printing: held(claim.printing, digest),
    });
  }
}
const pinsText = (): string => readFileSync(join(RATTLE, 'pins.json'), 'utf8');
const PIN_BREAKS: Record<string, (pins: Record<string, Record<string, string>>[]) => void> = {
  'without a toolchain': (pins) => void pins.splice(0),
  'that fetches over HTTP': ([pin]) => void (pin!['bazel']!['url'] = 'http://github.com/bazel'),
  'that names a branch of Rattle': ([pin]) => void (pin!['rattle']!['commit'] = 'main'),
  'without the digest of the compiler': ([pin]) => void delete pin!['rattle']!['sha256'],
  'with a short digest': ([pin]) => void (pin!['bazel']!['sha256'] = 'abc'),
  'without the digest of the lock': ([pin]) => void delete pin!['modules']!['MODULE.bazel.lock'],
  'without the digest of what printing may do': ([pin]) => void delete pin!['claim']!['printing'],
  'with a field that nothing reads': ([pin]) => void (pin!['bazel']!['mirror'] = 'https://github.com/x'),
};
Then('the committed pins of the toolchain have the form that the proof reads', () => {
  assertPins(pinsText());
});
Then(/^a copy of the pins (.+) is refused$/, (fault: string) => {
  const broken = PIN_BREAKS[fault];
  assert.ok(broken !== undefined, `no copy of the pins ${fault}`);
  const pins = JSON.parse(pinsText()) as Record<string, Record<string, string>>[];
  broken(pins);
  assert.throws(() => assertPins(JSON.stringify(pins)), /AssertionError|input must be of type string/);
});

/** What record.py takes of the committed folder: in a repository of its own, since the suite also runs without git. */
Then(
  'the proof knows every file of the committed folder, its toolchain, its build files and its claims',
  function () {
    const root = mkdtempSync(join(tmpdir(), 'aos-committed-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const list = JSON.parse(readFileSync(join(RATTLE, LIST), 'utf8')) as string[];
    assert.ok(list.includes('rattle'));
    for (const path of list) cpSync(join(ROOT, path), join(root, 'repository', path), { recursive: true });
    git(join(root, 'repository'), 'init', '--quiet', '-b', 'main');
    commit(join(root, 'repository'), 'The committed folder');
    const { status, stdout, stderr } = spawnSync(
      'python3',
      ['-I', '-B', 'repository/rattle/record.py', 'export', 'repository', 'exported'],
      { cwd: root, encoding: 'utf8' },
    );
    assert.deepEqual([status, stdout, stderr], [0, '', '']);
    assert.deepEqual(
      Object.values(files(join(root, 'exported/rattle'))).sort(),
      Object.values(files(join(root, 'repository/rattle'))).sort(),
    );
  },
);
