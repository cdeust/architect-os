import type { Brick, Explanation, Model, Step, Zone } from './architecture-files.js';
import {
  PAPER,
  PAPER_INKS,
  PAPER_LOOK,
  ZONE,
  cubicLength,
  measure,
  paperHead,
  paperLegend,
  round,
  say,
  smoothClosed,
  square,
  wrapRole,
  type Cubic,
  type PaperRole,
} from './paper-kit.js';
import { badgeLabel, escapeXml } from './svg-kit.js';

// docs/diagrams/explain/<id>.svg: one question about how architect-os works, answered in numbered steps over lanes
// (journal §205), drawn in the paper look of the maquettes E1 to E4 the owner chose (journals §258 and §263). The left
// column says each step in our words, the command the operator types there when it has one, and the code it draws;
// beside it, the mark of each brick the step shows, with the number of its station on the overview; the lanes on the
// right show who acts and where the step crosses a boundary. A step is one block of the image, placed from its own
// row; a mark of a brick on a step is one more block, placed from the step's row and the brick's place in its list, its
// word read from the brick file; the motion of a step is one group of its own, opened from its row, inside the one
// group of class motion. No place depends on another step: two pull requests that change two steps, or a step and a
// brick, merge.

export const EXPLANATION_CAP = 2500;
/** The motion lights one row after another within one cycle of a fixed length: an explanation holds at most these rows. */
export const EXPLANATION_ROWS_MAX = 22;
const W = 1600;
const LEFT = 64;
const RAIL_X = 78;
const TEXT_X = 112;
const TEXT_ROOM = 560;
const MARK_X = 781;
const MARK_ROOM = 150;
const LANES_X0 = 988;
const LANES_X1 = 1564;
/** A row of an explanation whose steps name commands says the command above its text, so its rows are taller. */
const ROW_TALL = 114;
const ROW = 92;
const CYCLE = 30;
const STEP_TIME = 1.2;
const LIT_TIME = 0.8;

/** The ink and the wash of each zone a lane runs in. */
const LANE: Record<Zone, { ink: string; wash: string }> = {
  operator: { ink: PAPER.accent, wash: PAPER.operatorWash },
  host: { ink: PAPER.host, wash: PAPER.ground },
  sandbox: { ink: PAPER.isolated, wash: PAPER.isolatedWash },
  github: { ink: PAPER.github, wash: PAPER.githubWash },
  provider: { ink: PAPER.provider, wash: PAPER.providerWash },
  repository: { ink: PAPER.repository, wash: PAPER.repositoryWash },
};

/** The arrowheads of an explanation: those of the paper look, in the ink of the text (`i`) and of a gap (`g`). */
const INKS = { ...PAPER_INKS, i: PAPER.text, g: PAPER.gap };

type Hop = Exclude<Step['kind'], 'note'>;
const KIND: Record<Hop, { stroke: string; width: string; dash: string; marker: string }> = {
  call: { stroke: PAPER.text, width: '1.7', dash: '', marker: 'i' },
  return: { stroke: PAPER.text, width: '1.7', dash: '5 4', marker: 'i' },
  human: { stroke: PAPER.accent, width: '2', dash: '', marker: 'p' },
  refusal: { stroke: PAPER.gap, width: '1.7', dash: '2 3', marker: 'g' },
};

/** The small shifts of the edges of a lane, so its column reads as a soft terrain and not as a box. */
const WOBBLE = [0, 3, -2, 4, -3, 1, -4, 2];

/** A hop from one lane to another, as one cubic that bows above its row. */
function hopCubic(from: number, to: number, y: number): Cubic {
  const right = to > from;
  const x0 = Number(round(from + (right ? 7 : -7)));
  const x3 = Number(round(to + (right ? -9 : 9)));
  const dx = x3 - x0;
  const bow = Number(round(Math.min(30, Math.abs(dx) * 0.18)));
  return [
    [x0, y],
    [Number(round(x0 + dx * 0.25)), y - bow],
    [Number(round(x0 + dx * 0.75)), y - bow],
    [x3, y],
  ];
}

const written = ([p0, c1, c2, p3]: Cubic) =>
  `M${round(p0[0])} ${round(p0[1])}C${round(c1[0])} ${round(c1[1])} ${round(c2[0])} ${round(c2[1])} ${round(p3[0])} ${round(p3[1])}`;

/** A fraction of the cycle, as a key time is written: at most four decimals. */
const t = (f: number) => String(Math.round(f * 10000) / 10000);

/** One explanation, from the model; the reasons a text does not fit, or a thing drawn does not sit, go to `reasons`. */
export function explanationImage(e: Explanation, model: Model, reasons: string[]): string {
  const file = `explain/${e.id}.json`;
  const bricks = new Map<string, Brick>(model.bricks.map((b) => [b.id, b]));
  const width = (content: string, role: PaperRole) => measure(content, role) ?? 0;
  const fit = (content: string, role: PaperRole, room: number, where: string) => {
    const w = measure(content, role);
    if (w === undefined)
      reasons.push(`${file}: ${where} holds a character the measure of its font does not hold`);
    else if (w > room)
      reasons.push(`${file}: ${where} does not fit its room (${Math.ceil(w)} units, ${room} at most)`);
  };
  const lines: string[] = [];

  // The lockup: the kicker, the title, the accent rule, the question.
  lines.push(say(LEFT, 70, 'label', `ARCHITECT-OS · EXPLAINER E${e.number}`, { fill: PAPER.quiet }));
  fit(e.title, 'diagram-title', W - 2 * LEFT, 'the title');
  lines.push(say(LEFT, 124, 'diagram-title', e.title));
  lines.push(
    `<path d="M${LEFT} 146H180" fill="none" stroke="${PAPER.accent}" stroke-width="2"/>`,
    `<circle cx="186" cy="146" r="3" fill="${PAPER.accent}"/>`,
  );
  const question = wrapRole(e.question, 800, 'brick-text');
  if (!question || question.length > 2) reasons.push(`${file}: the question does not fit its two lines`);
  const asked = (question ?? []).slice(0, 2);
  asked.forEach((q, i) => lines.push(say(LEFT, 180 + i * 24, 'brick-text', q, { fill: PAPER.text })));

  // The legend: the hops, a step inside one lane, the station of the overview.
  const legendY = 180 + Math.max(asked.length - 1, 0) * 24 + 90;
  let x = LEFT;
  const legendWord = (word: string) => {
    lines.push(say(x, legendY, 'legend', word, { fill: PAPER.quiet }));
    x += Math.ceil(width(word, 'legend')) + 36;
  };
  for (const [kind, word] of [
    ['call', 'a call'],
    ['return', 'an answer'],
    ['human', 'the operator acts'],
    ['refusal', 'a refusal'],
  ] as const) {
    const k = KIND[kind];
    lines.push(
      `<path d="M${x} ${legendY - 3}C${x + 8} ${legendY - 9} ${x + 20} ${legendY - 9} ${x + 28} ${legendY - 3}" fill="none" stroke="${k.stroke}" stroke-width="${k.width}"${k.dash ? ` stroke-dasharray="${k.dash}"` : ''} stroke-linecap="round" marker-end="url(#${k.marker})"/>`,
    );
    x += 38;
    legendWord(word);
  }
  lines.push(
    `<rect x="${x}" y="${legendY - 14}" width="28" height="18" rx="7" fill="${PAPER.sheet}" stroke="${PAPER.rule}"/>`,
  );
  x += 38;
  legendWord('a step inside one lane');
  lines.push(
    `<circle cx="${x + 10}" cy="${legendY - 4}" r="10" fill="${PAPER.desk}" stroke="${PAPER.quiet}" stroke-width="1.3"/>`,
    say(x + 10, legendY, 'label', 'n', { fill: PAPER.quiet, anchor: 'middle' }),
  );
  x += 30;
  // The legend is the same in every explanation: no file can push it past the lanes, so no file is refused for it; the
  // committed views, equal byte for byte to what this function gives, show where it sits.
  legendWord("the overview's station");

  // The lanes, each a soft column of the wash of its zone, its dot and its name at the top.
  const rowH = e.commandsFrom === '' ? ROW : ROW_TALL;
  const laneTop = legendY + 18;
  const rowsTop = laneTop + 110;
  const lastY = rowsTop + (e.rows - 1) * rowH;
  const laneBottom = lastY + rowH + 23;
  const laneW = (LANES_X1 - LANES_X0) / Math.max(e.lanes.length, 1);
  const centre = new Map(e.lanes.map((l, i) => [l.id, LANES_X0 + i * laneW + laneW / 2]));
  const zoneOf = new Map(e.lanes.map((l) => [l.id, l.zone]));
  e.lanes.forEach((l, i) => {
    const lx = LANES_X0 + i * laneW;
    const cx = lx + laneW / 2;
    const seg = Math.max(1, Math.ceil((laneBottom - laneTop - 60) / 220));
    const edge = (k: number, side: number) => WOBBLE[(i * 3 + k * 2 + side) % WOBBLE.length]!;
    const right = Array.from({ length: seg + 1 }, (_, k): [number, number] => [
      lx + laneW - 7 + edge(k, 0),
      laneTop + 30 + (k * (laneBottom - laneTop - 60)) / seg,
    ]);
    const left = right.map(([, y], k): [number, number] => [lx + 7 + edge(k, 1), y]).reverse();
    const ring: [number, number][] = [[cx, laneTop], ...right, [cx, laneBottom], ...left];
    lines.push(`<path d="${smoothClosed(ring)}" fill="${LANE[l.zone].wash}"/>`);
    lines.push(`<circle cx="${round(cx)}" cy="${laneTop + 10}" r="3.5" fill="${LANE[l.zone].ink}"/>`);
    const label = wrapRole(l.label, laneW - 12, 'brick-name');
    if (!label || label.length > 2)
      reasons.push(`${file}: the label of the lane ${l.id} does not fit its two lines`);
    (label ?? [])
      .slice(0, 2)
      .forEach((part, j) =>
        lines.push(say(cx, laneTop + 46 + j * 20, 'brick-name', part, { anchor: 'middle' })),
      );
    lines.push(
      `<path d="M${round(cx)} ${laneTop + 84}V${laneBottom - 24}" fill="none" stroke="${PAPER.rule}" stroke-width="1" stroke-dasharray="2 5"/>`,
    );
  });

  // The rail that ties the numbers of the steps.
  lines.push(
    `<path d="M${RAIL_X} ${rowsTop - 8}V${lastY + rowH - 30}" fill="none" stroke="${PAPER.rule}" stroke-width="1.4"/>`,
  );

  // The steps, each a block placed from its own row; then the marks of their bricks; then the motion of each row.
  const blocks: string[] = [];
  const marks: string[] = [];
  const motion: string[] = [];
  const byRow = new Map(e.steps.map((s) => [s.row, s]));
  if (e.rows > EXPLANATION_ROWS_MAX)
    reasons.push(
      `${file}: the explanation holds ${e.rows} rows, ${EXPLANATION_ROWS_MAX} at most, the rows its motion lights`,
    );
  for (let row = 0; row < e.rows; row += 1) {
    // Each row is opened by a line no step changes, so two steps added or removed in neighbouring rows still merge.
    blocks.push(`<!-- row ${row} -->`);
    motion.push(`<g id="motion-${row}">`);
    const step = byRow.get(row);
    if (!step) {
      // The two places of marks of a row are opened the same way, whether a step holds the row or not.
      marks.push(`<!-- marks ${row} 0 -->`, `<!-- marks ${row} 1 -->`);
      motion.push('</g>');
      continue;
    }
    const y0 = rowsTop + row * rowH;
    const t0 = (0.5 + row * STEP_TIME) / CYCLE;
    const t1 = t0 + LIT_TIME / CYCLE;
    const fade = `<animate attributeName="opacity" dur="${CYCLE}s" repeatCount="indefinite" values="1;1;0;0" keyTimes="0;0.9;0.95;1" calcMode="linear"/>`;
    const lit = (d: string, length: number, stroke: string) => {
      const dash = Math.ceil(length) + 1;
      motion.push(
        `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${dash} ${dash}" stroke-dashoffset="${dash}">`,
        `<animate attributeName="stroke-dashoffset" dur="${CYCLE}s" repeatCount="indefinite" values="${dash};${dash};0;0" keyTimes="0;${t(t0)};${t(t1)};1" calcMode="linear"/>`,
        fade,
        '</path>',
      );
    };
    const out = [
      `<!-- step ${step.id} -->`,
      `<g id="step-${step.id}" role="group" aria-label="${escapeXml(`${step.row + 1}. ${step.text}`)}">`,
      // The line names each file by its base name; the group's description holds every path whole.
      `<desc>${escapeXml(step.paths.join(' '))}</desc>`,
      `<circle cx="${RAIL_X}" cy="${y0 - 8}" r="18" fill="${PAPER.desk}"/>`,
      say(RAIL_X, y0 + 1, 'section-title', String(step.row + 1), { fill: PAPER.text, anchor: 'middle' }),
    ];
    let textY = y0;
    if (step.command !== '') {
      const command = `> ${step.command}`;
      fit(command, 'badge', TEXT_ROOM, `the command of the step ${step.id}`);
      out.push(say(TEXT_X, y0, 'badge', command, { fill: PAPER.accentInk }));
      textY += 21;
    }
    const words = wrapRole(step.text, TEXT_ROOM, 'brick-text');
    if (!words || words.length > 2)
      reasons.push(`${file}: the text of the step ${step.id} does not fit its two lines`);
    const said = (words ?? []).slice(0, 2);
    said.forEach((w, j) => out.push(say(TEXT_X, textY + j * 21, 'brick-text', w, { fill: PAPER.title })));
    const where = step.paths.map((p) => p.replace(/\/$/, '').split('/').pop()!).join(' · ');
    fit(where, 'label', TEXT_ROOM, `the paths of the step ${step.id}`);
    out.push(
      say(TEXT_X, textY + Math.max(said.length - 1, 0) * 21 + 25, 'label', where, { fill: PAPER.faint }),
    );
    // The rail between this number and the next lights when the step does.
    lit(`M${RAIL_X} ${y0 + 14}L${RAIL_X} ${y0 + rowH - 30}`, rowH - 44, PAPER.accent);

    const from = centre.get(step.lane)!;
    const ay = y0 - 3;
    const ink = LANE[zoneOf.get(step.lane)!].ink;
    if (step.kind === 'note') {
      const word = step.command || step.profile?.name || step.job?.name || '';
      const w = Math.max(46, Math.ceil(width(word, 'label')) + 24);
      const px = from - w / 2;
      if (px < LANES_X0 || px + w > LANES_X1)
        reasons.push(`${file}: the word of the step ${step.id} runs past the lanes`);
      const pill = `x="${round(px)}" y="${ay - 13}" width="${w}" height="26" rx="9"`;
      out.push(`<rect ${pill} fill="${PAPER.sheet}" stroke="${ink}" stroke-width="1.3"/>`);
      if (word !== '') out.push(say(from, ay + 4, 'label', word, { fill: PAPER.text, anchor: 'middle' }));
      motion.push(
        `<rect ${pill} fill="none" stroke="${PAPER.accent}" stroke-width="2" opacity="0">`,
        `<animate attributeName="opacity" dur="${CYCLE}s" repeatCount="indefinite" values="0;0;0.9;0;0" keyTimes="0;${t(t0)};${t(t0 + 0.1 / CYCLE)};${t(t1 + 0.4 / CYCLE)};1" calcMode="linear"/>`,
        '</rect>',
      );
    } else {
      const k = KIND[step.kind];
      const cubic = hopCubic(from, centre.get(step.to)!, ay);
      const d = written(cubic);
      out.push(
        `<circle cx="${round(from)}" cy="${ay}" r="4" fill="${k.stroke}"/>`,
        `<path d="${d}" fill="none" stroke="${k.stroke}" stroke-width="${k.width}"${k.dash ? ` stroke-dasharray="${k.dash}"` : ''} stroke-linecap="round" marker-end="url(#${k.marker})"/>`,
      );
      const hop = step.profile
        ? `${step.profile.name} · ${step.profile.hop}`
        : step.job
          ? `job ${step.job.name}`
          : '';
      if (hop !== '') {
        const hx = (cubic[0][0] + cubic[3][0]) / 2;
        const hw = width(hop, 'label');
        if (hx - hw / 2 < LANES_X0 || hx + hw / 2 > LANES_X1)
          reasons.push(`${file}: the hop of the step ${step.id} runs past the lanes`);
        out.push(
          say(hx, ay - (ay - cubic[1][1]) * 0.75 - 13, 'label', hop, { fill: PAPER.quiet, anchor: 'middle' }),
        );
      }
      lit(d, cubicLength(cubic), PAPER.accent);
      motion.push(
        '<g opacity="0">',
        `<animate attributeName="opacity" dur="${CYCLE}s" repeatCount="indefinite" values="0;1;0;0" keyTimes="0;${t(t0)};${t(t1)};1" calcMode="discrete"/>`,
        `<animateMotion dur="${CYCLE}s" repeatCount="indefinite" path="${d}" keyPoints="0;0;1;1" keyTimes="0;${t(t0)};${t(t1)};1" calcMode="linear"/>`,
        `<circle cx="0" cy="0" r="4.5" fill="${PAPER.accent}"/>`,
        '</g>',
      );
    }
    out.push('</g>');
    blocks.push(...out);
    motion.push('</g>');

    // Two places of marks a row, each opened by a line no brick changes, so a mark that comes or goes merges.
    [0, 1].forEach((place) => {
      marks.push(`<!-- marks ${row} ${place} -->`);
      const id = step.bricks[place];
      const brick = id === undefined ? undefined : bricks.get(id);
      if (!id || !brick) return;
      const label = badgeLabel(brick);
      if (width(label, 'badge') > MARK_ROOM)
        reasons.push(`${file}: the mark of ${id} on the step ${step.id} does not fit its room`);
      const anchor = model.frame.anchors.find((a) => a.id === brick.anchor);
      const station = model.overview.stations.find((s) => s.anchor === brick.anchor);
      const stationInk = station ? ZONE[station.zone].ink : PAPER.host;
      const my = y0 + place * 28;
      const look = PAPER_LOOK[brick.status];
      const told = escapeXml(`${brick.title} · ${label}`);
      marks.push(
        `<!-- marker ${step.id} ${id} -->`,
        `<g id="marker-${step.id}-${id}" role="group" aria-label="${told}" data-status="${brick.status === 'n/a' ? 'na' : brick.status}">`,
        `<title>${told}</title>`,
        `<circle cx="${MARK_X}" cy="${my - 4}" r="10.5" fill="${PAPER.desk}" stroke="${stationInk}" stroke-width="1.3"/>`,
        say(MARK_X, my, 'label', String(anchor?.number ?? ''), { fill: stationInk, anchor: 'middle' }),
        square(MARK_X + 15, my - 11, brick.status),
        say(MARK_X + 35, my, 'badge', label, { fill: look.stroke }),
        '</g>',
      );
    });
  }

  let foot = laneBottom + 8;
  if (e.requiredChecks) {
    const required = `Required by ${e.requiredChecks.ruleset}: ${e.requiredChecks.checks.join(', ')}.`;
    fit(required, 'legend', W - 2 * LEFT, 'the required checks');
    lines.push(say(LEFT, foot, 'legend', required, { fill: PAPER.quiet }));
    foot += 18;
  }
  fit(e.footer, 'legend', W - 2 * LEFT, 'the footer');
  lines.push(say(LEFT, foot, 'legend', e.footer, { fill: PAPER.quiet }));
  const legend = paperLegend(LEFT, foot + 40);
  lines.push(...legend.lines);
  const height = foot + 62;
  if (height > EXPLANATION_CAP)
    reasons.push(`${file}: the explanation is ${height} units tall, ${EXPLANATION_CAP} at most`);
  // The description is the question alone: each step says itself in its own group, so no line gathers two steps.
  return [
    ...paperHead(W, height, `E${e.number} · ${e.title}`, e.question, INKS),
    ...lines,
    ...blocks,
    ...marks,
    '<g class="motion">',
    ...motion,
    '</g>',
    '</svg>',
    '',
  ].join('\n');
}
