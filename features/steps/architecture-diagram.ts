import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import {
  ARCHITECTURE_DIR,
  ARCHITECTURE_IMAGE,
  ArchitectureRefused,
  COMMIT_HASH,
  MOVING_COUNT,
  REGENERATE,
  ROADMAP_FILE,
  architectureImage,
  loadSources,
  writeArchitectureImage,
  type RoadmapRow,
  type Sources,
} from '../support/architecture-image.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/architecture-diagram.feature: docs/diagrams/architecture.svg is what
// features/support/architecture-image.ts produces from docs/diagrams/architecture/ and the roadmap, a broken copy of
// those files is refused by its name, and two changes to two bricks merge into what the merged files give.

type Json = Record<string, unknown>;

interface Copy {
  frame: Json;
  bricks: Map<string, unknown>;
  roadmap: RoadmapRow[];
  kindOf: Sources['kindOf'];
  /** The committed image, or the text a scenario put in its place. */
  svg: string;
}

function copyOf(sources: Sources, svg: string): Copy {
  return {
    frame: structuredClone(sources.frame) as Json,
    bricks: new Map([...sources.bricks].map(([name, value]) => [name, structuredClone(value)])),
    roadmap: sources.roadmap.map((row) => ({ ...row })),
    kindOf: sources.kindOf,
    svg,
  };
}

const copy = (world: ArchitectWorld) => stored<Copy>(world, 'architectureCopy');

function brick(c: Copy, id: string): Json {
  const value = c.bricks.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no brick ${id}`);
  return value as Json;
}

/** The image the copy gives, or the reasons it is refused. */
function generate(c: Copy): { svg: string } | { reasons: string[] } {
  try {
    return { svg: architectureImage(c) };
  } catch (error) {
    if (error instanceof ArchitectureRefused) return { reasons: error.reasons };
    throw error;
  }
}

function image(c: Copy): string {
  const made = generate(c);
  assert.ok('svg' in made, `the image is refused:\n${'reasons' in made ? made.reasons.join('\n') : ''}`);
  return made.svg;
}

Given('the files of the image of the architecture, as committed', function () {
  this.state['architectureCopy'] = copyOf(
    loadSources(ROOT),
    readFileSync(join(ROOT, ARCHITECTURE_IMAGE), 'utf8'),
  );
});

Then('the image they give is the committed image of the architecture', function () {
  const c = copy(this);
  assert.equal(
    image(c),
    c.svg,
    `the file is not what ${ARCHITECTURE_DIR}/ gives; regenerate with: ${REGENERATE}`,
  );
});

When(
  'the committed image of the architecture has {string} replaced by {string}',
  function (from: string, to: string) {
    const c = copy(this);
    assert.ok(c.svg.includes(from), `the image does not say "${from}"`);
    c.svg = c.svg.replace(from, to);
  },
);

When('the brick {string} says {string}', function (id: string, sentence: string) {
  brick(copy(this), id)['text'] = sentence;
});

Then('the committed image of the architecture is refused, because {string}', function (reason: string) {
  const c = copy(this);
  assert.notEqual(image(c), c.svg);
  assert.equal(reason, `the file is not what ${ARCHITECTURE_DIR}/ gives; regenerate with: ${REGENERATE}`);
});

// The script on a copy of what it reads: the files of the image, the roadmap, and every path a brick names.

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

Given('a temporary copy of the files of the image of the architecture', function () {
  const root = mkdtempSync(join(tmpdir(), 'aos-architecture-diagram-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(ROOT, ARCHITECTURE_DIR), join(root, ARCHITECTURE_DIR), { recursive: true });
  mkdirSync(join(root, dirname(ROADMAP_FILE)), { recursive: true });
  copyFileSync(join(ROOT, ROADMAP_FILE), join(root, ROADMAP_FILE));
  for (const value of loadSources(ROOT).bricks.values()) {
    const b = value as { paths?: string[]; evidence?: string[]; components?: string[] };
    for (const path of [...(b.paths ?? []), ...(b.evidence ?? []), ...(b.components ?? [])]) {
      const clean = path.replace(/\/$/, '');
      if (lstatSync(join(ROOT, clean)).isDirectory()) mkdirSync(join(root, clean), { recursive: true });
      else {
        mkdirSync(join(root, dirname(clean)), { recursive: true });
        writeFileSync(join(root, clean), '');
      }
    }
  }
  this.state['scriptRoot'] = root;
  this.state['scriptSnapshots'] = [snapshot(root)];
});

When('the function of the architecture script is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  const snapshots = stored<Map<string, string>[]>(this, 'scriptSnapshots');
  const wrote: boolean[] = [];
  for (let run = 0; run < 2; run += 1) {
    wrote.push(writeArchitectureImage(root));
    snapshots.push(snapshot(root));
  }
  this.state['scriptWrote'] = wrote;
});

Then('the two runs wrote {string}', function (expected: string) {
  assert.equal(stored<boolean[]>(this, 'scriptWrote').join(', '), expected);
});

Then('the first run wrote {string} alone, and the second changed nothing', function (file: string) {
  const [before, first, second] = stored<Map<string, string>[]>(this, 'scriptSnapshots');
  const changed = [...new Set([...before!.keys(), ...first!.keys()])].filter(
    (key) => before!.get(key) !== first!.get(key),
  );
  // The directory that receives the new file changes its own times; nothing else may change.
  assert.deepEqual(changed.sort(), [`${dirname(file)}/`, file].sort());
  assert.deepEqual([...second!], [...first!]);
});

// The frame against figure 3 of the playbook.

Then(
  'the plays of figure 3 are, by stage and row, with their entry points',
  function (table: { hashes(): Record<string, string>[] }) {
    const plays = (copy(this).frame['plays'] as Json[]).map((p) => ({
      play: String(p['name']),
      stage: String(p['stage']),
      row: String(p['row']),
      entry: p['entry'] === true ? 'yes' : 'no',
    }));
    assert.deepEqual(plays, table.hashes());
  },
);

Then('the arrows of figure 3 are exactly', function (table: { hashes(): Record<string, string>[] }) {
  const frame = copy(this).frame;
  const name = new Map((frame['plays'] as Json[]).map((p) => [String(p['id']), String(p['name'])]));
  const edges = (frame['edges'] as Json[]).map((e) => ({
    from: name.get(String(e['from']))!,
    to: name.get(String(e['to']))!,
    kind: String(e['kind']),
  }));
  assert.deepEqual(edges, table.hashes());
});

Then(
  'no text of the committed image of the architecture names a commit or a count of scenarios, mutants, tests, commits or files',
  function () {
    const texts = [...copy(this).svg.matchAll(/>([^<>]+)</g)].map((m) => m[1]!);
    const found = texts.filter((t) => COMMIT_HASH.test(t) || MOVING_COUNT.test(t));
    assert.deepEqual(found, []);
  },
);

// Broken copies.

const LONG = 'A sentence long enough to pass the room of four lines of a slot, written again and again. ';

const BREAKS: Record<string, (c: Copy) => void> = {
  'a brick file that is not JSON': (c) => void c.bricks.set('gate.json', '{ not json'),
  'a brick with an unknown key': (c) => void (brick(c, 'gate')['colour'] = 'red'),
  'a brick with an unknown status': (c) => void (brick(c, 'gate')['status'] = 'done'),
  'a ready brick that names no scenario': (c) => void delete brick(c, 'gate')['evidence'],
  'a ready brick whose scenario the tree does not hold': (c) =>
    void (brick(c, 'gate')['evidence'] = ['features/arch/absent.feature']),
  'a ready brick whose only proof is a pull request': (c) =>
    void (brick(c, 'gate')['evidence'] = ['https://github.com/cdeust/architect-os/pull/1']),
  'a ready brick that also names a roadmap row': (c) =>
    void (brick(c, 'gate')['roadmap'] = ['Disposable worktrees']),
  'a next brick that names no roadmap row': (c) => void delete brick(c, 'disposable-worktrees')['roadmap'],
  'a next brick naming a row the roadmap does not hold': (c) =>
    void (brick(c, 'disposable-worktrees')['roadmap'] = ['Worktrees thrown away']),
  'a next row of the roadmap that no brick draws': (c) => void c.bricks.delete('disposable-worktrees.json'),
  'a gap row of the roadmap that no brick draws': (c) => void c.bricks.delete('gate-signed.json'),
  'a gap brick whose id is no gap row': (c) => void (brick(c, 'gate-signed')['gap'] = ['C-99']),
  'an n/a brick without its reason': (c) => void delete brick(c, 'deploy-rollback')['reason'],
  'a beyond that cites no page of the playbook': (c) =>
    void ((brick(c, 'gate')['beyond'] as Json)['playbook'] = 'a hook, somewhere'),
  'a beyond on a brick that is not ready': (c) =>
    void (brick(c, 'disposable-worktrees')['beyond'] = { slot: 8, playbook: 'p. 28', ours: 'more' }),
  'two bricks in one slot': (c) => void (brick(c, 'hosted-ci')['slot'] = 0),
  'a slot past the capacity of its card': (c) => void (brick(c, 'gate')['slot'] = 99),
  'two beyond entries in one slot of the ledger': (c) =>
    void ((brick(c, 'gate')['beyond'] as Json)['slot'] = 0),
  'a component held by two bricks': (c) => void (brick(c, 'hosted-ci')['components'] = ['tools/test-gate']),
  'a component that is no component of the tree': (c) =>
    void (brick(c, 'gate')['components'] = ['plugins/architect-os']),
  'a text past its room': (c) => void (brick(c, 'gate')['text'] = LONG.repeat(3).trim()),
  'a title past its two lines': (c) => void (brick(c, 'gate')['title'] = LONG.trim()),
  'a count that changes with every pull request': (c) =>
    void (brick(c, 'gate')['text'] = 'The gate counts 436 scenarios.'),
  'a commit': (c) => void (brick(c, 'gate')['text'] = 'The gate as it was at 0297dcc7.'),
  'a path the tree does not hold': (c) => void (brick(c, 'gate')['paths'] = ['tools/absent']),
  'an anchor the frame does not hold': (c) => void (brick(c, 'gate')['anchor'] = 'nowhere'),
  'a frame without its ledger': (c) =>
    void (c.frame['anchors'] as Json[])
      .filter((a) => a['kind'] === 'ledger')
      .forEach((a) => (a['kind'] = 'band')),
  'a rail that names a gap the roadmap does not hold': (c) =>
    void ((c.frame['rail'] as Json[])[0]!['gap'] = ['C-99']),
  'two plays in one cell of figure 3': (c) =>
    void (c.frame['plays'] as Json[]).filter((p) => p['id'] === 'claude-md').forEach((p) => (p['row'] = 0)),
};

When('the copy of the files is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no defect named "${defect}"`);
  change(copy(this));
});

Then('the image is refused, including: {}', function (reason: string) {
  const made = generate(copy(this));
  assert.ok('reasons' in made, 'the broken copy was not refused');
  assert.ok(made.reasons.includes(reason), `"${reason}" is not among:\n${made.reasons.join('\n')}`);
});

// Two branches, one base: each regenerates the image, git merges the two images.

const NEW_BRICK = {
  anchor: 'capture-intent',
  slot: 4,
  title: 'A brick added by a pull request',
  status: 'n/a',
  text: 'A brick in a free slot.',
  reason: 'a scenario adds it.',
};

const CHANGES: Record<string, (c: Copy) => void> = {
  'a new sentence for the brick gate': (c) => void (brick(c, 'gate')['text'] = 'The gate refuses a mutant.'),
  'another sentence for the brick gate': (c) =>
    void (brick(c, 'gate')['text'] = 'The gate replays verdicts.'),
  'a new title for the brick hosted-ci, its neighbour': (c) =>
    void (brick(c, 'hosted-ci')['title'] = 'Hosted CI, in lanes'),
  'a new brick in a free slot of a card': (c) =>
    void c.bricks.set('added-brick.json', structuredClone(NEW_BRICK)),
  'a new sentence for the brick product-owner-review': (c) =>
    void (brick(c, 'product-owner-review')['text'] = 'The operator approves the Plan.'),
  'the brick auto-mode removed, slot 0': (c) => void c.bricks.delete('auto-mode.json'),
  'a new sentence for the brick claude-on-call': (c) =>
    void (brick(c, 'claude-on-call')['text'] = 'An incident channel.'),
};

When(
  'one branch makes {} and another makes {}, each regenerating the image',
  function (first: string, second: string) {
    const base = copy(this);
    const [one, two] = [first, second].map((name) => {
      const change = CHANGES[name];
      assert.ok(change, `no change named "${name}"`);
      return change;
    });
    const ours = copyOf(base, base.svg);
    one!(ours);
    const theirs = copyOf(base, base.svg);
    two!(theirs);
    const both = copyOf(base, base.svg);
    one!(both);
    two!(both);
    const dir = mkdtempSync(join(tmpdir(), 'aos-architecture-merge-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'base.svg'), image(base));
    writeFileSync(join(dir, 'ours.svg'), image(ours));
    writeFileSync(join(dir, 'theirs.svg'), image(theirs));
    const run = spawnSync('git', ['merge-file', '-p', 'ours.svg', 'base.svg', 'theirs.svg'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.ifError(run.error);
    this.state['architectureMerge'] = { status: run.status, merged: run.stdout, both };
  },
);

interface Merge {
  status: number | null;
  merged: string;
  both: Copy;
}

Then('git merges the two images with no conflict', function () {
  assert.equal(stored<Merge>(this, 'architectureMerge').status, 0);
});

Then('the merged image is what the merged files give', function () {
  const { merged, both } = stored<Merge>(this, 'architectureMerge');
  assert.equal(merged, image(both));
});

Then('git does not merge the two images', function () {
  const { status } = stored<Merge>(this, 'architectureMerge');
  assert.ok(status !== null && status > 0, `git merged them (status ${status})`);
});
