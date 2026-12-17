import { practiceWords, type Anchor, type Brick, type Model } from './architecture-files.js';
import {
  PAPER,
  PAPER_LOOK,
  measure,
  paperHead,
  say,
  sheet,
  sheetPath,
  square,
  wrapRole,
  type PaperRole,
} from './paper-kit.js';
import { STATUSES, badgeLabel, escapeXml } from './svg-kit.js';

// docs/diagrams/architecture.svg, the catalogue: every brick of architect-os, on the stations of our loop and three
// bands (journal §205), drawn in the paper look of the maquette « Catalogue » the owner chose (journals §258 and §270).
// Each anchor of frame.json is one chapter: its number in a ring, its name, then its commands (scripts of
// package.json), the paths that hold it and the practices of the playbook it realises, by name and page. Each brick
// file is one sheet of paper in its chapter, placed from its own (anchor, slot) alone, so two pull requests that change
// two different bricks change two different blocks; the capacity of each chapter is fixed in frame.json, so the height
// of the image moves only when frame.json does. The maquette stacks sheets of the height their text needs in the
// shortest column: a brick would then move its neighbours, and two pull requests would conflict or merge into a wrong
// image. Here every place keeps the height of the longest text a slot admits.

const W = 1600;
const LEFT = 64;
const RIGHT = W - LEFT;
const SLOT_W = 470;
const SLOT_H = 186;
const SLOT_GAP_X = 22;
const SLOT_GAP_Y = 22;
const SLOT_PAD = 24;
const SLOT_ROOM = SLOT_W - 2 * SLOT_PAD;
const COLUMNS = 3;
/** From the top of a chapter to the top of its first row of places: its ring and name, then a line per fact it holds. */
const CHAPTER_HEAD = 128;
const FACT_LINE = 22;
const CHAPTER_GAP = 64;
const RING_X = LEFT + 30;
const NAME_X = LEFT + 78;
const FACT_X = LEFT + 106;
const LEAD_ROOM = 1100;
/** The corners of a sheet, by its slot: each sheet its own, as the maquette cuts them, from its place alone. */
const CORNERS = [
  [24, 10, 24, 10],
  [10, 24, 10, 20],
  [20, 10, 26, 10],
  [12, 22, 12, 26],
] as const;

/** The facts a chapter states under its name, each on a line of its own: what is empty in frame.json is not drawn. */
function factsOf(anchor: Anchor): { label: string; value: string; fill: string; what: string }[] {
  return [
    {
      label: 'COMMANDS',
      value: anchor.commands.map((c) => `npm run ${c}`).join(' · '),
      fill: PAPER.accentInk,
      what: 'commands',
    },
    { label: 'HELD BY', value: anchor.owners.join(' · '), fill: PAPER.text, what: 'owners' },
    {
      label: 'PLAYBOOK',
      value: anchor.practices.map(practiceWords).join(' · '),
      fill: PAPER.text,
      what: 'practices',
    },
  ].filter((fact) => fact.value !== '');
}

/** The head of a chapter: frame.json alone sets it, never a brick. */
function headOf(anchor: Anchor): number {
  return CHAPTER_HEAD + factsOf(anchor).length * FACT_LINE;
}

function chapterHeight(anchor: Anchor): number {
  return headOf(anchor) + anchor.rows * SLOT_H + (anchor.rows - 1) * SLOT_GAP_Y;
}

/** The checks of a text against its room: a text the measure cannot hold is refused by name, never dropped. */
function fitter(reasons: string[]) {
  return (content: string, role: PaperRole, room: number, where: string): void => {
    const width = measure(content, role);
    if (width === undefined) reasons.push(`${where} holds a character the measure of its font does not hold`);
    else if (width > room)
      reasons.push(`${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`);
  };
}

/** Whether a text that wraps holds a word with a character the measure of its font lacks. */
const unmeasured = (content: string, role: PaperRole) =>
  content.split(/\s+/).some((word) => word !== '' && measure(word, role) === undefined);

/** The lines of a slot's title and text, or the reason they do not fit. */
function slotText(
  title: string,
  body: string,
  practice: string,
): { title: string[]; body: string[] } | string {
  if (unmeasured(title, 'brick-name'))
    return 'the title holds a character the measure of its font does not hold';
  const titleLines = wrapRole(title, SLOT_ROOM, 'brick-name');
  if (!titleLines || titleLines.length > 2) return 'the title does not fit its two lines';
  if (unmeasured(body, 'brick-text'))
    return 'the text holds a character the measure of its font does not hold';
  const bodyLines = wrapRole(body, SLOT_ROOM, 'brick-text');
  const room = titleLines.length === 1 ? 4 : 3;
  if (!bodyLines || bodyLines.length > room) return `the text does not fit its ${room} lines`;
  const width = measure(practice, 'label');
  if (width === undefined) return 'the practice holds a character the measure of its font does not hold';
  if (width > SLOT_ROOM) return 'the practice does not fit its line';
  return { title: titleLines, body: bodyLines };
}

interface Face {
  /** The fill of the sheet, or undefined for the dashed outline of a brick still to build. */
  fill: string | undefined;
  marks: string[];
}

/** One sheet: its paper, the marks along its top, the components at its right, its title, its text, its practice. */
function slotLines(
  x: number,
  y: number,
  slot: number,
  face: Face,
  owner: string,
  lines: { title: string[]; body: string[] },
  practice: string,
): string[] {
  const corners = CORNERS[slot % CORNERS.length]!;
  const out =
    face.fill === undefined
      ? [
          `<path d="${sheetPath(x, y, SLOT_W, SLOT_H, corners)}" fill="none" stroke="${PAPER_LOOK.next.stroke}" stroke-width="1.3" stroke-dasharray="4 4"/>`,
        ]
      : sheet(x, y, SLOT_W, SLOT_H, corners, face.fill);
  out.push(...face.marks);
  if (owner !== '')
    out.push(say(x + SLOT_W - SLOT_PAD, y + 32, 'label', owner, { fill: PAPER.quiet, anchor: 'end' }));
  let baseline = y + 62;
  for (const l of lines.title) {
    out.push(say(x + SLOT_PAD, baseline, 'brick-name', l));
    baseline += 22;
  }
  baseline += 4;
  for (const l of lines.body) {
    out.push(say(x + SLOT_PAD, baseline, 'brick-text', l, { fill: PAPER.text }));
    baseline += 20;
  }
  out.push(say(x + SLOT_PAD, y + SLOT_H - 18, 'label', practice, { fill: PAPER.quiet }));
  return out;
}

function slotOrigin(tops: Map<string, number>, anchor: string, slot: number): { x: number; y: number } {
  const top = tops.get(anchor)!;
  const column = slot % COLUMNS;
  const row = Math.floor(slot / COLUMNS);
  return { x: LEFT + column * (SLOT_W + SLOT_GAP_X), y: top + row * (SLOT_H + SLOT_GAP_Y) };
}

/** The badge of a brick that holds more than the practice it cites; ▲ is measured in the monospace stack alone. */
const BEYOND = '▲ beyond';

/** The fill of the sheet of each mark: paper, the wash of a gap, the grey of n/a; a brick still to build has none. */
const SHEET_FILL: Record<Brick['status'], string | undefined> = {
  ready: PAPER.sheet,
  next: undefined,
  gap: PAPER.gapWash,
  'n/a': PAPER.chip,
};

function brickBlock(brick: Brick, model: Model, tops: Map<string, number>, reasons: string[]): string[] {
  const file = `bricks/${brick.id}.json`;
  const out: string[] = [];
  const attributes = [
    `id="brick-${brick.id}"`,
    'role="group"',
    `aria-label="${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}"`,
    `data-status="${brick.status === 'n/a' ? 'na' : brick.status}"`,
    brick.components.length > 0 ? `data-components="${brick.components.join(' ')}"` : '',
  ].filter((a) => a !== '');
  out.push(`<g ${attributes.join(' ')}>`);
  out.push(`<title>${escapeXml(`${brick.title} · ${badgeLabel(brick)}`)}</title>`);
  const reason = brick.status === 'n/a' ? ` Not applicable: ${brick.reason}` : '';
  out.push(`<desc>${escapeXml(brick.text + reason)}</desc>`);
  const owner = brick.components.join(' ');
  const word = badgeLabel(brick);
  // A status and a gap id are ASCII (an id is [A-Z][A-Za-z0-9-]*, architecture-files.ts): the measure holds the word.
  const wordWidth = Math.ceil(measure(word, 'badge')!);
  const marksWidth = 18 + wordWidth + (brick.beyond ? 16 + Math.ceil(measure(BEYOND, 'badge')!) : 0);
  // A component is a path of the tree in lower-case ASCII (COMPONENT, architecture-files.ts): the measure holds it.
  if (marksWidth + (owner === '' ? 0 : 16 + measure(owner, 'label')!) > SLOT_ROOM)
    reasons.push(`${file}: the components do not fit beside the badges`);
  const body = brick.status === 'n/a' ? `${brick.text} Not applicable: ${brick.reason}` : brick.text;
  const practice = `Playbook: ${practiceWords(brick.practice)}`;
  const lines = slotText(brick.title, body, practice);
  if (typeof lines === 'string') reasons.push(`${file}: ${lines}`);
  else {
    const { x, y } = slotOrigin(tops, brick.anchor, brick.slot);
    const marks = [
      square(x + SLOT_PAD, y + 21, brick.status),
      say(x + SLOT_PAD + 18, y + 32, 'badge', word, { fill: PAPER_LOOK[brick.status].word }),
    ];
    if (brick.beyond) {
      const at = x + SLOT_PAD + 18 + wordWidth + 16;
      marks.push(say(at, y + 32, 'badge', BEYOND, { fill: PAPER.accentInk }));
    }
    out.push(
      ...slotLines(x, y, brick.slot, { fill: SHEET_FILL[brick.status], marks }, owner, lines, practice),
    );
  }
  const ledger = model.frame.anchors.find((a) => a.kind === 'ledger');
  if (brick.beyond && ledger) {
    const said = `Playbook: ${practiceWords(brick.beyond.playbook)}`;
    const ledgerLines = slotText(brick.title, `architect-os: ${brick.beyond.ours}.`, said);
    if (typeof ledgerLines === 'string') reasons.push(`${file}: in the ledger, ${ledgerLines}`);
    else {
      const { x, y } = slotOrigin(tops, ledger.id, brick.beyond.slot);
      const marks = [say(x + SLOT_PAD, y + 32, 'badge', BEYOND, { fill: PAPER.accentInk })];
      out.push(
        ...slotLines(x, y, brick.beyond.slot, { fill: PAPER.accentWash, marks }, '', ledgerLines, said),
      );
    }
  }
  out.push('</g>');
  return out;
}

/** The catalogue, from the model; the reasons a text does not fit go to `reasons`. */
export function catalogueImage(model: Model, reasons: string[]): string {
  const { frame } = model;
  const fit = fitter(reasons);
  const lines: string[] = [];
  const tops = new Map<string, number>();

  // The lockup: the kicker, the title, the accent rule, the subtitle.
  lines.push(say(LEFT, 70, 'label', 'ARCHITECT-OS · THE CATALOGUE', { fill: PAPER.quiet }));
  fit(frame.title, 'diagram-title', RIGHT - LEFT, 'frame.json: the title');
  lines.push(say(LEFT, 124, 'diagram-title', frame.title));
  lines.push(
    `<path d="M${LEFT} 146H180" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
    `<circle cx="186" cy="146" r="3" fill="${PAPER.accent}"/>`,
  );
  let lead: string[] = [];
  if (unmeasured(frame.subtitle, 'brick-text'))
    reasons.push('frame.json: the subtitle holds a character the measure of its font does not hold');
  else {
    const wrapped = wrapRole(frame.subtitle, LEAD_ROOM, 'brick-text');
    if (!wrapped || wrapped.length > 2) reasons.push('frame.json: the subtitle does not fit its two lines');
    else lead = wrapped;
  }
  lead.forEach((l, i) => lines.push(say(LEFT, 180 + i * 24, 'brick-text', l, { fill: PAPER.text })));

  // The legend: each mark, its square, its word and what it means; then ▲ beyond on a line of its own.
  let y = 180 + 24 * Math.max(lead.length - 1, 0) + 56;
  let x = LEFT;
  for (const status of STATUSES) {
    lines.push(square(x, y - 11, status));
    lines.push(say(x + 18, y, 'badge', status, { fill: PAPER_LOOK[status].word }));
    x += 18 + Math.ceil(measure(status, 'badge')!) + 10;
    const meaning = frame.legend[status];
    lines.push(say(x, y, 'legend', meaning, { fill: PAPER.quiet }));
    const width = measure(meaning, 'legend');
    if (width === undefined)
      reasons.push(`frame.json: legend.${status} holds a character the measure of its font does not hold`);
    x += Math.ceil(width ?? 0) + 32;
  }
  if (x - 32 > RIGHT) reasons.push('frame.json: the legend does not fit its line');
  y += 30;
  lines.push(say(LEFT, y, 'badge', BEYOND, { fill: PAPER.accentInk }));
  const beyondX = LEFT + Math.ceil(measure(BEYOND, 'badge')!) + 10;
  fit(frame.legend.beyond, 'legend', RIGHT - beyondX, 'frame.json: legend.beyond');
  lines.push(say(beyondX, y, 'legend', frame.legend.beyond, { fill: PAPER.quiet }));

  // The chapters: one per anchor, in the order of frame.json, each as high as its rows of places.
  y += 64;
  for (const anchor of frame.anchors) {
    lines.push(`<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${PAPER.rule}"/>`);
    const top = y + 36;
    const ink = anchor.kind === 'ledger' ? PAPER.accentInk : PAPER.host;
    lines.push(
      `<circle cx="${RING_X}" cy="${top + 22}" r="28" fill="${PAPER.sheet}" stroke="${ink}" stroke-width="2.4"/>`,
    );
    lines.push(
      say(RING_X, top + 30, 'section-title', String(anchor.number), { fill: ink, anchor: 'middle' }),
    );
    fit(anchor.name, 'section-title', RIGHT - NAME_X, `frame.json: the name of ${anchor.id}`);
    lines.push(say(NAME_X, top + 31, 'section-title', anchor.name));
    factsOf(anchor).forEach(({ label, value, fill, what }, i) => {
      fit(value, 'label', RIGHT - FACT_X, `frame.json: the ${what} of ${anchor.id}`);
      lines.push(say(LEFT, top + 80 + i * FACT_LINE, 'label', label, { fill: PAPER.quiet }));
      lines.push(say(FACT_X, top + 80 + i * FACT_LINE, 'label', value, { fill }));
    });
    tops.set(anchor.id, y + headOf(anchor));
    y += chapterHeight(anchor) + CHAPTER_GAP;
  }
  lines.push(`<line x1="${LEFT}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${PAPER.rule}"/>`);
  fit(frame.footer, 'legend', RIGHT - LEFT, 'frame.json: the footer');
  lines.push(say(LEFT, y + 36, 'legend', frame.footer, { fill: PAPER.quiet }));
  const height = y + 64;
  // Each slot of each chapter is opened by a line no brick changes: a brick that comes or goes changes the lines of
  // its own slot alone, so two pull requests that add or remove two neighbouring bricks still merge.
  const blocks: string[] = [];
  for (const anchor of frame.anchors.filter((a) => a.kind !== 'ledger'))
    for (let slot = 0; slot < anchor.rows * COLUMNS; slot += 1) {
      blocks.push(`<!-- place ${anchor.id} ${slot} -->`);
      for (const brick of model.bricks.filter((b) => b.anchor === anchor.id && b.slot === slot)) {
        blocks.push(`<!-- brick ${brick.id} -->`);
        blocks.push(...brickBlock(brick, model, tops, reasons));
      }
    }
  return [...paperHead(W, height, frame.title, frame.desc), ...lines, ...blocks, '</svg>', ''].join('\n');
}
