import assert from 'node:assert/strict';
import {
  ArchitectureRefused,
  architectureImages,
  type RoadmapRow,
  type Sources,
} from './architecture-image.js';
import { MODEL_EVIDENCE } from './diagram-model.js';
import { renamedRows } from './roadmap-rows.js';
import type { ArchitectWorld } from './world.js';
import { stored } from './stored.js';
import { readFacts } from './view-facts.js';

// The copy of the files of the views that the scenarios of features/arch/architecture-diagram.feature,
// overview-diagram.feature and explanation-diagrams.feature change: what a step file reads of it, the views it gives,
// and what a pull request does to a brick of it.

export type Json = Record<string, unknown>;

export interface Copy {
  frame: Json;
  bricks: Map<string, unknown>;
  overview: Json;
  facts: Json;
  explanations: Map<string, unknown>;
  roadmap: RoadmapRow[];
  kindOf: Sources['kindOf'];
  readText: Sources['readText'];
  listFiles: Sources['listFiles'];
  /** The committed views, by path, or the text a scenario put in place of one. */
  svgs: Map<string, string>;
  /** overview.json as its files hold it, before any scenario changed the copy. */
  committedOverview: Json;
}

export function copyOf(sources: Sources | Copy, svgs: Map<string, string>): Copy {
  const committedOverview = 'committedOverview' in sources ? sources.committedOverview : sources.overview;
  return {
    frame: structuredClone(sources.frame) as Json,
    bricks: new Map([...sources.bricks].map(([name, value]) => [name, structuredClone(value)])),
    overview: structuredClone(sources.overview) as Json,
    facts: structuredClone(sources.facts) as Json,
    explanations: new Map([...sources.explanations].map(([name, value]) => [name, structuredClone(value)])),
    roadmap: sources.roadmap.map((row) => ({ ...row })),
    kindOf: sources.kindOf,
    readText: sources.readText,
    listFiles: sources.listFiles,
    svgs: new Map(svgs),
    committedOverview: structuredClone(committedOverview) as Json,
  };
}

export const copy = (world: ArchitectWorld) => stored<Copy>(world, 'architectureCopy');

export function brick(c: Copy, id: string): Json {
  const value = c.bricks.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no brick ${id}`);
  return value as Json;
}

export function explanation(c: Copy, id: string): Json {
  const value = c.explanations.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no explanation ${id}`);
  return value as Json;
}

export function card(c: Copy, e: string, id: string): Json {
  const found = (explanation(c, e)['cards'] as Json[]).find((s) => s['id'] === id);
  assert.ok(found, `no card ${id} in ${e}`);
  return found;
}

export const fact = (c: Copy, name: string) => c.facts[name] as Json;

/** The part of a card of an explanation, by its place in the card. */
export const part = (c: Copy, e: string, id: string, at = 0) => (card(c, e, id)['parts'] as Json[])[at]!;
export const rowsOf = (p: Json) => p['rows'] as Json[];
export const nodesOf = (p: Json) => p['nodes'] as Json[];

/** The copy, whose file `path` reads as `change` makes it. */
export function rewrite(c: Copy, path: string, change: (text: string) => string): void {
  const read = c.readText;
  c.readText = (p) => (p === path ? change(read(p) ?? '') : read(p));
}
export const FX_CHECKER = 'packages/sandbox/profiles/fx-checker.json';
export const FX_RULESET = 'ci/fx-ruleset.json';
export const FX_GATE = 'ci/fx-gate.yml';
export const FX_KIT = 'packages/fx-kit/src/kit.ts';
export const FX_MODELS = 'ci/fx-models.json';
export const FX_PIN = 'ci/fx-pin.json';
export const FX_NIGHTLY = '.github/workflows/fx-nightly.yml';
export const FX_OTHER = '.github/workflows/fx-other.yml';
export const profileOf = (domains: string[], key?: string) =>
  JSON.stringify({
    srt: { network: { allowedDomains: domains } },
    ...(key === undefined ? {} : { env: { set: { ANTHROPIC_API_KEY: key } } }),
  });

/** The views the copy gives, or the reasons they are refused. */
export function generate(c: Copy): { svgs: Map<string, string> } | { reasons: string[] } {
  try {
    return { svgs: architectureImages(c) };
  } catch (error) {
    if (error instanceof ArchitectureRefused) return { reasons: error.reasons };
    throw error;
  }
}

export function views(c: Copy): Map<string, string> {
  const made = generate(c);
  assert.ok('svgs' in made, `the views are refused:\n${'reasons' in made ? made.reasons.join('\n') : ''}`);
  return made.svgs;
}

/** A brick turned ready, as a pull request that builds it does: the roadmap row it alone named goes too. */
export function markReady(c: Copy, id: string): void {
  const b = brick(c, id);
  dropRows(c, b, id);
  b['status'] = 'ready';
  b['evidence'] = [MODEL_EVIDENCE];
  delete b['gap'];
  delete b['roadmap'];
  delete b['reason'];
  c.roadmap = renamedRows(c.roadmap, [...c.bricks.values()]);
}

/** The roadmap rows that the brick alone named leave with its mark. */
export function dropRows(c: Copy, b: Json, id: string): void {
  const others = [...c.bricks].filter(([name]) => name !== `${id}.json`).map(([, v]) => v as Json);
  const held = (key: 'gap' | 'roadmap', value: string) =>
    others.some((o) => Array.isArray(o[key]) && (o[key] as string[]).includes(value));
  c.roadmap = c.roadmap.filter((row) =>
    row.mark === 'gap'
      ? !((b['gap'] as string[] | undefined) ?? []).includes(row.id) || held('gap', row.id)
      : !((b['roadmap'] as string[] | undefined) ?? []).includes(row.label) || held('roadmap', row.label),
  );
}

export const LONG =
  'A sentence long enough to pass the room of the lines of a slot, written again and again. ';
export const TOKEN = ['gh', 'p_', 'A'.repeat(24)].join('');

export const NEW_BRICK = {
  anchor: 'learn',
  slot: 10,
  title: 'A brick added by a pull request',
  status: 'n/a',
  text: 'A brick in a free slot.',
  practice: { name: 'none', reason: 'a scenario adds it' },
  reason: 'a scenario adds it.',
};

/** A letter for a place: a text of a view types no number (journal §447). */
export const letter = (place: number) => String.fromCharCode(97 + place);

/** A ready brick at a slot of a card: it draws a square on the overview, where a brick marked n/a draws none. */
export const readyBrick =
  (anchor: string, slot: number, name: string) =>
  (c: Copy): void =>
    void c.bricks.set(`${name}.json`, {
      anchor,
      slot,
      title: `The ready brick ${letter(slot)} of ${anchor}`,
      status: 'ready',
      text: 'A ready brick in a free slot.',
      practice: { name: 'Hooks', pages: 'p. 40-43' },
      evidence: [MODEL_EVIDENCE],
    });

/**
 * The brick files of the copy, by id, each {fact} of their texts written as facts.json of the copy reads it. What is wrong
 * with a text is for the views to refuse.
 */
export function brickFiles(c: Copy): (readonly [string, Json])[] {
  const facts = readFacts(c.facts, c, []);
  const written = (_: string, text: unknown) =>
    typeof text === 'string' ? facts.write(text, () => undefined) : text;
  return [...c.bricks].map(
    ([name, value]) =>
      [name.replace(/\.json$/, ''), JSON.parse(JSON.stringify(value), written) as Json] as const,
  );
}

/** The word of the mark, computed here from the brick file: its status, or gap and its ids. */
export const wordOf = (b: Json) =>
  b['status'] === 'gap' ? `gap ${(b['gap'] as string[]).join(' ')}` : String(b['status']);
