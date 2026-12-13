import type { Brick, Explanation, Model, Step, Zone } from './architecture-files.js';
import {
  COLOUR,
  LOOK,
  SIZE,
  badge,
  badgeLabel,
  escapeXml,
  line,
  rect,
  svgHead,
  text,
  textWidth,
  wrap,
} from './svg-kit.js';

// docs/diagrams/explain/<id>.svg: one question about how architect-os works, answered in numbered steps over lanes
// (journal §205). The left column says each step in our words and names the code it draws; the lanes on the right show
// who acts and where the step crosses a boundary. A step is one block of the image, placed from its own row; a mark of
// a brick on a step is one more block, placed from the step's row and the brick's place in its list, its word read
// from the brick file. Two pull requests that change two steps, or a step and a brick, merge.

export const EXPLANATION_CAP = 1600;
const WIDTH = 1400;
const LEFT = 24;
const RIGHT = 1376;
const NUMBER_X = LEFT;
const TEXT_X = 64;
const TEXT_ROOM = 520;
const MARK_X = 596;
const MARK_ROOM = 108;
const LANES_X = 716;
const ROW_H = 72;

const ZONE_WASH: Record<Zone, string> = {
  operator: COLOUR.clayWash,
  host: COLOUR.hostWash,
  sandbox: COLOUR.isolatedWash,
  github: COLOUR.githubWash,
  provider: COLOUR.providerWash,
  repository: COLOUR.wash,
};

const KIND: Record<Step['kind'], { stroke: string; dash: string; marker: string }> = {
  call: { stroke: COLOUR.ink, dash: '', marker: 'a' },
  return: { stroke: COLOUR.ink, dash: ' stroke-dasharray="5 4"', marker: 'a' },
  human: { stroke: COLOUR.clay, dash: '', marker: 'h' },
  refusal: { stroke: COLOUR.gap, dash: ' stroke-dasharray="2 3"', marker: 'r' },
  note: { stroke: COLOUR.ink, dash: '', marker: 'a' },
};

/** One explanation, from the model; the reasons a text does not fit go to `reasons`. */
export function explanationImage(e: Explanation, model: Model, reasons: string[]): string {
  const file = `explain/${e.id}.json`;
  const bricks = new Map<string, Brick>(model.bricks.map((b) => [b.id, b]));
  const fit = (content: string, role: keyof typeof SIZE, room: number, bold: boolean, where: string) => {
    const width = textWidth(content, SIZE[role], bold);
    if (width > room)
      reasons.push(`${file}: ${where} does not fit its room (${Math.ceil(width)} units, ${room} at most)`);
  };
  const lines: string[] = [];
  const title = `E${e.number} · ${e.title}`;
  fit(title, 'diagram-title', RIGHT - LEFT, true, 'the title');
  lines.push(text(LEFT, 44, 'diagram-title', title, { weight: true }));
  const question = wrap(e.question, RIGHT - LEFT, SIZE['section-title']);
  if (!question || question.length > 2) reasons.push(`${file}: the question does not fit its two lines`);
  (question ?? []).slice(0, 2).forEach((q, i) => lines.push(text(LEFT, 82 + i * 30, 'section-title', q)));
  // The legend: the marks, then the strokes.
  let x = LEFT;
  for (const status of ['ready', 'next', 'gap'] as const) {
    const drawn = badge(x, 118, status, LOOK[status].stroke, LOOK[status].wash);
    lines.push(...drawn.lines);
    x += drawn.width + 8;
  }
  const strokes: [Step['kind'], string][] = [
    ['call', 'a call'],
    ['return', 'an answer'],
    ['human', 'the operator acts'],
    ['refusal', 'a refusal'],
  ];
  x += 8;
  for (const [kind, label] of strokes) {
    const k = KIND[kind];
    lines.push(
      `<path d="M${x} 143 H${x + 40}" fill="none" stroke="${k.stroke}" stroke-width="1.5"${k.dash} marker-end="url(#${k.marker})"/>`,
    );
    lines.push(text(x + 48, 149, 'legend', label, { fill: COLOUR.muted }));
    x += 48 + Math.ceil(textWidth(label, SIZE.legend)) + 24;
  }
  lines.push(rect(x, 133, 22, 20, { rx: '4', fill: COLOUR.white, stroke: COLOUR.ink }));
  lines.push(text(x + 30, 149, 'legend', 'a step inside one lane', { fill: COLOUR.muted }));
  x += 30 + Math.ceil(textWidth('a step inside one lane', SIZE.legend));
  if (x > RIGHT) reasons.push(`${file}: the legend does not fit its line`);

  // The lanes.
  const laneTop = 172;
  const rowsTop = laneTop + 64;
  const bottom = rowsTop + e.rows * ROW_H;
  const laneW = (RIGHT - LANES_X) / Math.max(e.lanes.length, 1);
  const centre = new Map(e.lanes.map((l, i) => [l.id, LANES_X + i * laneW + laneW / 2]));
  e.lanes.forEach((l, i) => {
    const lx = LANES_X + i * laneW;
    lines.push(
      rect(lx + 2, laneTop, laneW - 4, bottom - laneTop, {
        rx: '6',
        fill: ZONE_WASH[l.zone],
        stroke: 'none',
      }),
    );
    const label = wrap(l.label, laneW - 12, SIZE['brick-name'], true);
    if (!label || label.length > 2)
      reasons.push(`${file}: the label of the lane ${l.id} does not fit its two lines`);
    (label ?? [])
      .slice(0, 2)
      .forEach((part, j) =>
        lines.push(
          text(lx + laneW / 2, laneTop + 26 + j * 24, 'brick-name', part, { weight: true, anchor: 'middle' }),
        ),
      );
    lines.push(
      `<path d="M${lx + laneW / 2} ${rowsTop - 6} V${bottom - 4}" fill="none" stroke="${COLOUR.line}" stroke-width="1" stroke-dasharray="2 4"/>`,
    );
  });
  for (let r = 1; r < e.rows; r += 1)
    lines.push(line(LEFT, rowsTop + r * ROW_H, RIGHT, rowsTop + r * ROW_H, COLOUR.wash));

  // The steps, each a block placed from its own row; then the marks of their bricks.
  const blocks: string[] = [];
  const marks: string[] = [];
  // Each row is opened by a line no step changes, so two steps added or removed in neighbouring rows still merge.
  const byRow = new Map(e.steps.map((s) => [s.row, s]));
  for (let row = 0; row < e.rows; row += 1) {
    blocks.push(`<!-- row ${row} -->`);
    // The two places of marks of a row are opened the same way, whether a step holds the row or not.
    const step = byRow.get(row);
    if (!step) {
      marks.push(`<!-- marks ${row} 0 -->`, `<!-- marks ${row} 1 -->`);
      continue;
    }
    const y0 = rowsTop + step.row * ROW_H;
    const out = [
      `<!-- step ${step.id} -->`,
      `<g id="step-${step.id}" role="group" aria-label="${escapeXml(`${step.row + 1}. ${step.text}`)}">`,
    ];
    out.push(
      text(NUMBER_X, y0 + 24, 'brick-name', String(step.row + 1), { weight: true, fill: COLOUR.muted }),
    );
    const words = wrap(step.text, TEXT_ROOM, SIZE['brick-text']);
    if (!words || words.length > 2)
      reasons.push(`${file}: the text of the step ${step.id} does not fit its two lines`);
    (words ?? []).slice(0, 2).forEach((w, j) => out.push(text(TEXT_X, y0 + 22 + j * 22, 'brick-text', w)));
    // The line names each file by its base name; the group's description holds every path whole.
    out.push(`<desc>${escapeXml(step.paths.join(' '))}</desc>`);
    const where = step.paths.map((p) => p.replace(/\/$/, '').split('/').pop()!).join(' · ');
    fit(where, 'legend', TEXT_ROOM, false, `the paths of the step ${step.id}`);
    out.push(text(TEXT_X, y0 + 64, 'legend', where, { fill: COLOUR.na }));
    const from = centre.get(step.lane);
    const to = centre.get(step.to);
    const ay = y0 + 34;
    if (from !== undefined && step.kind === 'note')
      out.push(rect(from - 34, ay - 12, 68, 24, { rx: '4', fill: COLOUR.white, stroke: COLOUR.ink }));
    else if (from !== undefined && to !== undefined) {
      const k = KIND[step.kind];
      const right = to > from;
      out.push(rect(from - 5, ay - 5, 10, 10, { rx: '5', fill: k.stroke, stroke: 'none' }));
      out.push(
        `<path d="M${from + (right ? 6 : -6)} ${ay} H${to + (right ? -4 : 4)}" fill="none" stroke="${k.stroke}" stroke-width="1.5"${k.dash} marker-end="url(#${k.marker})"/>`,
      );
    }
    out.push('</g>');
    blocks.push(...out);
    // Two places of marks a row, each opened by a line no brick changes, so a mark that comes or goes merges.
    [0, 1].forEach((k) => {
      marks.push(`<!-- marks ${row} ${k} -->`);
      const id = step.bricks[k];
      const brick = id === undefined ? undefined : bricks.get(id);
      if (!id || !brick) return;
      const label = badgeLabel(brick);
      if (textWidth(label, SIZE.badge, true) + 20 > MARK_ROOM)
        reasons.push(`${file}: the mark of ${id} on the step ${step.id} does not fit its room`);
      const look = LOOK[brick.status];
      marks.push(
        `<!-- marker ${step.id} ${id} -->`,
        `<g id="marker-${step.id}-${id}" role="group" aria-label="${escapeXml(`${brick.title} · ${label}`)}" data-status="${brick.status === 'n/a' ? 'na' : brick.status}">`,
        `<title>${escapeXml(`${brick.title} · ${label}`)}</title>`,
        ...badge(MARK_X, y0 - 6 + k * 30, label, look.stroke, look.wash).lines,
        '</g>',
      );
    });
  }
  let foot = bottom + 28;
  if (e.requiredChecks) {
    const required = `Required by ${e.requiredChecks.ruleset}: ${e.requiredChecks.checks.join(', ')}.`;
    fit(required, 'brick-text', RIGHT - LEFT, false, 'the required checks');
    lines.push(text(LEFT, foot, 'brick-text', required));
    foot += 26;
  }
  fit(e.footer, 'legend', RIGHT - LEFT, false, 'the footer');
  lines.push(text(LEFT, foot, 'legend', e.footer, { fill: COLOUR.muted }));
  const height = foot + 20;
  if (height > EXPLANATION_CAP)
    reasons.push(`${file}: the explanation is ${height} units tall, ${EXPLANATION_CAP} at most`);
  // The description is the question alone: each step says itself in its own group, so no line gathers two steps.
  return [...svgHead(WIDTH, height, title, e.question), ...lines, ...blocks, ...marks, '</svg>', ''].join(
    '\n',
  );
}
