import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ArchitectureRefused,
  COMMIT_HASH,
  MOVING_COUNT,
  REGENERATE,
  loadSources,
  type Sources,
} from '../support/architecture-image.js';
import { type PracticeName, readModel } from '../support/architecture-files.js';
import { MODEL_EVIDENCE, loadSyntheticModel } from '../support/diagram-model.js';
import { PAPER, PAPER_LOOK, TYPE } from '../support/paper-kit.js';
import {
  COVERAGE_WASH,
  COVERAGE_WORD,
  PLAYBOOK_IMAGE,
  type Playbook,
  countWords,
  coverageOf,
  loadPlaybook,
  playbookHonesty,
  playbookImage,
  playbookView,
  readPlaybook,
  routeDefects,
  writePlaybookImage,
} from '../support/playbook-image.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/playbook-diagram.feature: docs/diagrams/playbook.svg is what
// features/support/playbook-image.ts produces from docs/diagrams/architecture/playbook.json and the brick files, a
// broken copy of playbook.json is refused by its name, and every word of coverage follows the bricks. The scenarios
// that change a brick or break a copy start from the synthetic model (features/support/diagram-model.ts, journal §227),
// whose view is what the generator gives from it: none names a brick, a gap or a count of architect-os.

type Json = Record<string, unknown>;

interface PlaybookCopy {
  sources: Sources;
  playbook: unknown;
  /** The committed view, or the text a scenario put in its place. */
  svg: string;
}

const STALE = `the file is not what docs/diagrams/architecture/ gives; regenerate with: ${REGENERATE}`;
const TOKEN = ['gh', 'p_', 'A'.repeat(24)].join('');

/** The wash each block of a view is drawn in (its sheet, after its shadow), against the coverage it declares. */
function washed(svg: string): string[] {
  const wrong: string[] = [];
  for (const m of svg.matchAll(
    /<g id="practice-([^"]+)"[^>]*data-coverage="([^"]+)">\n<title>[^\n]*\n<path [^\n]*\n<path [^>]*fill="([^"]+)"/g,
  ))
    if (COVERAGE_WASH[m[2] as keyof typeof COVERAGE_WASH] !== m[3])
      wrong.push(`${m[1]} is ${m[2]} and washed ${m[3]}`);
  return wrong;
}

const copyOf = (world: ArchitectWorld) => stored<PlaybookCopy>(world, 'playbookCopy');

function view(c: PlaybookCopy): { svg: string } | { reasons: string[] } {
  try {
    return { svg: playbookView(c.sources, c.playbook) };
  } catch (error) {
    if (error instanceof ArchitectureRefused) return { reasons: error.reasons };
    throw error;
  }
}

function made(c: PlaybookCopy): string {
  const out = view(c);
  assert.ok('svg' in out, `the playbook view is refused:\n${'reasons' in out ? out.reasons.join('\n') : ''}`);
  return out.svg;
}

function playbookJson(c: PlaybookCopy): Json {
  assert.ok(c.playbook && typeof c.playbook === 'object', 'playbook.json is not an object');
  return c.playbook as Json;
}

function practice(c: PlaybookCopy, id: string): Json {
  const found = (playbookJson(c)['practices'] as Json[]).find((p) => p['id'] === id);
  assert.ok(found, `no practice ${id}`);
  return found;
}

function brick(c: PlaybookCopy, id: string): Json {
  const value = c.sources.bricks.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no brick ${id}`);
  return value as Json;
}

/** The blocks of a view: the text before the first block, then each block by its opening comment. */
function blocks(svg: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = svg.split(/(?=<!-- practice )/);
  out.set('', parts[0]!);
  for (const part of parts.slice(1)) {
    const id = /^<!-- practice (\S+) -->/.exec(part)![1]!;
    const close = part.indexOf('</g>\n') + 5;
    out.set(id, part.slice(0, close));
    out.set(`after ${id}`, part.slice(close));
  }
  return out;
}

Given('the files of the playbook view, as committed', function () {
  const sources = loadSources(ROOT);
  this.state['playbookCopy'] = {
    sources: {
      ...sources,
      bricks: new Map([...sources.bricks].map(([name, value]) => [name, structuredClone(value)])),
      roadmap: sources.roadmap.map((row) => ({ ...row })),
    },
    playbook: structuredClone(loadPlaybook(ROOT)),
    svg: readFileSync(join(ROOT, PLAYBOOK_IMAGE), 'utf8'),
  } satisfies PlaybookCopy;
});

Given('the files of the playbook view of the synthetic model', function () {
  const model = loadSyntheticModel(ROOT);
  const sources: Sources = {
    ...model.sources,
    bricks: new Map([...model.sources.bricks].map(([name, value]) => [name, structuredClone(value)])),
    roadmap: model.sources.roadmap.map((row) => ({ ...row })),
  };
  const playbook = structuredClone(model.playbook);
  this.state['playbookCopy'] = {
    sources,
    playbook,
    svg: playbookView(sources, playbook),
  } satisfies PlaybookCopy;
});

Then('the playbook view they give is the committed one', function () {
  const c = copyOf(this);
  assert.equal(made(c), c.svg, STALE);
});

Then('the playbook view, made twice from the same files, is the same text', function () {
  const c = copyOf(this);
  assert.equal(made(c), made(c));
});

When('the committed playbook view has {string} replaced by {string}', function (from: string, to: string) {
  const c = copyOf(this);
  assert.ok(c.svg.includes(from), `the committed view does not hold "${from}"`);
  c.svg = c.svg.replace(from, to);
});

Then('the committed playbook view is refused, because {string}', function (reason: string) {
  const c = copyOf(this);
  assert.notEqual(made(c), c.svg);
  assert.equal(reason, STALE);
});

Then('every practice a brick cites is a node of the playbook view, or none', function () {
  const c = copyOf(this);
  const reasons: string[] = [];
  const nodes: string[] = readPlaybook(c.playbook, reasons).practices.map((p) => p.name);
  assert.deepEqual(reasons, []);
  const cited = new Set<string>(readModel(c.sources).bricks.map((b) => b.practice.name));
  for (const name of cited) assert.ok(name === 'none' || nodes.includes(name), `${name} is no node`);
  for (const name of nodes) assert.ok(cited.has(name), `no brick cites ${name}`);
});

Then(
  'the edges of the playbook view are those figure 3 of the playbook draws on p. 9',
  function (table: { hashes(): Record<string, string>[] }) {
    const c = copyOf(this);
    const reasons: string[] = [];
    const playbook = readPlaybook(c.playbook, reasons);
    assert.deepEqual(reasons, []);
    assert.equal(playbook.figure.page, 'p. 9');
    assert.equal(playbook.figure.number, 3);
    const name = (id: string) => playbook.practices.find((p) => p.id === id)!.name;
    const drawn = playbook.edges.map((e) => `${name(e.from)} > ${name(e.to)} > ${e.kind}`).sort();
    const read = table
      .hashes()
      .map((r) => `${r['from']} > ${r['to']} > ${r['kind']}`)
      .sort();
    assert.deepEqual(drawn, read);
  },
);

Then('the entry points of the playbook view are {string}', function (names: string) {
  const c = copyOf(this);
  const playbook = readPlaybook(c.playbook, []);
  assert.deepEqual(
    playbook.practices.filter((p) => p.entry).map((p) => p.name),
    names.split(', '),
  );
});

Then('the playbook view draws outside its graph {string}', function (names: string) {
  const c = copyOf(this);
  const playbook = readPlaybook(c.playbook, []);
  assert.deepEqual(
    playbook.practices.filter((p) => p.slot === undefined).map((p) => p.name),
    names.split(', '),
  );
  for (const p of playbook.practices.filter((q) => q.slot === undefined))
    assert.ok(!playbook.edges.some((e) => e.from === p.id || e.to === p.id), `${p.name} has an edge`);
});

// The rule of coverage, on bricks given by their marks alone.

Then(
  'bricks marked {string} give the coverage {string}, the count {string}, and the gaps {string}',
  function (marks: string, coverage: string, count: string, gaps: string) {
    const bricks = marks.split(', ').map((m) => {
      const [status, ...ids] = m.split(' ');
      return { status: status as 'ready' | 'next' | 'gap' | 'n/a', gap: ids };
    });
    const c = coverageOf(bricks);
    assert.ok(c);
    assert.equal(c.coverage, coverage);
    assert.equal(countWords(c), count === '-' ? '' : count);
    assert.equal(c.gaps.join(' '), gaps === '-' ? '' : gaps);
  },
);

Then('no bricks give no coverage at all', function () {
  assert.equal(coverageOf([]), undefined);
});

// A brick changed in the copy.

When('the brick {string} is turned {string} in the playbook copy', function (id: string, mark: string) {
  turn(copyOf(this), id, mark);
});

/** A copy whose brick files and roadmap a branch can change without touching the copy it starts from. */
function branchOf(c: PlaybookCopy): PlaybookCopy {
  return {
    sources: {
      ...c.sources,
      bricks: new Map([...c.sources.bricks].map(([name, value]) => [name, structuredClone(value)])),
      roadmap: c.sources.roadmap.map((row) => ({ ...row })),
    },
    playbook: structuredClone(c.playbook),
    svg: c.svg,
  };
}

interface PlaybookMerge {
  ours: string;
  theirs: string;
  /** The exit status of `git merge-file`: 0 merged, the number of conflicts otherwise. */
  status: number | null;
  merged: string;
  /** The view the merged files give. */
  both: string;
}

// As in features/steps/architecture-diagram.ts: git merges the views each branch regenerated, from the view of the base.
function mergeBranches(
  world: ArchitectWorld,
  first: (c: PlaybookCopy) => void,
  second: (c: PlaybookCopy) => void,
): void {
  const base = copyOf(world);
  const ours = branchOf(base);
  first(ours);
  const theirs = branchOf(base);
  second(theirs);
  const both = branchOf(base);
  first(both);
  second(both);
  const dir = mkdtempSync(join(tmpdir(), 'aos-playbook-merge-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const [b, o, t] = [made(base), made(ours), made(theirs)];
  writeFileSync(join(dir, 'base.svg'), b);
  writeFileSync(join(dir, 'ours.svg'), o);
  writeFileSync(join(dir, 'theirs.svg'), t);
  const run = spawnSync('git', ['merge-file', '-p', 'ours.svg', 'base.svg', 'theirs.svg'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.ifError(run.error);
  world.state['playbookMerge'] = {
    ours: o,
    theirs: t,
    status: run.status,
    merged: run.stdout,
    both: made(both),
  } satisfies PlaybookMerge;
}

When(
  'one branch turns the brick {string} {string} and another the brick {string} {string}, each regenerating the playbook view',
  function (first: string, firstMark: string, second: string, secondMark: string) {
    mergeBranches(
      this,
      (c) => turn(c, first, firstMark),
      (c) => turn(c, second, secondMark),
    );
  },
);

When(
  'one branch adds the ready brick {string} and another the ready brick {string}, both titled {string} and citing {string}, each regenerating the playbook view',
  function (first: string, second: string, title: string, practiceName: string) {
    // Each branch takes its own free slot of the station of the model's Feedback loop brick, so the merged files are a
    // model the loader accepts: only the title is shared.
    const anchor = 'check';
    const taken = [...copyOf(this).sources.bricks.values()]
      .map((v) => v as Json)
      .filter((v) => v['anchor'] === anchor)
      .map((v) => v['slot'] as number);
    const next = Math.max(...taken) + 1;
    mergeBranches(
      this,
      (c) => add(c, { id: first, anchor, slot: next, title, practiceName }),
      (c) => add(c, { id: second, anchor, slot: next + 1, title, practiceName }),
    );
  },
);

/** As a pull request that adds a ready brick does: a file of its own, in a slot of its station. */
function add(
  c: PlaybookCopy,
  b: { id: string; anchor: string; slot: number; title: string; practiceName: string },
): void {
  const file = {
    anchor: b.anchor,
    slot: b.slot,
    title: b.title,
    status: 'ready',
    text: 'A ready brick.',
    practice: { name: b.practiceName, pages: 'p. 31-33' },
    evidence: [MODEL_EVIDENCE],
  };
  c.sources = { ...c.sources, bricks: new Map([...c.sources.bricks, [`${b.id}.json`, file]]) };
}

// What makes the conflict needed: each branch draws the block alike, so only a line that names each brick tells them
// apart; without it git would merge one drawing into a block the merged files do not give.
Then(
  'the two branches draw the block of {string} alike, with {string}',
  function (id: string, words: string) {
    const { ours, theirs } = stored<PlaybookMerge>(this, 'playbookMerge');
    const drawn = (svg: string) =>
      blocks(svg)
        .get(id)!
        .split('\n')
        .filter((line) => !line.startsWith('<title>') && !line.startsWith('<g id="practice-'));
    assert.deepEqual(drawn(ours), drawn(theirs));
    assert.ok(
      drawn(ours).some((line) => line.includes(`>${words}<`)),
      `the block of ${id} does not say "${words}"`,
    );
  },
);

Then('git does not merge the playbook view', function () {
  const { status } = stored<PlaybookMerge>(this, 'playbookMerge');
  assert.ok(status !== null && status > 0, 'git merged the playbook view');
});

Then('git merges the playbook view into what the merged files give', function () {
  const { status, merged, both } = stored<PlaybookMerge>(this, 'playbookMerge');
  assert.equal(status, 0, 'git does not merge the playbook view');
  assert.equal(merged, both);
});

/** As a pull request that builds the brick, finds a gap in it or finds it does not apply does to its file. */
function turn(c: PlaybookCopy, id: string, mark: string): void {
  const b = brick(c, id);
  const others = [...c.sources.bricks].filter(([name]) => name !== `${id}.json`).map(([, v]) => v as Json);
  const held = (key: 'gap' | 'roadmap', value: string) =>
    others.some((o) => Array.isArray(o[key]) && (o[key] as string[]).includes(value));
  // As a pull request that builds the brick does: the roadmap row it alone named goes with it.
  c.sources.roadmap = c.sources.roadmap.filter((row) =>
    row.mark === 'gap'
      ? !((b['gap'] as string[] | undefined) ?? []).includes(row.id) || held('gap', row.id)
      : !((b['roadmap'] as string[] | undefined) ?? []).includes(row.label) || held('roadmap', row.label),
  );
  for (const key of ['evidence', 'gap', 'roadmap', 'reason', 'beyond']) delete b[key];
  const [status, ...gaps] = mark.split(' ');
  b['status'] = status;
  if (status === 'ready') b['evidence'] = [MODEL_EVIDENCE];
  else if (status === 'n/a') b['reason'] = 'nothing of the model applies.';
  else b['gap'] = gaps;
}

Then(
  'the playbook view of the copy differs from the committed one in the block of {string} alone',
  function (id: string) {
    const c = copyOf(this);
    const before = blocks(c.svg);
    const after = blocks(made(c));
    assert.deepEqual([...after.keys()], [...before.keys()]);
    for (const [key, text] of after)
      if (key === id) assert.notEqual(text, before.get(key), `the block of ${id} is as committed`);
      else assert.equal(text, before.get(key), `${key === '' ? 'the head' : key} changed`);
  },
);

Then(
  'the block of {string} in the playbook view of the copy is drawn {string}, with {string}',
  function (id: string, coverage: string, words: string) {
    const block = blocks(made(copyOf(this))).get(id)!;
    assert.ok(block.includes(`data-coverage="${coverage}"`), block);
    const wash = COVERAGE_WASH[coverage as keyof typeof COVERAGE_WASH];
    assert.ok(
      block.includes(`fill="${wash}" stroke="${PAPER.hair}"`),
      `the block is not washed ${wash}:\n${block}`,
    );
    assert.ok(block.includes(`>${words}</text>`), `the block does not say "${words}":\n${block}`);
  },
);

// The reading of a drawn view against the bricks.

When('the block of {string} in the committed playbook view is drawn covered', function (id: string) {
  const c = copyOf(this);
  const block = blocks(c.svg).get(id)!;
  const covered = block
    .replace(/data-coverage="[^"]*"/, 'data-coverage="covered"')
    .replace(/(data-type-role="badge"[^>]*>)PARTIAL</, `$1${COVERAGE_WORD.covered}<`)
    .replace(`fill="${COVERAGE_WASH.partial}"`, `fill="${COVERAGE_WASH.covered}"`);
  c.svg = c.svg.replace(block, covered);
});

When('the first square of {string} in the committed playbook view is drawn next', function (id: string) {
  const c = copyOf(this);
  const block = blocks(c.svg).get(id)!;
  c.svg = c.svg.replace(
    block,
    block.replace(
      /(<rect [^>]*width="12" height="14" rx="3") fill="[^"]+" stroke="[^"]+"/,
      `$1 fill="none" stroke="${PAPER_LOOK.next.stroke}"`,
    ),
  );
});

When('the block of {string} in the committed playbook view is removed', function (id: string) {
  const c = copyOf(this);
  c.svg = c.svg.replace(blocks(c.svg).get(id)!, '');
});

When('the gaps of {string} in the committed playbook view say {string}', function (id: string, gaps: string) {
  const c = copyOf(this);
  const block = blocks(c.svg).get(id)!;
  c.svg = c.svg.replace(block, block.replace(/(data-type-role="badge"[^>]*>)gap [^<]*</, `$1${gaps}<`));
});

When(
  'the label of {string} in the committed playbook view says {string} for {string}',
  function (id: string, said: string, named: string) {
    const c = copyOf(this);
    const block = blocks(c.svg).get(id)!;
    assert.ok(block.includes(named), `the block of ${id} does not name "${named}"`);
    c.svg = c.svg.replace(
      block,
      block.replace(/<title>[^<]*<\/title>/, (title) => title.replace(named, said)),
    );
  },
);

function honesty(c: PlaybookCopy): string[] {
  return playbookHonesty(c.svg, readPlaybook(c.playbook, []), readModel(c.sources).bricks);
}

Then('the reading of the committed playbook view against the bricks finds nothing', function () {
  assert.deepEqual(honesty(copyOf(this)), []);
});

Then('every block of the committed playbook view is washed in the colour of its coverage', function () {
  const svg = copyOf(this).svg;
  assert.equal([...svg.matchAll(/<g id="practice-/g)].length, 14);
  assert.deepEqual(washed(svg), []);
});

Then(
  'the reading of the playbook view against the bricks refuses it, because {string}',
  function (reason: string) {
    assert.ok(honesty(copyOf(this)).includes(reason), honesty(copyOf(this)).join('\n'));
  },
);

// Broken copies of playbook.json and of the bricks.

const BREAKS: Record<string, (c: PlaybookCopy) => void> = {
  'a file that is not JSON': (c) => {
    c.playbook = '{ "title": ';
  },
  'an unknown practice': (c) => {
    practice(c, 'capture-intent')['name'] = 'Pair programming';
  },
  'an edge to a missing node': (c) => {
    (playbookJson(c)['edges'] as Json[])[0]!['to'] = 'absent';
  },
  'an edge of a third kind': (c) => {
    (playbookJson(c)['edges'] as Json[])[0]!['kind'] = 'maybe';
  },
  'a cycle': (c) => {
    (playbookJson(c)['edges'] as Json[]).push({
      from: 'closing-the-loop',
      to: 'capture-intent',
      kind: 'helps',
    });
  },
  'a status typed into a practice': (c) => {
    practice(c, 'capture-intent')['status'] = 'covered';
  },
  'a coverage typed into a practice': (c) => {
    practice(c, 'capture-intent')['coverage'] = 'partial';
  },
  'an entry point with a required predecessor': (c) => {
    const edge = (playbookJson(c)['edges'] as Json[]).find(
      (e) => e['from'] === 'claude-md' && e['to'] === 'plan-mode',
    )!;
    edge['kind'] = 'requires';
  },
  'a practice not marked entry that nothing is required before': (c) => {
    practice(c, 'hooks')['entry'] = false;
  },
  'a practice of the closed list left out': (c) => {
    const json = playbookJson(c);
    json['practices'] = (json['practices'] as Json[]).filter((p) => p['id'] !== 'auto-mode');
  },
  'two practices in one place': (c) => {
    practice(c, 'skills')['slot'] = 2;
  },
  'an edge that joins a practice drawn outside the graph': (c) => {
    (playbookJson(c)['edges'] as Json[]).push({ from: 'auto-mode', to: 'evals', kind: 'helps' });
  },
  'a figure page that is not a page': (c) => {
    (playbookJson(c)['figure'] as Json)['page'] = 'page nine';
  },
  // 44 characters and 160 digits: 204 in labels, 1477 units for the 1472 of the line; 159 digits fit.
  'a figure page past the room of the kicker': (c) => {
    (playbookJson(c)['figure'] as Json)['page'] = `p. ${'9'.repeat(160)}`;
  },
  'a brick that cites a page outside its practice': (c) => {
    brick(c, 'fx-approve-next')['practice'] = { name: 'Auto mode', pages: 'p. 22' };
  },
  'a practice no brick cites': (c) => {
    brick(c, 'fx-approve-next')['practice'] = { name: 'none', reason: 'a scenario took its practice away' };
  },
  'a title past its room': (c) => {
    playbookJson(c)['title'] =
      'The practices of the playbook, and what architect-os builds of each of them, written out again and again until the line is full';
  },
  'a practice whose id is no identifier': (c) => {
    practice(c, 'capture-intent')['id'] = 'Capture Intent';
  },
  'a practice whose pages are not a page': (c) => {
    practice(c, 'capture-intent')['pages'] = 'page 11';
  },
  'a practice whose entry is not true or false': (c) => {
    practice(c, 'capture-intent')['entry'] = 'yes';
  },
  'two practices of one id': (c) => {
    (playbookJson(c)['practices'] as Json[])[1]!['id'] = (playbookJson(c)['practices'] as Json[])[0]!['id'];
  },
  'a practice drawn twice': (c) => {
    (playbookJson(c)['practices'] as Json[])[1]!['name'] = (playbookJson(c)['practices'] as Json[])[0]![
      'name'
    ];
  },
  'an edge from a practice to itself': (c) => {
    const edge = (playbookJson(c)['edges'] as Json[])[0]!;
    edge['to'] = edge['from'];
  },
  'an edge drawn twice': (c) => {
    const edges = playbookJson(c)['edges'] as Json[];
    edges.push(structuredClone(edges[0]!));
  },
  'a practice outside the graph marked entry': (c) => {
    practice(c, 'auto-mode')['entry'] = true;
  },
  'pages past the room of a block': (c) => {
    const pages = 'p. 1000000000-2000000000';
    practice(c, 'capture-intent')['pages'] = pages;
    for (const value of c.sources.bricks.values()) {
      const p = (value as Json)['practice'] as Json;
      if (p['name'] === 'Capture intent') p['pages'] = pages;
    }
  },
  // The routes of the arrows: a graph laid again from the ids of its practices, so that the room of the routes runs out.
  'an arrow drawn across a block, its slot taken': (c) =>
    BREAKS['an edge with no slot free across its ranks']!(c),
  'an edge with no slot free across its ranks': (c) =>
    layGraph(c, (ids) => {
      // Rank 1 holds every slot: an arrow from rank 0 to rank 2 finds no slot to run down.
      const [a, ...rest] = ids;
      const rank1 = rest.slice(0, 6);
      const d = rest[rest.length - 1]!;
      const entries = rest.slice(6, rest.length - 1);
      return {
        slots: Object.fromEntries([
          [a!, 0],
          ...entries.map((id, i) => [id, i + 1]),
          ...rank1.map((id, i) => [id, i]),
          [d, 0],
        ]),
        requires: [...rank1.map((id) => [a!, id]), [rank1[0]!, d]],
        helps: [[a!, d]],
      };
    }),
  'more edges down one slot than its lanes hold': (c) =>
    layGraph(c, (ids) => {
      // Ranks 0 and 2 hold slots 0 to 3, rank 1 slots 0 to 2: the arrows from rank 0 to rank 2 all run down slot 3.
      const rank0 = ids.slice(0, 4);
      const rank1 = ids.slice(4, 7);
      const rank2 = ids.slice(7, 11);
      const rank3 = ids[11]!;
      const helps: string[][] = [];
      for (const s of rank0.slice(0, 3)) for (const t of rank2.slice(0, 3)) helps.push([s, t]);
      return {
        slots: Object.fromEntries([
          ...rank0.map((id, i) => [id, i]),
          ...rank1.map((id, i) => [id, i]),
          ...rank2.map((id, i) => [id, i]),
          [rank3, 0],
        ]),
        requires: [
          ...rank0.map((id, i) => [id, rank1[Math.min(i, 2)]!]),
          ...rank2.map((id, i) => [rank1[i % 3]!, id]),
          [rank2[0]!, rank3],
        ],
        helps,
      };
    }),
  'more turns in one band than its lanes hold': (c) =>
    layGraph(c, (ids) => {
      // Six practices in each of two ranks, and an arrow from each of the first to each of the second.
      const rank0 = ids.slice(0, 6);
      const rank1 = ids.slice(6, 12);
      const requires = rank1.map((id, i) => [rank0[i]!, id]);
      const helps: string[][] = [];
      for (const s of rank0)
        for (const t of rank1) if (rank0.indexOf(s) !== rank1.indexOf(t)) helps.push([s, t]);
      return {
        slots: Object.fromEntries([...rank0.map((id, i) => [id, i]), ...rank1.map((id, i) => [id, i])]),
        requires,
        helps,
      };
    }),
  'gaps past the room of their block': (c) => {
    const ids = ['Z-21', 'Z-22', 'Z-23', 'Z-24', 'Z-25', 'Z-26', 'Z-27', 'Z-28', 'Z-29', 'Z-30'];
    brick(c, 'fx-build-gap')['gap'] = ['Z-11', ...ids];
    c.sources = {
      ...c.sources,
      roadmap: [...c.sources.roadmap, ...ids.map((id) => ({ mark: 'gap' as const, id, label: id }))],
    };
  },
  'more bricks of a practice than its block has squares for': (c) => {
    // Thirteen ready bricks more for Capture intent, in the free slots of two cards of four rows: fourteen in all.
    const frame = structuredClone(c.sources.frame) as Json;
    const bricks = new Map(c.sources.bricks);
    c.sources = { ...c.sources, frame, bricks };
    const free: [string, number][] = [];
    for (const anchor of ['ship', 'learn']) {
      (frame['anchors'] as Json[]).find((a) => a['id'] === anchor)!['rows'] = 4;
      const taken = new Set(
        [...bricks.values()].filter((v) => (v as Json)['anchor'] === anchor).map((v) => (v as Json)['slot']),
      );
      for (let slot = 0; slot < 12; slot += 1) if (!taken.has(slot)) free.push([anchor, slot]);
    }
    free.slice(0, 13).forEach(([anchor, slot], i) =>
      bricks.set(`fx-intent-${i}.json`, {
        anchor,
        slot,
        title: `Intent brick ${i}`,
        status: 'ready',
        text: 'A ready brick.',
        practice: { name: 'Capture intent', pages: 'p. 11-13' },
        evidence: [MODEL_EVIDENCE],
      }),
    );
  },
  'a practice past the last slot': (c) => {
    practice(c, 'hooks')['slot'] = 6;
  },
  'more practices outside the graph than its band holds': (c) => {
    const json = playbookJson(c);
    for (const p of json['practices'] as Json[]) {
      delete p['slot'];
      p['entry'] = false;
    }
    json['edges'] = [];
  },
  'a subtitle past its two lines': (c) => {
    playbookJson(c)['subtitle'] = 'Coverage comes from the bricks, not from a single run. '.repeat(6).trim();
  },
  'a footnote past its three lines': (c) => {
    playbookJson(c)['beyond'] = 'bricks cite no practice of the playbook, and the catalogue draws them, '
      .repeat(8)
      .trim();
  },
  'a band title past its room': (c) => {
    playbookJson(c)['outside'] = 'In the playbook, drawn in no dependency graph of its figures, '
      .repeat(3)
      .trim();
  },
  'a band title that holds the shape of a GitHub token': (c) => {
    playbookJson(c)['outside'] = `In the playbook ${TOKEN}`;
  },
};

/** The drawn practices of the copy laid out again: their slots, and its edges, from the ids of the graph in file order. */
function layGraph(
  c: PlaybookCopy,
  lay: (ids: string[]) => { slots: Record<string, number>; requires: string[][]; helps: string[][] },
): void {
  const json = playbookJson(c);
  const drawn = (json['practices'] as Json[]).filter((p) => p['slot'] !== undefined);
  const { slots, requires, helps } = lay(drawn.map((p) => p['id'] as string));
  const required = new Set(requires.map(([, to]) => to));
  for (const p of drawn) {
    p['slot'] = slots[p['id'] as string];
    p['entry'] = !required.has(p['id'] as string);
  }
  json['edges'] = [
    ...requires.map(([from, to]) => ({ from, to, kind: 'requires' })),
    ...helps.map(([from, to]) => ({ from, to, kind: 'helps' })),
  ];
}

When('the playbook copy is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no break named ${defect}`);
  change(copyOf(this));
});

Then('the playbook view is refused, including: {}', function (reason: string) {
  const out = view(copyOf(this));
  assert.ok('reasons' in out, 'the playbook view is made');
  assert.ok(
    out.reasons.some((r) => r.includes(reason)),
    `no reason holds "${reason}":\n${out.reasons.join('\n')}`,
  );
});

// The checks of the drawing, on arrows given by their points.

Then(
  'an arrow drawn across a block is refused as {string}, and two arrows on one line as {string}',
  function (crossing: string, overlap: string) {
    const block = { name: 'Skills', x: 100, y: 100, w: 50, h: 50 };
    assert.deepEqual(
      routeDefects(
        [
          {
            name: 'a -> b',
            points: [
              [0, 120],
              [120, 120],
            ],
          },
        ],
        [block],
      ),
      [crossing],
    );
    assert.deepEqual(
      routeDefects(
        [
          {
            name: 'a -> b',
            points: [
              [0, 10],
              [80, 10],
            ],
          },
          {
            name: 'c -> d',
            points: [
              [40, 10],
              [120, 10],
            ],
          },
        ],
        [block],
      ),
      [overlap],
    );
    assert.deepEqual(
      routeDefects(
        [
          {
            name: 'a -> b',
            points: [
              [0, 10],
              [80, 10],
            ],
          },
          {
            name: 'c -> d',
            points: [
              [0, 14],
              [80, 14],
            ],
          },
          {
            name: 'e -> f',
            points: [
              [100, 0],
              [100, 99],
            ],
          },
        ],
        [block],
      ),
      [],
    );
    // Two arrows down one column, over part of their length.
    assert.deepEqual(
      routeDefects(
        [
          {
            name: 'a -> b',
            points: [
              [10, 0],
              [10, 80],
            ],
          },
          {
            name: 'c -> d',
            points: [
              [10, 40],
              [10, 160],
            ],
          },
        ],
        [block],
      ),
      [overlap],
    );
  },
);

Then(
  'a practice renamed {string} is refused when drawn, because {string}',
  function (name: string, reason: string) {
    // The schema closes the names, so a copy of playbook.json cannot reach the drawing with this one: the drawing is
    // given the playbook and the bricks as read, with Skills renamed in both, to show the refusal that guards a change of
    // the closed list.
    const c = copyOf(this);
    const playbook = readPlaybook(c.playbook, []);
    const renamed: Playbook = {
      ...playbook,
      practices: playbook.practices.map((p) => (p.id === 'skills' ? { ...p, name } : p)),
    };
    const bricks = readModel(c.sources).bricks.map((b) =>
      b.practice.name === 'Skills' ? { ...b, practice: { ...b.practice, name: name as PracticeName } } : b,
    );
    const reasons: string[] = [];
    playbookImage(renamed, bricks, reasons);
    assert.ok(reasons.includes(reason), reasons.join('\n'));
  },
);

// The script, the type and the moving facts.

When('the function of the playbook script is run on that copy, twice', function () {
  const root = stored<string>(this, 'scriptRoot');
  this.state['playbookWrote'] = [writePlaybookImage(root), writePlaybookImage(root)];
  this.state['playbookWritten'] = readFileSync(join(root, PLAYBOOK_IMAGE), 'utf8');
});

Then('the first run wrote the playbook view alone, as committed, and the second nothing', function () {
  const [first, second] = stored<string[][]>(this, 'playbookWrote');
  assert.deepEqual(first, [PLAYBOOK_IMAGE]);
  assert.deepEqual(second, []);
  assert.equal(stored<string>(this, 'playbookWritten'), readFileSync(join(ROOT, PLAYBOOK_IMAGE), 'utf8'));
});

Then('the committed playbook view holds the declared typography', function () {
  execFileSync('python3', ['-B', 'features/scripts/architecture_typography.py', PLAYBOOK_IMAGE], {
    cwd: ROOT,
  });
});

Then('the typography check refuses the playbook view with a status word outside a badge', function () {
  // A file, never /dev/stdin: the hosted runners give the child no openable standard input (OSError 6), as the other
  // typography steps (isolation-diagram.ts) already do.
  const dir = mkdtempSync(join(tmpdir(), 'playbook-typography-'));
  this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const specimen = join(dir, 'playbook.svg');
  writeFileSync(
    specimen,
    readFileSync(join(ROOT, PLAYBOOK_IMAGE), 'utf8').replace(
      '</svg>',
      `<text data-type-role="brick-text" font-size="${TYPE['brick-text'].size}">n/a</text></svg>`,
    ),
  );
  const run = spawnSync('python3', ['-B', 'features/scripts/architecture_typography.py', specimen], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.ifError(run.error);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /badge role/);
});

Then('no text of the committed playbook view names a commit or a count that moves', function () {
  const svg = readFileSync(join(ROOT, PLAYBOOK_IMAGE), 'utf8');
  for (const match of svg.matchAll(/>([^<>]+)</g)) {
    assert.ok(!MOVING_COUNT.test(match[1]!), match[1]!);
    assert.ok(!COMMIT_HASH.test(match[1]!), match[1]!);
  }
});

Then('the footnote of the committed playbook view counts the bricks that cite no practice', function () {
  const svg = readFileSync(join(ROOT, PLAYBOOK_IMAGE), 'utf8');
  const none = readModel(loadSources(ROOT)).bricks.filter((b) => b.practice.name === 'none').length;
  assert.ok(
    svg.includes('>Beyond the playbook</text>') && svg.includes(`>${none} bricks cite no practice`),
    'the footnote does not count them',
  );
  assert.ok(!svg.includes('id="practice-none"'), 'none is drawn as a practice');
});
