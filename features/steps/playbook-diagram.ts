import assert from 'node:assert/strict';
import { brickSquare } from '../support/brick-square.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type PracticeName, readModel } from '../support/architecture-files.js';
import {
  COMMIT_HASH,
  MOVING_COUNT,
  REGENERATE,
  loadSources,
  type Sources,
} from '../support/architecture-image.js';
import { RIGHT } from '../support/card-kit.js';
import { loadSyntheticModel } from '../support/diagram-model.js';
import { PAPER, PORTRAIT } from '../support/paper-kit.js';
import {
  addReady,
  blocks,
  brick,
  copyOf,
  made,
  nameRows,
  playbookJson,
  type PlaybookCopy,
} from '../support/playbook-copy.js';
import {
  COVERAGE_LOOK,
  NOTHING,
  countWords,
  coverageOf,
  coverageTag,
  type Coverage,
} from '../support/playbook-coverage.js';
import { EDGE_KINDS, loadPlaybook, readPlaybook, type Playbook } from '../support/playbook-file.js';
import { namesDrawn, playbookHonesty } from '../support/playbook-honesty.js';
import {
  PLAYBOOK_IMAGE,
  playbookImage,
  playbookView,
  writePlaybookImage,
} from '../support/playbook-image.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/playbook-diagram.feature: docs/diagrams/playbook.svg is what
// features/support/playbook-image.ts produces from docs/diagrams/architecture/playbook.json and the brick files, and
// every word of coverage and every link on it follows them. playbook-merge.ts holds the steps that change a brick or
// merge two branches, playbook-broken.ts the broken copies. The scenarios that change something start from the
// synthetic model (features/support/diagram-model.ts, journal §227), whose view is what the generator gives from it:
// none names a brick, a gap or a count of architect-os.

const STALE = `the file is not what docs/diagrams/architecture/ gives; regenerate with: ${REGENERATE}`;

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

Then('every practice a brick cites has a card in the playbook view, or is none', function () {
  const c = copyOf(this);
  const reasons: string[] = [];
  const nodes: string[] = readPlaybook(c.playbook, reasons).practices.map((p) => p.name);
  assert.deepEqual(reasons, []);
  const cited = new Set<string>(readModel(c.sources).bricks.map((b) => b.practice.name));
  for (const name of cited) assert.ok(name === 'none' || nodes.includes(name), `${name} has no card`);
  for (const name of nodes) assert.ok(cited.has(name), `no brick cites ${name}`);
});

Then(
  'the links the committed playbook view says are those figure 3 of the playbook draws on p. 9',
  function (table: { hashes(): Record<string, string>[] }) {
    const c = copyOf(this);
    const reasons: string[] = [];
    const playbook = readPlaybook(c.playbook, reasons);
    assert.deepEqual(reasons, []);
    assert.equal(playbook.figure.page, 'p. 9');
    assert.equal(playbook.figure.number, 3);
    const drawn = playbook.practices
      .flatMap((p) =>
        EDGE_KINDS.flatMap((kind) => namesDrawn(c.svg, p, kind).map((from) => [from, p, kind] as const)),
      )
      .filter(([from]) => from !== NOTHING)
      .map(([from, p, kind]) => `${from.replace('&amp;', '&')} > ${p.name} > ${kind}`)
      .sort();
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
    playbook.practices.filter((p) => p.outside).map((p) => p.name),
    names.split(', '),
  );
  for (const p of playbook.practices.filter((q) => q.outside))
    assert.ok(!playbook.edges.some((e) => e.from === p.id || e.to === p.id), `${p.name} has an edge`);
});

// The rule of coverage, on bricks given by their marks alone.

Then(
  'bricks marked {string} give the coverage {string}, the tag {string}, the count {string}, and the gaps {string}',
  function (marks: string, coverage: string, tag: string, count: string, gaps: string) {
    const bricks = marks.split(', ').map((m) => {
      const [status, ...ids] = m.split(' ');
      return { status: status as 'ready' | 'next' | 'gap' | 'n/a', gap: ids };
    });
    const c = coverageOf(bricks);
    assert.ok(c);
    assert.equal(c.coverage, coverage);
    assert.equal(coverageTag(c), tag);
    assert.equal(countWords(c), count === '-' ? '' : count);
    assert.equal(c.gaps.join(' '), gaps === '-' ? '' : gaps);
  },
);

Then('no bricks give no coverage at all', function () {
  assert.equal(coverageOf([]), undefined);
});

Then(
  'the block of {string} in the playbook view of the copy is drawn {string}, with {string}',
  function (id: string, coverage: Coverage, words: string) {
    const block = blocks(made(copyOf(this))).get(id)!;
    const { word, wash } = COVERAGE_LOOK[coverage];
    for (const said of [`: ${coverage}, `, `fill="${wash}" stroke="${PAPER.hair}"`, `>${word}</text>`])
      assert.ok(block.includes(said), `the card does not hold ${said}:\n${block}`);
    assert.ok(block.includes(`>${words}</text>`), `the card does not say "${words}":\n${block}`);
  },
);

// The reading of a drawn view against the bricks.

/** Changes the card of `id` in the view of the copy, and nothing else. */
function editCard(c: PlaybookCopy, id: string, edit: (card: string) => string): void {
  const card = blocks(c.svg).get(id)!;
  const edited = edit(card);
  assert.notEqual(edited, card, `the card of ${id} is as it was`);
  c.svg = c.svg.replace(card, () => edited);
}

When('the block of {string} in the committed playbook view is drawn covered', function (id: string) {
  const { covered, partial } = COVERAGE_LOOK;
  editCard(copyOf(this), id, (card) =>
    card
      .replaceAll(': partial, ', ': covered, ')
      .replace(`>${partial.word}<`, `>${covered.word}<`)
      .replace(`fill="${partial.wash}"`, `fill="${covered.wash}"`),
  );
});

When('the first square of {string} in the committed playbook view is drawn next', function (id: string) {
  editCard(copyOf(this), id, (card) =>
    card.replace(
      /(<rect [^>]*width="20" height="22" rx="5") fill="[^"]+" stroke="[^"]+"/,
      (_, place: string) =>
        brickSquare(0, 0, 'next')
          .replace(/^.*rx="5"/, place)
          .replace('/>', ''),
    ),
  );
});

When('the block of {string} in the committed playbook view is removed', function (id: string) {
  editCard(copyOf(this), id, () => '');
});

/** The line of a card that draws the text `said`. */
const lineOf = (card: string, said: string) => {
  const line = card.split('\n').find((l) => l.endsWith(`>${said}</text>`));
  assert.ok(line, `the card does not draw "${said}"`);
  return `${line}\n`;
};

When(
  'the card of {string} in the committed playbook view says {string} for {string}',
  function (id: string, said: string, drawn: string) {
    editCard(copyOf(this), id, (card) =>
      card.replace(lineOf(card, drawn), (l) => l.replace(`>${drawn}<`, `>${said}<`)),
    );
  },
);

When(
  'the card of {string} in the committed playbook view loses {string}',
  function (id: string, drawn: string) {
    editCard(copyOf(this), id, (card) => card.replace(lineOf(card, drawn), ''));
  },
);

When(
  'the card of {string} in the committed playbook view also says {string} after {string}',
  function (id: string, said: string, drawn: string) {
    editCard(copyOf(this), id, (card) =>
      card.replace(lineOf(card, drawn), (l) => `${l}${l.replace(`>${drawn}<`, `>${said}<`)}`),
    );
  },
);

When(
  'the label of {string} in the committed playbook view says {string} for {string}',
  function (id: string, said: string, named: string) {
    editCard(copyOf(this), id, (card) =>
      card.replace(/<title>[^<]*<\/title>/, (title) => title.replace(named, said)),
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
  // The sheet of a card is its second rect, after its shadow.
  for (const [, id, coverage, wash] of svg.matchAll(
    /<g id="practice-([^"]+)"[^>]*>\n<title>[^<]*?: (covered|partial|not applicable), [^\n]*\n<rect [^\n]*\n<rect [^>]*fill="([^"]+)"/g,
  ))
    assert.equal(wash, COVERAGE_LOOK[coverage as Coverage].wash, id!);
});

Then(
  'the reading of the playbook view against the bricks refuses it, because {string}',
  function (reason: string) {
    assert.ok(honesty(copyOf(this)).includes(reason), honesty(copyOf(this)).join('\n'));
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

// The cards.

Then('the committed playbook view reads, from top to bottom', function (table: { raw(): string[][] }) {
  const titles = [...copyOf(this).svg.matchAll(/data-type-role="(section-title|brick-name)"[^>]*>([^<]+)</g)];
  assert.deepEqual(
    titles.map((m) => m[2]!.replace('&amp;', '&')).filter((t) => !/^\d+$/.test(t)),
    table.raw().map(([title]) => title),
  );
});

When('{int} ready bricks more cite {string}', function (count: number, name: string) {
  const c = copyOf(this);
  const { pages } = readPlaybook(c.playbook, []).practices.find((p) => p.name === name)!;
  addReady(c, count, { name, pages });
  c.svg = made(c);
});

Then(
  'the card of {string} draws its squares on {int} rows, none past its texts',
  function (id: string, rows: number) {
    const drawn = [
      ...blocks(copyOf(this).svg)
        .get(id)!
        .matchAll(/<rect x="(\d+)" y="(\d+)" width="20" height="22"/g),
    ];
    assert.equal(new Set(drawn.map((m) => m[2])).size, rows);
    assert.equal(new Set(drawn.map((m) => `${m[1]} ${m[2]}`)).size, drawn.length, 'two squares in one place');
    for (const m of drawn) assert.ok(Number(m[1]) + 20 <= RIGHT, m[0]);
  },
);

When('the brick {string} is titled {string} in the playbook copy', function (id: string, title: string) {
  const c = copyOf(this);
  brick(c, id)['title'] = title;
  nameRows(c);
  c.svg = made(c);
});

Then(
  'the card of {string} draws {string}, then {string}',
  function (id: string, first: string, second: string) {
    const texts = [
      ...blocks(copyOf(this).svg)
        .get(id)!
        .matchAll(/>([^<]+)<\/text>/g),
    ].map((m) => m[1]);
    assert.equal(texts[texts.indexOf(first) + 1], second, texts.join('\n'));
  },
);

Then(
  'the card of {string} draws {string}, its squares and {string} from top to bottom',
  function (id: string, first: string, last: string) {
    const card = blocks(copyOf(this).svg).get(id)!;
    const top = (shape: string) => Number(/ y="(\d+)"/.exec(shape)![1]);
    const square = /<rect [^>]*width="20" height="22"/.exec(card)![0];
    const tops = [lineOf(card, first), square, lineOf(card, last)].map(top);
    assert.deepEqual(
      tops,
      tops.toSorted((a, b) => a - b),
    );
  },
);

When('the edges of the playbook copy are written in the reverse order', function () {
  (playbookJson(copyOf(this))['edges'] as unknown[]).reverse();
});

Then('the playbook view of the copy is the committed one', function () {
  assert.equal(made(copyOf(this)), copyOf(this).svg);
});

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
      `<text data-type-role="brick-text" font-size="${PORTRAIT['brick-text'].size}">n/a</text></svg>`,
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
    svg.includes('>Beyond the playbook</text>') && svg.includes(`>${none} bricks answer no practice`),
    'the footnote does not count them',
  );
  assert.ok(!svg.includes('id="practice-none"'), 'none is drawn as a practice');
});
