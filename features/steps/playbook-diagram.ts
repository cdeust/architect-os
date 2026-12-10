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
import { readModel } from '../support/architecture-files.js';
import {
  PLAYBOOK_IMAGE,
  coverageOf,
  loadPlaybook,
  otherWords,
  playbookHonesty,
  playbookView,
  readPlaybook,
  readyWords,
  routeDefects,
  writePlaybookImage,
} from '../support/playbook-image.js';
import { LOOK } from '../support/svg-kit.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/playbook-diagram.feature: docs/diagrams/playbook.svg is what
// features/support/playbook-image.ts produces from docs/diagrams/architecture/playbook.json and the brick files, a
// broken copy of playbook.json is refused by its name, and every word of coverage follows the bricks.

type Json = Record<string, unknown>;

interface PlaybookCopy {
  sources: Sources;
  playbook: unknown;
  /** The committed view, or the text a scenario put in its place. */
  svg: string;
}

const STALE = `the file is not what docs/diagrams/architecture/ gives; regenerate with: ${REGENERATE}`;
const TOKEN = ['gh', 'p_', 'A'.repeat(24)].join('');

/** The colour of the frame of each coverage, from the marks of a brick: green, amber, grey (svg-kit.ts). */
const FRAME: Record<string, string> = {
  covered: LOOK.ready.stroke,
  partial: LOOK.gap.stroke,
  'not applicable': LOOK['n/a'].stroke,
};

/** The frame colour each block of a view is drawn in, against the coverage it declares. */
function framed(svg: string): string[] {
  const wrong: string[] = [];
  for (const m of svg.matchAll(
    /<g id="practice-([^"]+)"[^>]*data-coverage="([^"]+)">\n<title>[^\n]*\n<rect [^>]*stroke="([^"]+)"/g,
  ))
    if (FRAME[m[2]!] !== m[3]) wrong.push(`${m[1]} is ${m[2]} and framed ${m[3]}`);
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
    playbook.practices.filter((p) => p.row === undefined).map((p) => p.name),
    names.split(', '),
  );
  for (const p of playbook.practices.filter((q) => q.row === undefined))
    assert.ok(!playbook.edges.some((e) => e.from === p.id || e.to === p.id), `${p.name} has an edge`);
});

// The rule of coverage, on bricks given by their marks alone.

Then(
  'bricks marked {string} give the coverage {string}, the words {string} and {string}, and the gaps {string}',
  function (marks: string, coverage: string, ready: string, others: string, gaps: string) {
    const bricks = marks.split(', ').map((m) => {
      const [status, ...ids] = m.split(' ');
      return { status: status as 'ready' | 'next' | 'gap' | 'n/a', gap: ids };
    });
    const c = coverageOf(bricks);
    assert.ok(c);
    assert.equal(c.coverage, coverage);
    assert.equal(readyWords(c), ready === '-' ? '' : ready);
    assert.equal(otherWords(c), others === '-' ? '' : others);
    assert.equal(c.gaps.join(' '), gaps === '-' ? '' : gaps);
  },
);

Then('no bricks give no coverage at all', function () {
  assert.equal(coverageOf([]), undefined);
});

// A brick changed in the copy.

When('the brick {string} is turned {string} in the playbook copy', function (id: string, mark: string) {
  const c = copyOf(this);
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
  if (status === 'ready') b['evidence'] = ['features/arch/playbook-diagram.feature'];
  else b['gap'] = gaps;
});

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
    assert.ok(
      block.includes(`stroke="${FRAME[coverage]}"`),
      `the block is not framed ${FRAME[coverage]}:\n${block}`,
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
    .replace(/(data-type-role="badge"[^>]*>)partial</, '$1covered<')
    .replace(`stroke="${LOOK.gap.stroke}"`, `stroke="${LOOK.ready.stroke}"`);
  c.svg = c.svg.replace(block, covered);
});

// The first block of the committed view that draws gaps, whichever practice it is today: a scenario that names one
// real gap id turns red each time that gap is closed (the brittle fixture journal 225 already records).
let editedBlock = '';

When(
  'the gaps of the first block that draws gaps in the committed playbook view say {string}',
  function (gaps: string) {
    const c = copyOf(this);
    const gapBadge = /(data-type-role="badge"[^>]*>)gap [^<]*</;
    const found = [...blocks(c.svg).entries()].find(([id, block]) => id !== '' && gapBadge.test(block));
    assert.ok(found, 'no block of the committed view draws a gap: this scenario needs one');
    editedBlock = found[0];
    c.svg = c.svg.replace(found[1], found[1].replace(gapBadge, `$1${gaps}<`));
  },
);

function honesty(c: PlaybookCopy): string[] {
  return playbookHonesty(c.svg, readPlaybook(c.playbook, []), readModel(c.sources).bricks);
}

Then('the reading of the committed playbook view against the bricks finds nothing', function () {
  assert.deepEqual(honesty(copyOf(this)), []);
});

Then('every block of the committed playbook view is framed in the colour of its coverage', function () {
  const svg = copyOf(this).svg;
  assert.equal([...svg.matchAll(/<g id="practice-/g)].length, 14);
  assert.deepEqual(framed(svg), []);
});

Then(
  'the reading of the playbook view against the bricks refuses the gaps {string} drawn for that block, whatever gaps its bricks hold',
  function (drawn: string) {
    const c = copyOf(this);
    const name = readPlaybook(c.playbook, []).practices.find((p) => p.id === editedBlock)!.name;
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
    const pattern = new RegExp(
      `^docs/diagrams/playbook\\.svg: ${escape(name)} names "${escape(drawn)}", and its bricks hold "[^"]*"$`,
    );
    const reasons = honesty(c);
    assert.ok(
      reasons.some((reason) => pattern.test(reason)),
      reasons.join('\n'),
    );
  },
);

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
    practice(c, 'skills')['row'] = 2;
  },
  'an edge that joins a practice drawn outside the graph': (c) => {
    (playbookJson(c)['edges'] as Json[]).push({ from: 'auto-mode', to: 'evals', kind: 'helps' });
  },
  'a figure page that is not a page': (c) => {
    (playbookJson(c)['figure'] as Json)['page'] = 'page nine';
  },
  'a brick that cites a page outside its practice': (c) => {
    brick(c, 'auto-mode')['practice'] = { name: 'Auto mode', pages: 'p. 22' };
  },
  'a practice no brick cites': (c) => {
    brick(c, 'auto-mode')['practice'] = { name: 'none', reason: 'a scenario took its practice away' };
  },
  'a title past its room': (c) => {
    playbookJson(c)['title'] =
      'The practices of the playbook, and what architect-os builds of each of them, written out again and again until the line is full';
  },
  'a band title that holds the shape of a GitHub token': (c) => {
    playbookJson(c)['outside'] = `In the playbook ${TOKEN}`;
  },
};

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
      '<text data-type-role="brick-text" font-size="17">n/a</text></svg>',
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
    svg.includes(`>Beyond the playbook: ${none} bricks cite no practice`),
    'the footnote does not count them',
  );
  assert.ok(!svg.includes('id="practice-none"'), 'none is drawn as a practice');
});
