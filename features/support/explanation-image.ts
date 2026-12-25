import {
  AXIS,
  IN,
  IN_W,
  LEFT,
  RIGHT,
  WHITE,
  WIDTH,
  arrow,
  box,
  cardLines,
  disc,
  line,
  person,
  text,
  through,
  tick,
  width,
  type Pen,
} from './card-kit.js';
import {
  wordsOfPart,
  type Card,
  type Explanation,
  type Part,
  type Row,
  type Zone,
} from './explanation-file.js';
import { figureDefects } from './figure-check.js';
import { dot, downTheCards } from './motion-kit.js';
import { PAPER, PORTRAIT, paperHead, round, wrapRole, type PaperRole } from './paper-kit.js';
import { escapeXml } from './svg-kit.js';
import { HELD_MEANS } from './workflow-jobs.js';

// docs/diagrams/explain/<id>.svg: one question about how architect-os works, answered by a few cards on the model the
// founder approved (journals §409 and §410): 720 units wide for a phone, one claim per card, its mechanism drawn under
// it, and what stops it at its foot. It says how the loop works, never how far it is built or a run went: the catalogue
// and the roadmap say that. Every place inside a card is written from the top of that card, and only its group says where the card stands: a pull request that adds a row to
// one card and another that changes a word of a second one merge, and two that each make a card taller conflict.

/** The ink and the sheet of each zone a card speaks of. */
const LOOK: Record<Zone, { ink: string; sheet: string; wash: string }> = {
  operator: { ink: PAPER.accentInk, sheet: PAPER.sheet, wash: PAPER.accentWash },
  host: { ink: PAPER.host, sheet: PAPER.sheet, wash: PAPER.groundDeep },
  sandbox: { ink: PAPER.isolated, sheet: PAPER.isolatedSheet, wash: PAPER.isolatedWash },
  github: { ink: PAPER.github, sheet: PAPER.githubSheet, wash: PAPER.githubWash },
  provider: { ink: PAPER.provider, sheet: PAPER.sheet, wash: PAPER.providerWash },
  repository: { ink: PAPER.repository, sheet: PAPER.sheet, wash: PAPER.repositoryWash },
};

const HEAD = 104;
const BETWEEN = 20;
const GAP = 30;
const LEAD = 28;

/** A part laid out: how much room it takes, and its lines from the top it is given. */
interface Laid {
  height: number;
  draw(y: number, pen: Pen): void;
  /** The legs of the way a pulse follows along the part, one after the other, from the top it is given. */
  pulse?: (y: number) => string[];
}

/** Wraps a text for its room, or says by name that one of its words does not fit. */
type Wrap = (content: string, room: number, role: PaperRole) => string[];

/** The width of a holder; its height, and that of one in a flow where none holds anything. */
const NODE = { w: 148, h: 166, bare: 112 };

function flow(p: Extract<Part, { kind: 'flow' }>, look: (typeof LOOK)[Zone]): Laid {
  const between = (IN_W - p.nodes.length * NODE.w) / (p.nodes.length - 1);
  const left = (i: number) => IN + i * (NODE.w + between);
  /** From one end to the other of the arrow that leads to the holder `i`. */
  const gap = (i: number) => [left(i) - between + 8, left(i) - 8] as const;
  const h = p.nodes.some((n) => n.holds !== '') ? NODE.h : NODE.bare;
  const [out, back] = p.back === '' ? [h / 2, 0] : [h / 2 - 20, h / 2 + 20];
  return {
    height: h,
    draw(y, pen) {
      p.nodes.forEach((n, i) => {
        const x = left(i);
        const mid = x + NODE.w / 2;
        const ink = n.sealed ? PAPER.isolated : look.ink;
        const wash = n.sealed ? PAPER.isolatedWash : WHITE;
        pen(box(x, y, NODE.w, h, 16, wash, { stroke: ink, width: n.sealed ? 3 : 2 }));
        if (n.sealed) pen(box(x + 6, y + 6, NODE.w - 12, h - 12, 11, wash, { stroke: ink }));
        // A holder with nothing to hold keeps its words in the middle of a taller flow.
        const at = y + (h - (n.holds === '' ? NODE.bare : NODE.h)) / 2;
        pen(text(mid, at + 40, 'brick-name', n.name, PAPER.title, 'middle'));
        n.lines.forEach((l, k) => pen(text(mid, at + 70 + 24 * k, 'brick-text', l, PAPER.text, 'middle')));
        if (n.holds !== '') {
          pen(box(x + 13, y + 113, NODE.w - 26, 36, 18, n.sealed ? WHITE : look.wash));
          pen(text(mid, y + 138, 'legend', n.holds, ink, 'middle'));
        }
        if (i === 0) return;
        const [from, to] = gap(i);
        pen(...arrow(from, to, y + out, look.ink));
        if (p.go !== '') pen(text((from + to) / 2, y + out - 16, 'legend', p.go, look.ink, 'middle'));
        if (p.back !== '')
          pen(
            ...arrow(to, from, y + back, look.ink),
            text((from + to) / 2, y + back + 30, 'legend', p.back, look.ink, 'middle'),
          );
      });
    },
    // Along each arrow in turn, never across a holder, whose words it would hide.
    pulse: (y) => p.nodes.slice(1).map((_, i) => through([gap(i + 1)[0], y + out], [gap(i + 1)[1], y + out])),
  };
}

const FROM_ROLE: Record<Row['kind'], PaperRole> = {
  words: 'brick-text',
  command: 'badge',
  job: 'badge',
  script: 'badge',
  profile: 'badge',
  schedule: 'badge',
  program: 'badge',
};
/** A command is typed at the plugin, a script at npm: the row shows what the operator writes. */
const written = (r: Row) =>
  r.kind === 'command' ? `> ${r.from}` : r.kind === 'script' ? `npm run ${r.from}` : r.from;

function rows(p: Extract<Part, { kind: 'rows' }>, look: (typeof LOOK)[Zone], wrap: Wrap): Laid {
  const column = Math.ceil(Math.max(...p.rows.map((r) => width(written(r), FROM_ROLE[r.kind]))));
  const to = IN + column + 62;
  const lay = (below: boolean) =>
    p.rows.map((r) => {
      const holds = r.holds === '' ? 0 : width(r.holds, 'legend') + 28;
      // The pill of what a row holds comes down to its second line, so both keep clear of it.
      const room = RIGHT - to - (holds === 0 || below ? 0 : holds + 12);
      const lines = wrap(r.to, room, 'brick-text');
      const under = r.under === '' ? [] : wrap(r.under, room, 'label');
      const height = Math.max(25 * (lines.length + under.length), below && holds > 0 ? 58 : 0) + 15;
      return { r, holds, lines, under, height };
    });
  // The pills go under the names, where they all fit, when one of them would squeeze its sentence past three lines.
  const beside = lay(false);
  const below = beside.some((l) => l.lines.length > 3) && beside.every((l) => l.holds <= column);
  const laid = below ? lay(true) : beside;
  return {
    height: laid.reduce((sum, l) => sum + l.height, 0) - 8,
    draw(y, pen) {
      let at = y + 19;
      for (const { r, holds, lines, under, height } of laid) {
        pen(text(IN, at, FROM_ROLE[r.kind], written(r), r.kind === 'words' ? PAPER.text : look.ink));
        pen(...arrow(to - 50, to - 12, at - 7, look.ink));
        lines.forEach((l, i) => pen(text(to, at + 25 * i, 'brick-text', l, PAPER.title)));
        under.forEach((l, i) => pen(text(to, at + 25 * (lines.length + i), 'label', l, PAPER.quiet)));
        if (holds > 0) {
          const [x, down] = below ? [IN, 33] : [RIGHT - holds, 0];
          pen(box(x, at - 22 + down, holds, 31, 15, WHITE, { stroke: PAPER.hair }));
          pen(text(x + holds / 2, at + down, 'legend', r.holds, look.ink, 'middle'));
        }
        at += height;
      }
    },
  };
}

function track(p: Extract<Part, { kind: 'track' }>, look: (typeof LOOK)[Zone]): Laid {
  const last = p.points.length - 1;
  const at = (i: number) => IN + 50 + (i * (IN_W - 100)) / last;
  return {
    height: p.points.some((x) => x.under !== '') ? 94 : 70,
    draw(y, pen) {
      const m = y + 21;
      p.points.forEach((x, i) => {
        if (i > 0) pen(line(through([at(i - 1) + 23, m], [at(i) - 23, m]), look.ink));
        pen(disc(at(i), m, 19, i === last && !x.person ? look.ink : PAPER.sheet, look.ink));
        if (x.person) pen(...person(at(i), m, 0.65, PAPER.accentInk));
        else if (i === last) pen(tick(at(i), m, WHITE, 3.5));
        else pen(disc(at(i), m, 5, look.ink));
        pen(text(at(i), y + 64, 'legend', x.name, PAPER.title, 'middle'));
        if (x.under !== '') pen(text(at(i), y + 88, 'brick-text', x.under, PAPER.text, 'middle'));
      });
    },
    pulse: (y) => [through([at(0), y + 21], [at(last), y + 21])],
  };
}

function sheets(p: Extract<Part, { kind: 'sheets' }>, look: (typeof LOOK)[Zone]): Laid {
  const w = (IN_W - 22 * (p.sheets.length - 1)) / p.sheets.length;
  const height = 53 + 31 * Math.max(...p.sheets.map((s) => s.lines.length));
  return {
    height: height + 5,
    draw(y, pen) {
      p.sheets.forEach((s, i) => {
        const x = IN + i * (w + 22);
        pen(box(x + 3, y + 5, w, height, 10, PAPER.shadow));
        pen(box(x, y, w, height, 10, WHITE, { stroke: PAPER.hair }));
        pen(text(x + 18, y + 34, 'brick-name', s.name, PAPER.title));
        s.lines.forEach((l, k) => {
          pen(disc(x + 23, y + 57 + 31 * k, 4.5, look.ink));
          pen(text(x + 38, y + 64 + 31 * k, 'brick-text', l, PAPER.text));
        });
      });
    },
  };
}

function words(content: string, strong: boolean, wrap: Wrap): Laid {
  const role = strong ? 'legend' : 'brick-text';
  const lines = wrap(content, IN_W, role);
  return {
    height: 26 * lines.length - 4,
    draw: (y, pen) =>
      lines.forEach((l, i) => pen(text(IN, y + 17 + 26 * i, role, l, strong ? PAPER.title : PAPER.text))),
  };
}

/** The checks a ruleset requires, each in its pill, with the tick each of them must show. */
function required(checks: readonly string[], look: (typeof LOOK)[Zone]): Laid {
  return {
    height: 40,
    draw(y, pen) {
      let x = IN;
      for (const check of checks) {
        const w = width(check, 'badge') + 47;
        pen(box(x, y, w, 38, 19, WHITE, { stroke: look.ink, width: 2 }), tick(x + 20, y + 19, look.ink));
        pen(text(x + 34, y + 25, 'badge', check, look.ink));
        x += w + 10;
      }
    },
  };
}

function laidOut(p: Part, look: (typeof LOOK)[Zone], wrap: Wrap): Laid {
  switch (p.kind) {
    case 'flow':
      return flow(p, look);
    case 'rows':
      return rows(p, look, wrap);
    case 'track':
      return track(p, look);
    case 'sheets':
      return sheets(p, look);
    case 'text':
      return words(p.text, p.strong, wrap);
    case 'required':
      return required(p.checks, look);
  }
}

/** One card, drawn from its own top: its lines, its height and its motion. */
function drawn(c: Card, number: number, wrap: Wrap) {
  const look = LOOK[c.zone];
  const parts = c.parts.map((p) => laidOut(p, look, wrap));
  const inner = parts.reduce((sum, p) => sum + p.height + BETWEEN, 0);
  const height = HEAD + inner + (c.stop === '' ? 6 : 62);
  const pulses: string[][] = [];
  const lines = cardLines(0, number, c, {
    height,
    ...look,
    draw(_, pen) {
      let y = HEAD;
      for (const p of parts) {
        p.draw(y, pen);
        if (p.pulse) pulses.push(p.pulse(y));
        y += p.height + BETWEEN;
      }
    },
  });
  const said = [c.title, ...c.parts.flatMap(wordsOfPart).filter((w) => w !== '')].join('. ');
  const label = `${number}. ${said}.${c.stop === '' ? '' : ` Stops if ${c.stop}.`}`;
  return { height, lines, pulses, label };
}

/** The dot that goes down the cards and into each of them, and one more along each flow and each track. */
function motion(tops: readonly number[], pulses: readonly (readonly (readonly string[])[])[]): string[] {
  return [
    '<g class="motion">',
    ...pulses.flatMap((ways, i) =>
      ways.length === 0
        ? []
        : [
            `<g transform="translate(0 ${tops[i]})">${ways.flatMap((way) => way.map((leg, k) => dot(7, leg, 4, 0.15, k, way.length))).join('')}</g>`,
          ],
    ),
    dot(9, downTheCards(tops[0]! + 44, tops), 4 * tops.length, 0.03),
    '</g>',
  ];
}

const SEALED_MEANS = 'a program or a session under a sandbox profile';

/** What the jobs of an explanation hold, in words, each once: its legend says what each of them means. */
function heldWords(e: Explanation): (keyof typeof HELD_MEANS)[] {
  const rows = e.cards.flatMap((c) => c.parts.flatMap((p) => (p.kind === 'rows' ? p.rows : [])));
  const held = new Set(rows.filter((r) => r.kind === 'job').flatMap((r) => r.holds.split(' + ')));
  return (Object.keys(HELD_MEANS) as (keyof typeof HELD_MEANS)[]).filter((word) => held.has(word));
}

/** A word of the legend in its ink, and what it means `after` its end. */
const signWords = (x: number, y: number, word: string, ink: string, after: number, means: string) => [
  text(x, y, 'legend', word, ink),
  text(x + width(word, 'legend') + after, y, 'brick-text', means, PAPER.quiet),
];

/** The signs of the cards that no word of theirs explains, one under the other: a sealed room, and what a job holds. */
function legend(e: Explanation, top: number): { lines: string[]; height: number } {
  const lines: string[] = [];
  let y = top;
  if (e.cards.some((c) => c.parts.some((p) => p.kind === 'flow' && p.nodes.some((n) => n.sealed)))) {
    lines.push(
      box(LEFT, y + 1, 26, 21, 5, PAPER.isolatedWash, { stroke: PAPER.isolated, width: 2 }),
      box(LEFT + 4, y + 5, 18, 13, 2, PAPER.isolatedWash, { stroke: PAPER.isolated, width: 1 }),
      ...signWords(LEFT + 36, y + 18, 'sealed room', PAPER.isolated, 14, SEALED_MEANS),
    );
    y += 32;
  }
  for (const word of heldWords(e)) {
    lines.push(
      box(LEFT, y - 4, width(word, 'legend') + 28, 31, 15, WHITE, { stroke: PAPER.hair }),
      ...signWords(LEFT + 14, y + 18, word, PAPER.github, 24, HELD_MEANS[word]),
    );
    y += 40;
  }
  return { lines, height: y - top };
}

/** One explanation, from its file; the reasons it is refused for go to `reasons`. */
export function explanationImage(e: Explanation, reasons: string[]): string {
  const file = `explain/${e.id}.json`;
  const wrap: Wrap = (content, room, role) => {
    const lines = wrapRole(content, room, role, PORTRAIT);
    if (!lines) reasons.push(`${file}: a word of "${content}" does not fit its room`);
    return lines ?? [];
  };
  const cards = e.cards.map((c, i) => drawn(c, i + 1, wrap));
  const ruled = 138 + 56 * (e.title.length - 1);
  const lead = wrap(e.question, WIDTH - 2 * LEFT, 'brick-text');
  const tops: number[] = [];
  let foot = ruled + 42 + LEAD * lead.length + 24;
  for (const c of cards) {
    tops.push(foot);
    foot += c.height + GAP;
  }
  const last = tops.at(-1) ?? foot;
  const signs = legend(e, foot);
  foot += signs.height;
  const footer = wrap(e.footer, WIDTH - 2 * LEFT, 'brick-text');
  const height = foot + 24 + LEAD * footer.length + 18;
  const svg = [
    ...paperHead(WIDTH, height, `E${e.number} · ${e.title.join(' ')}`, e.question, PORTRAIT),
    text(LEFT, 52, 'label', `ARCHITECT-OS · EXPLAINER E${e.number}`, PAPER.quiet),
    ...e.title.map((l, i) => text(LEFT, 112 + 56 * i, 'diagram-title', l, PAPER.title)),
    line(`M${LEFT} ${ruled}H170`, PAPER.accent),
    disc(178, ruled, 4.5, PAPER.accent),
    ...lead.map((l, i) => text(LEFT, ruled + 42 + LEAD * i, 'brick-text', l, PAPER.text)),
    box(AXIS - 19, tops[0]! - 14, 38, last + 30 - tops[0]! + 14, 19, PAPER.groundDeep),
    // Every measure the places come from, on one line: two pull requests that each make another part of the view taller
    // move what follows by amounts git could merge into a wrong place; both change this line, so they conflict instead.
    `<!-- the first card stands at ${round(tops[0]!)}, the cards are ${cards.map((c) => round(c.height)).join(', ')} tall, the view ${height} -->`,
    // The place of a card and its words are on two lines, so one pull request may move a card and another reword it.
    ...e.cards.flatMap((c, i) => [
      `<g transform="translate(0 ${round(tops[i]!)})">`,
      `<desc>${escapeXml(c.paths.join(' '))}</desc>`,
      `<g id="card-${c.id}" role="group" aria-label="${escapeXml(cards[i]!.label)}">`,
      ...cards[i]!.lines,
      '</g>',
      '</g>',
    ]),
    ...signs.lines,
    ...footer.map((l, i) => text(LEFT, foot + 24 + LEAD * i, 'brick-text', l, PAPER.quiet)),
    ...motion(
      tops,
      cards.map((c) => c.pulses),
    ),
    '</svg>',
    '',
  ].join('\n');
  reasons.push(...figureDefects(svg, PORTRAIT).map((d) => `${file}: ${d}`));
  return svg;
}
