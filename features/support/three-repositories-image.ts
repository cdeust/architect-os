import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findCredential } from '@architect-os/sandbox';
import { ArchitectureRefused, credentialShapes, loadSources, type Sources } from './architecture-files.js';
import { figureDefects } from './figure-check.js';
import { PAPER, PORTRAIT, measure, paperHead, round, say, type PaperRole, type Point } from './paper-kit.js';
import { escapeXml } from './svg-kit.js';
import {
  MODELS_FILE,
  TOGETHER_FILE,
  readTogether,
  type Station,
  type Together,
} from './three-repositories-file.js';

// docs/diagrams/three-repositories.svg: one request, from a sentence to main, through architect-os, Spec and Codebase
// (journal §409). It is the one picture the three repositories share: Spec and Codebase each hold this file byte for
// byte, checked by its digest, and draw none of their own. It is drawn for a phone: 720 units wide, in the scale
// PORTRAIT, one claim per station, one real example, what stops each station under it.
//
// Two signs have one meaning each. A dashed outline is what no run has proved yet, as in every view of this repository;
// a doubled one is a room nothing gets out of. A green seal is where the host checks the digest of Codebase again.
// The words come from three-repositories.json; figure-check.ts refuses the drawing when one of them touches another,
// meets a line or leaves its frame, so a longer word is refused by name instead of being drawn over its neighbour.

export const TOGETHER_IMAGE = join('docs', 'diagrams', 'three-repositories.svg');

const WIDTH = 720;
const LEFT = 32;
/** The axis of the host, on the left, and the cards of the stations at its right. */
const AXIS = 58;
const CARD = 122;
const CARD_W = 574;
const IN = CARD + 24;
const IN_W = CARD_W - 48;
const RIGHT = IN + IN_W;
const FIRST = 318;
const GAP = 30;
const WHITE = '#ffffff';
const MESH = { link: '#bdbba9', dot: '#9c9f86' };

type Pen = (...lines: string[]) => void;

const text = (
  x: number,
  y: number,
  role: PaperRole,
  content: string,
  fill: string,
  anchor?: 'middle' | 'end',
) => say(x, y, role, content, { fill, ...(anchor ? { anchor } : {}) }, PORTRAIT);
const width = (content: string, role: PaperRole) => measure(content, role, PORTRAIT) ?? 0;

interface Outline {
  stroke?: string;
  width?: number;
  dash?: string;
}
const box = (x: number, y: number, w: number, h: number, r: number, fill: string, o: Outline = {}) =>
  `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="${r}" fill="${fill}"` +
  (o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.width ?? 1.5}"` : '') +
  (o.dash ? ` stroke-dasharray="${o.dash}"` : '') +
  '/>';
const disc = (x: number, y: number, r: number, fill: string, stroke?: string, w = 3) =>
  `<circle cx="${round(x)}" cy="${round(y)}" r="${r}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${w}"` : ''}/>`;
const line = (d: string, stroke: string, w = 3) =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;

/** The path of straight segments through `points`. */
const through = (...points: Point[]) =>
  points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x)} ${round(y)}`).join('');

/** An arrow across, from `x1` to `x2`. */
const arrow = (x1: number, x2: number, y: number, ink: string): string[] => {
  const d = x2 > x1 ? 1 : -1;
  return [
    line(through([x1, y], [x2 - 2 * d, y]), ink),
    line(through([x2 - 11 * d, y - 9], [x2, y], [x2 - 11 * d, y + 9]), ink),
  ];
};
const tick = (x: number, y: number, ink: string, w = 3) =>
  line(through([x - 6, y], [x - 2, y + 5], [x + 6, y - 5]), ink, w);
const seal = (x: number, y: number) => [disc(x, y, 15, PAPER.ready, PAPER.sheet), tick(x, y, WHITE)];
const person = (x: number, y: number, s: number, ink: string) => [
  disc(x, y - 8 * s, 8 * s, ink),
  shape(
    `M${round(x - 14 * s)} ${round(y + 15 * s)}C${round(x - 14 * s)} ${round(y - 2 * s)} ${round(x + 14 * s)} ${round(y - 2 * s)} ${round(x + 14 * s)} ${round(y + 15 * s)}Z`,
    ink,
  ),
];

/** The strip under a station: what stops it. */
function stops(y: number, what: string): string[] {
  const [x, m] = [IN + 24, y + 22];
  return [
    box(IN, y, IN_W, 44, 10, PAPER.gapWash),
    shape(
      `${through([x - 5, m - 12], [x + 5, m - 12], [x + 12, m - 5], [x + 12, m + 5], [x + 5, m + 12], [x - 5, m + 12], [x - 12, m + 5], [x - 12, m - 5])}Z`,
      PAPER.gap,
    ),
    line(through([x - 5, m], [x + 5, m]), WHITE),
    text(IN + 48, y + 29, 'legend', 'Stops if', PAPER.gap),
    text(IN + 56 + width('Stops if', 'legend'), y + 29, 'brick-text', what, PAPER.text),
  ];
}

/** What a card shows between its title and its strip, from `y`, the top of the card. */
interface Body {
  height: number;
  ink: string;
  sheet: string;
  /** The station answers the host: a second arrow goes back to the axis. */
  answers?: true;
  /** The host checks the digest of Codebase before this station. */
  sealed?: true;
  /** No run has proved this station: its outline is dashed, and a badge says so. */
  unproved?: true;
  draw(y: number, pen: Pen): void;
}

function card(y: number, number: number, id: string, s: Station, b: Body): string[] {
  const foot = y + b.height;
  const lines = [
    `<g id="${id}" role="img" aria-label="${escapeXml(`${number}. ${s.title}. Stops if ${s.stop}.`)}">`,
    box(CARD + 3, y + 7, CARD_W, b.height, 22, PAPER.shadow),
    box(
      CARD,
      y,
      CARD_W,
      b.height,
      22,
      b.sheet,
      b.unproved ? { stroke: b.ink, width: 2, dash: '10 8' } : { stroke: PAPER.hair },
    ),
    disc(AXIS, y + 44, 25, PAPER.sheet, b.ink, 3.5),
    text(AXIS, y + 52, 'brick-name', String(number), b.ink, 'middle'),
    ...arrow(AXIS + 30, CARD - 5, y + 44, b.ink),
    ...(b.answers ? arrow(CARD - 5, AXIS + 20, foot - 40, b.ink) : []),
    ...(b.sealed ? seal(AXIS, y + 92) : []),
    text(IN + 2, y + 42, 'badge', s.tag, b.ink),
    ...(b.unproved ? [text(RIGHT, y + 42, 'badge', 'next', PAPER.next, 'end')] : []),
    text(IN + 2, y + 84, 'section-title', s.title, PAPER.title),
  ];
  b.draw(y, (...more) => lines.push(...more));
  return [...lines, ...stops(foot - 58, s.stop), '</g>'];
}

const intentBody = (s: Together['intent']): Body => ({
  height: 272,
  ink: PAPER.accentInk,
  sheet: PAPER.sheet,
  draw(y, pen) {
    s.lines.forEach((l, i) => {
      const at = y + 122 + 34 * i;
      const x = IN + width(`${l.text} `, 'label');
      pen(text(IN, at, 'label', l.text, PAPER.text));
      if (l.cited === undefined) return;
      pen(box(x - 5, at - 21, width(l.cited, 'badge') + 10, 29, 6, PAPER.accentWash));
      pen(text(x, at, 'badge', l.cited, PAPER.accentInk));
    });
  },
});

/** Numbers from 0 to 1, the same for the same seed on every machine: integers alone (Park and Miller, 1988). */
function sequence(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

const apart = (a: Point, b: Point) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** The dots of the graph around the two it finds, none nearer than a hand to another, and a link from each to its two nearest. */
function mesh(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  dots: number,
  found: readonly Point[],
) {
  const next = sequence(seed);
  const points: Point[] = [];
  for (let tries = 0; points.length < dots && tries < 100 * dots; tries += 1) {
    const p: Point = [Math.round(x + 12 + next() * (w - 24)), Math.round(y + 12 + next() * (h - 24))];
    if (points.every((q) => apart(p, q) > 250) && found.every((q) => apart(p, q) > 650)) points.push(p);
  }
  const all = [...points, ...found];
  const links = new Map<string, string>();
  all.forEach((p, i) => {
    const near = all.map((q, j) => [apart(p, q), j] as const).filter(([, j]) => j !== i);
    near.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, j] of near.slice(0, i < points.length ? 2 : 3)) {
      const [a, b] = [Math.min(i, j), Math.max(i, j)];
      links.set(`${a} ${b}`, through(all[a]!, all[b]!));
    }
  });
  return { points, links: [...links.values()] };
}

const GRAPH_H = 150;
/** Where the two names it finds stand in the graph, from its top left. */
const foundAt = (y: number): Point[] => [
  [IN + 150, y + 154],
  [IN + 400, y + 198],
];

const codebaseBody = (s: Together['codebase']): Body => ({
  height: 560,
  ink: PAPER.repository,
  sheet: PAPER.sheet,
  answers: true,
  draw(y, pen) {
    const found = foundAt(y);
    const { points, links } = mesh(IN, y + 102, IN_W, GRAPH_H, s.graph.seed, s.graph.dots, found);
    pen(box(IN, y + 102, IN_W, GRAPH_H, 12, PAPER.repositoryWash), line(links.join(''), MESH.link, 1.4));
    pen(...points.map(([px, py]) => disc(px, py, 3.6, MESH.dot)));
    pen(...found.map(([px, py]) => disc(px, py, 12, PAPER.accent, PAPER.sheet)));
    pen(text(IN, y + 280, 'brick-text', s.graph.caption, PAPER.quiet));
    let at = y + 318;
    const row = (from: string, content: string, role: PaperRole, ink: string) =>
      pen(
        text(IN, at, 'brick-text', from, PAPER.text),
        ...arrow(IN + 176, IN + 214, at - 7, PAPER.repository),
        text(IN + 228, at, role, content, ink),
      );
    for (const f of s.finds) {
      row(f.from, f.name, 'badge', PAPER.accentInk);
      pen(text(IN + 228, at + 25, 'label', f.file, PAPER.quiet));
      at += 60;
    }
    row(s.unclear.from, s.unclear.answer, 'label', PAPER.quiet);
    pen(...seal(IN + 15, y + 474));
    pen(text(IN + 42, y + 481, 'legend', s.seal.text, PAPER.title));
    pen(text(RIGHT, y + 481, 'badge', s.seal.digest, PAPER.ready, 'end'));
  },
});

const specBody = (s: Together['spec']): Body => ({
  height: 552,
  ink: PAPER.provider,
  sheet: PAPER.sheet,
  answers: true,
  sealed: true,
  draw(y, pen) {
    const top = y + 106;
    const [host, models] = [IN + 198, IN + 368];
    pen(box(IN, top, 118, 164, 14, PAPER.providerWash, { stroke: PAPER.provider, width: 2 }));
    pen(text(IN + 59, top + 90, 'brick-name', 'Spec', PAPER.provider, 'middle'));
    pen(box(host, top, 92, 164, 14, PAPER.groundDeep, { stroke: PAPER.quiet, width: 2 }));
    pen(text(host + 46, top + 90, 'brick-name', 'host', PAPER.quiet, 'middle'));
    pen(box(models, top, IN_W - 368, 164, 14, WHITE, { stroke: PAPER.hair, width: 2 }));
    s.models.forEach((m, i) => {
      pen(text(models + 14, top + 27 + 49 * i, 'legend', m.name, PAPER.title));
      pen(text(models + 14, top + 51 + 49 * i, 'brick-text', m.does, PAPER.quiet));
    });
    for (const [x1, x2] of [
      [IN + 122, host - 4],
      [host + 96, models - 4],
    ] as const)
      pen(...arrow(x1, x2, top + 50, PAPER.provider), ...arrow(x2, x1, top + 104, PAPER.provider));
    pen(text(IN + 158, top + 31, 'legend', s.ask, PAPER.provider, 'middle'));
    pen(text(IN + 158, top + 134, 'legend', s.reply, PAPER.provider, 'middle'));
    pen(text(host + 131, top + 31, 'legend', s.calls, PAPER.provider, 'middle'));
    s.pages.forEach((p, i) => {
      const [x, page] = [IN + 274 * i, y + 292];
      pen(box(x + 3, page + 5, IN_W - 274, 146, 10, PAPER.shadow));
      pen(box(x, page, IN_W - 274, 146, 10, WHITE, { stroke: PAPER.hair }));
      pen(text(x + 18, page + 34, 'brick-name', p.name, PAPER.title));
      p.lines.forEach((l, k) => {
        pen(disc(x + 23, page + 57 + 31 * k, 4.5, PAPER.provider));
        pen(text(x + 38, page + 64 + 31 * k, 'brick-text', l, PAPER.text));
      });
    });
    pen(text(IN, y + 471, 'brick-text', s.note, PAPER.quiet));
  },
});

/** A page with its corner folded. */
const page = (x: number, y: number, ink: string) => [
  `<path d="${through([x, y], [x + 23, y], [x + 34, y + 11], [x + 34, y + 42], [x, y + 42])}Z" fill="${WHITE}" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>`,
  line(
    `${through([x + 8, y + 20], [x + 26, y + 20])}${through([x + 8, y + 29], [x + 22, y + 29])}`,
    PAPER.rule,
  ),
];

const approveBody = (s: Together['approve']): Body => ({
  height: 306,
  ink: PAPER.accentInk,
  sheet: PAPER.sheet,
  draw(y, pen) {
    let x = IN;
    for (const m of s.merges) {
      const w = Math.max(42 * m.files.length + 61, 126);
      pen(box(x, y + 102, w, 90, 12, PAPER.accentWash));
      pen(...m.files.flatMap((_, k) => page(x + 14 + 42 * k, y + 112, PAPER.accentInk)));
      pen(tick(x + 20, y + 177, PAPER.accentInk), text(x + 36, y + 184, 'legend', m.name, PAPER.accentInk));
      x += w + 13;
    }
    pen(text(IN, y + 224, 'brick-text', s.next, PAPER.text));
  },
});

const ROOM = { w: 148, h: 162, gap: 41 };

const buildBody = (s: Together['build']): Body => ({
  height: 448,
  ink: PAPER.isolated,
  sheet: PAPER.isolatedSheet,
  sealed: true,
  draw(y, pen) {
    const top = y + 104;
    s.rooms.forEach((room, i) => {
      const x = IN + i * (ROOM.w + ROOM.gap);
      const mid = x + ROOM.w / 2;
      pen(box(x, top, ROOM.w, ROOM.h, 16, PAPER.isolatedWash, { stroke: PAPER.isolated, width: 3 }));
      pen(box(x + 6, top + 6, ROOM.w - 12, ROOM.h - 12, 11, PAPER.isolatedWash, { stroke: PAPER.isolated }));
      pen(text(mid, top + 38, 'brick-name', room.name, PAPER.title, 'middle'));
      room.lines.forEach((l, k) => pen(text(mid, top + 67 + 24 * k, 'brick-text', l, PAPER.text, 'middle')));
      pen(box(x + 14, top + 108, ROOM.w - 28, 36, 18, WHITE, { stroke: PAPER.hair }));
      pen(text(mid, top + 133, 'legend', room.holds, PAPER.isolated, 'middle'));
      if (i > 0) pen(...arrow(x - ROOM.gap + 8, x - 8, top + 81, PAPER.isolated));
    });
    // The way back of a refused build, from the reviewer to the builder, its label in a break of the line.
    const [first, last] = [IN + ROOM.w / 2, RIGHT - ROOM.w / 2];
    const [back, half] = [top + 194, width(s.back, 'legend') / 2 + 14];
    const mid = (first + last) / 2;
    pen(line(through([last, top + 172], [last, back], [mid + half, back]), PAPER.accent));
    pen(line(through([mid - half, back], [first, back], [first, top + 172]), PAPER.accent));
    pen(line(through([first - 9, top + 181], [first, top + 170], [first + 9, top + 181]), PAPER.accent));
    pen(text(mid, back + 7, 'legend', s.back, PAPER.accentInk, 'middle'));
    pen(text(IN, back + 46, 'legend', s.key, PAPER.title));
    pen(text(IN, back + 73, 'brick-text', s.hosted, PAPER.text));
    // The key, beside the axis of the host.
    pen(
      `<circle cx="${AXIS}" cy="${y + 176}" r="10" fill="none" stroke="${PAPER.accentInk}" stroke-width="4"/>`,
    );
    const teeth = [
      through([AXIS, y + 186], [AXIS, y + 214]),
      through([AXIS, y + 212], [AXIS + 9, y + 212]),
      through([AXIS, y + 202], [AXIS + 7, y + 202]),
    ];
    pen(line(teeth.join(''), PAPER.accentInk, 4));
  },
});

const githubBody = (s: Together['github']): Body => ({
  height: 316,
  ink: PAPER.github,
  sheet: PAPER.githubSheet,
  sealed: true,
  unproved: true,
  draw(y, pen) {
    const m = y + 134;
    const last = s.steps.length - 1;
    const at = (i: number) => IN + 36 + (i * (IN_W - 72)) / last;
    s.steps.forEach((step, i) => {
      const x = at(i);
      if (i > 0) pen(line(through([at(i - 1) + 23, m], [x - 23, m]), PAPER.github));
      pen(disc(x, m, 19, i === last ? PAPER.github : PAPER.sheet, PAPER.github));
      if (step.person) pen(...person(x, m, 0.65, PAPER.accentInk));
      else if (i === last) pen(tick(x, m, WHITE, 3.5));
      else pen(disc(x, m, 5, PAPER.github));
      pen(text(x, m + 46, 'legend', step.name, PAPER.title, 'middle'));
      if (step.under !== undefined) pen(text(x, m + 69, 'brick-text', step.under, PAPER.text, 'middle'));
    });
    pen(text(IN, y + 238, 'legend', s.limit, PAPER.github));
  },
});

/** The request that goes down the axis and into each station, and the two names found, that ring one after the other. */
function motion(tops: readonly number[]): string[] {
  const way = `M${AXIS} ${tops[0]}${tops.map((y) => `V${y + 44}H${CARD}H${AXIS}`).join('')}`;
  const loop = (attributes: string, dur: number) =>
    `<animate ${attributes} calcMode="linear" dur="${dur}s" repeatCount="indefinite"/>`;
  const rings = foundAt(tops[1]!).map(([x, y], i) => {
    const times = i === 0 ? '0;0.5;1' : '0;0.4;0.9;1';
    const [r, o] = i === 0 ? ['12;28;28', '1;0;0'] : ['12;12;28;28', '0;1;0;0'];
    return `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="${PAPER.accent}" stroke-width="3" opacity="0">${loop(`attributeName="r" values="${r}" keyTimes="${times}"`, 3)}${loop(`attributeName="opacity" values="${o}" keyTimes="${times}"`, 3)}</circle>`;
  });
  return [
    '<g class="motion">',
    ...rings,
    `<g><circle cx="0" cy="0" r="9" fill="${PAPER.accent}" stroke="${PAPER.sheet}" stroke-width="3" opacity="0">${loop('attributeName="opacity" values="0;1;1;0" keyTimes="0;0.03;0.97;1"', 20)}</circle><animateMotion path="${way}" calcMode="linear" dur="20s" repeatCount="indefinite"/></g>`,
    '</g>',
  ];
}

/** The view, from its words. */
export function togetherImage(t: Together): string {
  const stations: [string, Station, Body][] = [
    ['intent', t.intent, intentBody(t.intent)],
    ['codebase', t.codebase, codebaseBody(t.codebase)],
    ['spec', t.spec, specBody(t.spec)],
    ['approve', t.approve, approveBody(t.approve)],
    ['build', t.build, buildBody(t.build)],
    ['github', t.github, githubBody(t.github)],
  ];
  const tops: number[] = [];
  let foot = FIRST;
  for (const [, , body] of stations) {
    tops.push(foot);
    foot += body.height + GAP;
  }
  const rail = (between: number) =>
    say(
      AXIS + 7,
      tops[between]! + (between === 1 ? 250 : 330),
      'badge',
      t.rail,
      { fill: PAPER.quiet, anchor: 'middle', upward: true },
      PORTRAIT,
    );
  // The rail stops under the number of the last station, whose disc hides its end.
  const end = tops.at(-1)! + 30;
  const height = foot + 176;
  return [
    ...paperHead(WIDTH, height, t.title.join(' '), t.desc, {}, PORTRAIT),
    text(LEFT, 52, 'label', t.kicker, PAPER.quiet),
    ...t.title.map((l, i) => text(LEFT, 112 + 56 * i, 'diagram-title', l, PAPER.title)),
    line(`M${LEFT} 194H170`, PAPER.accent),
    disc(178, 194, 4.5, PAPER.accent),
    ...t.lead.map((l, i) => text(LEFT, 236 + 30 * i, 'brick-text', l, PAPER.text)),
    box(AXIS - 19, FIRST - 14, 38, end - FIRST + 14, 19, PAPER.groundDeep),
    rail(1),
    rail(2),
    ...stations.flatMap(([id, station, body], i) => card(tops[i]!, i + 1, id, station, body)),
    ...seal(48, foot + 9),
    text(74, foot + 16, 'legend', t.seal, PAPER.title),
    ...t.example.map((l, i) => text(LEFT, foot + 58 + 28 * i, 'brick-text', l, PAPER.quiet)),
    ...motion(tops),
    '</svg>',
    '',
  ].join('\n');
}

/** The view from the sources of the views and the two files, parsed; refused, with every reason, when one is broken. */
export function togetherView(sources: Sources, file: unknown, models: unknown): string {
  const reasons: string[] = [];
  const together = readTogether(file, models, reasons);
  const svg = reasons.length > 0 ? '' : togetherImage(together);
  if (svg !== '') reasons.push(...figureDefects(svg, PORTRAIT).map((d) => `${TOGETHER_IMAGE}: ${d}`));
  const shapes = credentialShapes(sources, reasons);
  for (const [, content] of svg.matchAll(/>([^<>]+)</g)) {
    const held = findCredential(content!, shapes);
    if (held !== undefined)
      reasons.push(`${TOGETHER_IMAGE}: a text holds the shape of a credential, ${held}`);
  }
  if (reasons.length > 0) throw new ArchitectureRefused([...new Set(reasons)].sort());
  return svg;
}

/** A JSON file under `root`, parsed, or its text when it is not JSON (refused by the schema). */
function loadJson(root: string, path: string): unknown {
  const raw = readFileSync(join(root, path), 'utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export const loadTogether = (root: string) => ({
  file: loadJson(root, TOGETHER_FILE),
  models: loadJson(root, MODELS_FILE),
});

/** What `npm run diagram:architecture` does for this view, under `root`: writes it only if it differs, and says so. */
export function writeTogetherImage(root: string): string[] {
  const { file, models } = loadTogether(root);
  const next = togetherView(loadSources(root), file, models);
  const path = join(root, TOGETHER_IMAGE);
  let current: string | undefined;
  try {
    current = readFileSync(path, 'utf8');
  } catch {
    current = undefined;
  }
  if (next === current) return [];
  writeFileSync(path, next);
  return [TOGETHER_IMAGE];
}
