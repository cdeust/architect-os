import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { BREAKS } from '../support/architecture-breaks.js';
import { readsTheChange } from '../support/files-run-breaks.js';
import {
  type Json,
  brick,
  copy,
  copyOf,
  dropRows,
  generate,
  markReady,
  views,
} from '../support/architecture-copy.js';
import {
  ARCHITECTURE_DIR,
  ARCHITECTURE_IMAGE,
  CATALOGUE_DIR,
  CATALOGUE_INDEX,
  EXPLAIN_DIR,
  OVERVIEW_IMAGE,
  REGENERATE,
  ROADMAP_FILE,
  architectureImages,
  loadSources,
  writeArchitectureImages,
  type Sources,
} from '../support/architecture-image.js';
import { loadTogether, togetherView } from '../support/three-repositories-image.js';
import { loadSyntheticModel } from '../support/diagram-model.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/architecture-diagram.feature, overview-diagram.feature and
// explanation-diagrams.feature: each view of docs/diagrams/ is what features/support/architecture-image.ts produces
// from docs/diagrams/architecture/ and the roadmap, a broken copy of those files is refused by its name, and two
// changes to two bricks or two steps merge into what the merged files give. Every scenario that breaks or changes a
// copy starts from the synthetic model of features/fixtures/diagram-model/ (features/support/diagram-model.ts,
// journal §227), whose views are what the generators give from it: no scenario names a brick, a gap or a count of
// architect-os, so none goes red when one of them changes on main.

function committedViews(): Map<string, string> {
  const svgs = new Map<string, string>();
  for (const path of [
    ARCHITECTURE_IMAGE,
    CATALOGUE_INDEX,
    OVERVIEW_IMAGE,
    ...[CATALOGUE_DIR, EXPLAIN_DIR].flatMap((dir) =>
      readdirSync(join(ROOT, dir)).map((name) => join(dir, name)),
    ),
  ])
    svgs.set(path, readFileSync(join(ROOT, path), 'utf8'));
  return svgs;
}

const STALE = `the file is not what ${ARCHITECTURE_DIR}/ gives; regenerate with: ${REGENERATE}`;

Given('the files of the views of the architecture, as committed', function () {
  this.state['architectureCopy'] = copyOf(loadSources(ROOT), committedViews());
});

// The synthetic model: its views are those the generators give from its files, as a committed view is.
Given('the files of the synthetic model of the views', function () {
  const { sources } = loadSyntheticModel(ROOT);
  this.state['architectureCopy'] = copyOf(sources, architectureImages(sources));
});

Then('the view {string} they give is the committed one', function (path: string) {
  const c = copy(this);
  assert.ok(c.svgs.has(path), `no committed view ${path}`);
  assert.equal(views(c).get(path), c.svgs.get(path), STALE);
});

Then('the committed contents, index and images of the parts are exactly those they give', function () {
  const c = copy(this);
  const catalogue = (all: Map<string, string>) =>
    new Map(
      [...all].filter(
        ([path]) => path === ARCHITECTURE_IMAGE || path === CATALOGUE_INDEX || path.startsWith(CATALOGUE_DIR),
      ),
    );
  const [given, committed] = [catalogue(views(c)), catalogue(c.svgs)];
  // An image of a part frame.json no longer holds would stay behind, linked by nothing.
  assert.deepEqual([...committed.keys()].sort(), [...given.keys()].sort());
  for (const [path, text] of given) assert.equal(text, committed.get(path), `${path}: ${STALE}`);
});

When(
  'the committed view {string} has {string} replaced by {string}',
  function (path: string, from: string, to: string) {
    const c = copy(this);
    const svg = c.svgs.get(path);
    assert.ok(svg !== undefined && svg.includes(from), `the view ${path} does not say "${from}"`);
    c.svgs.set(path, svg.replace(from, to));
  },
);

When('the brick {string} says {string}', function (id: string, sentence: string) {
  brick(copy(this), id)['text'] = sentence;
});

Then('the committed view {string} is refused, because {string}', function (path: string, reason: string) {
  const c = copy(this);
  assert.notEqual(views(c).get(path), c.svgs.get(path));
  assert.equal(reason, STALE);
});

// The script on a copy of what it reads: the files of the views, the roadmap, every path a brick or a step names,
// and every file of the tree the literal checks read, recorded while the views are made from the tree.

function snapshot(root: string, dir = root): Map<string, string> {
  const entries = new Map<string, string>();
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const key = relative(root, path);
    const stat = statSync(path, { bigint: true });
    if (stat.isDirectory()) {
      entries.set(`${key}/`, `directory ${stat.ino} ${stat.mtimeNs}`);
      for (const [k, v] of snapshot(root, path)) entries.set(k, v);
    } else
      entries.set(
        key,
        `file ${stat.size} ${stat.ino} ${stat.mtimeNs} ${stat.ctimeNs} ${readFileSync(path, 'utf8')}`,
      );
  }
  return entries;
}

Given('a temporary copy of the files of the views of the architecture', function () {
  const root = mkdtempSync(join(tmpdir(), 'aos-architecture-diagram-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(ROOT, ARCHITECTURE_DIR), join(root, ARCHITECTURE_DIR), { recursive: true });
  mkdirSync(join(root, dirname(ROADMAP_FILE)), { recursive: true });
  copyFileSync(join(ROOT, ROADMAP_FILE), join(root, ROADMAP_FILE));
  const sources = loadSources(ROOT);
  const placeholder = (path: string) => {
    const clean = path.replace(/\/$/, '');
    if (lstatSync(join(ROOT, clean)).isDirectory()) mkdirSync(join(root, clean), { recursive: true });
    else {
      mkdirSync(join(root, dirname(clean)), { recursive: true });
      writeFileSync(join(root, clean), '');
    }
  };
  for (const value of sources.bricks.values()) {
    const b = value as { paths?: string[]; evidence?: string[]; components?: string[] };
    for (const path of [...(b.paths ?? []), ...(b.evidence ?? []), ...(b.components ?? [])])
      placeholder(path);
  }
  for (const a of (sources.frame as { anchors: { owners: string[] }[] }).anchors)
    for (const path of a.owners) placeholder(path);
  // What the views read, list or name: the files of these keep their text, the folders are made.
  const read = new Set<string>();
  const kept = (path: string) => (read.add(path), path);
  const recorded: Sources = {
    ...sources,
    readText: (path) => sources.readText(kept(path)),
    listFiles: (path) => sources.listFiles(path).map(kept),
    kindOf: (path) => sources.kindOf(kept(path)),
  };
  architectureImages(recorded);
  const { file, example } = loadTogether(ROOT);
  togetherView(recorded, file, example);
  for (const path of read)
    if (sources.kindOf(path) === 'file') {
      mkdirSync(join(root, dirname(path)), { recursive: true });
      copyFileSync(join(ROOT, path), join(root, path));
    } else if (sources.kindOf(path) === 'directory') mkdirSync(join(root, path), { recursive: true });
  this.state['scriptRoot'] = root;
  this.state['scriptSnapshots'] = [snapshot(root)];
});

When('the function of the architecture script is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  const snapshots = stored<Map<string, string>[]>(this, 'scriptSnapshots');
  const wrote: string[][] = [];
  for (let run = 0; run < 2; run += 1) {
    wrote.push(writeArchitectureImages(root));
    snapshots.push(snapshot(root));
  }
  this.state['scriptWrote'] = wrote;
});

Then(
  'the first run wrote exactly these files, and created their folders',
  function (table: { raw(): string[][] }) {
    const expected = table.raw().map(([path]) => path!);
    const [first] = stored<string[][]>(this, 'scriptWrote');
    assert.deepEqual([...first!].sort(), [...expected].sort());
    const [before, after] = stored<Map<string, string>[]>(this, 'scriptSnapshots');
    const changed = [...new Set([...before!.keys(), ...after!.keys()])].filter(
      (key) => before!.get(key) !== after!.get(key),
    );
    // The folder that receives a new file changes its own times; nothing else may change.
    assert.deepEqual(
      changed.sort(),
      [...expected, 'docs/', 'docs/diagrams/', 'docs/diagrams/catalogue/', 'docs/diagrams/explain/'].sort(),
    );
  },
);

Then('the second run wrote nothing and changed nothing', function () {
  const [, second] = stored<string[][]>(this, 'scriptWrote');
  assert.deepEqual(second, []);
  const [, first, again] = stored<Map<string, string>[]>(this, 'scriptSnapshots');
  assert.deepEqual([...again!], [...first!]);
});

When('the brick {string} is marked gap {string} in the copy', function (id: string, gap: string) {
  const b = brick(copy(this), id);
  b['status'] = 'gap';
  b['gap'] = [gap];
  delete b['evidence'];
  delete b['beyond'];
});

When('the brick {string} is marked ready in the copy', function (id: string) {
  markReady(copy(this), id);
});

When('the brick {string} is marked n\\/a in the copy', function (id: string) {
  const c = copy(this);
  const b = brick(c, id);
  dropRows(c, b, id);
  b['status'] = 'n/a';
  b['reason'] = 'out of scope';
  delete b['evidence'];
  delete b['gap'];
  delete b['roadmap'];
  // beyond belongs to a ready brick: a brick turned n/a, as one turned into a gap, says it no more.
  delete b['beyond'];
});

When('the brick {string} takes the slot {int} in the copy', function (id: string, slot: number) {
  const c = copy(this);
  const b = brick(c, id);
  // The brick that held that slot, if any, takes the slot this one leaves.
  for (const other of c.bricks.values()) {
    const o = other as Json;
    if (o !== b && o['anchor'] === b['anchor'] && o['slot'] === slot) o['slot'] = b['slot'];
  }
  b['slot'] = slot;
});

When(
  'the entry of {string} in the ledger takes the slot {int} in the copy',
  function (id: string, slot: number) {
    (brick(copy(this), id)['beyond'] as Json)['slot'] = slot;
  },
);

Then('the image of the part {string} has {int} places', function (part: string, places: number) {
  const svg = views(copy(this)).get(`docs/diagrams/catalogue/${part}.svg`)!;
  assert.equal([...svg.matchAll(/<!-- place /g)].length, places);
});

Then('the copy of overview.json is as committed', function () {
  const c = copy(this);
  assert.deepEqual(c.overview, c.committedOverview);
});

When('the copy of the files is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no defect named "${defect}"`);
  change(copy(this));
});

When('the job of main in the copy takes the change too, and only gives it to scripts of main', function () {
  readsTheChange(copy(this));
});

Then('the views are refused, including: {}', function (reason: string) {
  const made = generate(copy(this));
  assert.ok('reasons' in made, 'the broken copy was not refused');
  assert.ok(made.reasons.includes(reason), `"${reason}" is not among:\n${made.reasons.join('\n')}`);
});
