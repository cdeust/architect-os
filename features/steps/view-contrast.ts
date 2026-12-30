import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { copy, views } from '../support/architecture-copy.js';
import { COMMIT_HASH, MOVING_COUNT } from '../support/architecture-image.js';
import { drawnTexts } from '../support/drawn-image.js';
import { PAPER } from '../support/paper-kit.js';
import { ROOT, Then } from './helpers.js';

// Contrast. The relative luminance and the ratio are those of WCAG 2.2 (https://www.w3.org/TR/WCAG22/#dfn-relative-
// luminance, #dfn-contrast-ratio); 4.5:1 is what its criterion 1.4.3, Contrast (Minimum), asks of text at level AA.

/** The grounds of the paper look: the fills of paper-kit.ts on which a text is laid (the desk, the sheets, the washes). */
const GROUNDS = [
  'desk',
  'sheet',
  'chip',
  'accentWash',
  'operatorWash',
  'isolatedWash',
  'isolatedSheet',
  'githubWash',
  'githubSheet',
  'providerWash',
  'repositoryWash',
  'ground',
  'groundDeep',
  'readyWash',
  'gapWash',
  'naWash',
] as const satisfies readonly (keyof typeof PAPER)[];

const AA = 4.5;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/**
 * The texts of a paper view that do not read at 4.5:1: each ink of a text, a colour of the kit, against each ground of
 * the kit the view lays. A ground the view does not lay is not read, nor a text laid on a mark (a square, a dot).
 */
function contrastDefects(svg: string): string[] {
  const nameOf = new Map<string, string>();
  for (const [name, hex] of Object.entries(PAPER)) if (!nameOf.has(hex)) nameOf.set(hex, name);
  const grounds: readonly string[] = GROUNDS.map((name) => PAPER[name]);
  const laid = [
    ...new Set(
      [...svg.matchAll(/<(?:rect|path|circle|ellipse|polygon) [^>]*fill="([^"]+)"/g)]
        .map((m) => m[1]!)
        .filter((fill) => grounds.includes(fill)),
    ),
  ];
  const texts = [...svg.matchAll(/<text( [^>]*)>/g)].map((m) => /fill="([^"]+)"/.exec(m[1]!)?.[1]);
  const defects: string[] = [];
  if (texts.includes(undefined)) defects.push('a text has no fill of its own');
  for (const ink of new Set(texts.filter((t) => t !== undefined))) {
    const name = nameOf.get(ink);
    if (name === undefined) {
      defects.push(`a text in ${ink}, a colour the kit does not hold`);
      continue;
    }
    for (const ground of laid) {
      const ratio = contrast(ink, ground);
      if (ratio < AA)
        defects.push(
          `a text in ${name} reads at ${ratio.toFixed(2)}:1 on ${nameOf.get(ground)}, ${AA}:1 at least`,
        );
    }
  }
  return defects;
}

/** The views a folder of the tree holds, at any depth: a new one is held like the others from its first commit. */
function viewsOf(folder: string): { path: string; svg: string }[] {
  const views = readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.svg'))
    .sort()
    .map((path) => ({ path, svg: readFileSync(join(ROOT, folder, path), 'utf8') }));
  assert.ok(views.length > 0, `${folder} holds no view`);
  return views;
}

Then('every text of every view of {string} reads at 4.5:1 on each ground it lays', function (folder: string) {
  const defects = viewsOf(folder).flatMap(({ path, svg }) =>
    contrastDefects(svg).map((d) => `${path}: ${d}`),
  );
  assert.deepEqual(defects, []);
});

// The lockup of a paper view: its first text, the kicker; its title; then the first path that is one straight rule, and
// the first circle after it. Read from the committed file, whatever generator or hand drew it.
function lockupOf(svg: string) {
  const texts = drawnTexts(svg);
  const title = texts.find((t) => t.role === 'diagram-title');
  const after = svg.slice(svg.indexOf('data-type-role="diagram-title"'));
  const rule = /<path d="M([\d.]+) ([\d.]+)H([\d.]+)" fill="none"/.exec(after);
  const dot = /<circle cx="([\d.]+)" cy="([\d.]+)"/.exec(after.slice(rule?.index ?? 0));
  return {
    kicker: { role: texts[0]?.role, x: texts[0]?.x },
    title: title?.x,
    rule: rule && { from: Number(rule[1]), length: Number(rule[3]) - Number(rule[1]) },
    dot: rule && dot && { past: Number(dot[1]) - Number(rule[3]), on: Number(dot[2]) === Number(rule[2]) },
  };
}

Then(
  'the lockup of every view of {string} but {string} and {string} starts at {int}, its accent rule {int} long and its dot {int} past its end',
  function (folder: string, one: string, other: string, left: number, length: number, past: number) {
    const views = viewsOf(folder);
    const apart = views.filter(({ path }) => path === one || path === other);
    assert.equal(apart.length, 2, `${folder} does not hold ${one} and ${other}`);
    const held = views.filter((view) => !apart.includes(view));
    const lockup = {
      kicker: { role: 'label', x: left },
      title: left,
      rule: { from: left, length },
      dot: { past, on: true },
    };
    assert.deepEqual(
      held.map(({ path, svg }) => ({ path, ...lockupOf(svg) })),
      held.map(({ path }) => ({ path, ...lockup })),
    );
  },
);

Then(
  'every text of the view {string} the copy gives reads at 4.5:1 on each ground it lays',
  function (path: string) {
    const svg = views(copy(this)).get(path);
    assert.ok(svg, `the copy gives no view ${path}`);
    assert.deepEqual(contrastDefects(svg), []);
  },
);

Then(
  'the contrast of the committed view {string} of the copy is refused, including {string}',
  function (path: string, reason: string) {
    const svg = copy(this).svgs.get(path);
    assert.ok(svg, `no committed view ${path}`);
    const defects = contrastDefects(svg);
    assert.ok(defects.includes(reason), defects.join('\n'));
  },
);

Then(
  'no text of the committed view {string} names a commit or a count of scenarios, mutants, tests, commits or files',
  function (path: string) {
    const svg = copy(this).svgs.get(path);
    assert.ok(svg, `no committed view ${path}`);
    const texts = [...svg.matchAll(/>([^<>]+)</g)].map((m) => m[1]!);
    assert.ok(texts.length > 0);
    assert.deepEqual(
      texts.filter((t) => COMMIT_HASH.test(t) || MOVING_COUNT.test(t)),
      [],
    );
  },
);
