import assert from 'node:assert/strict';
import { letter } from './architecture-copy.js';
import { type Sources } from './architecture-image.js';
import { ArchitectureRefused } from './architecture-files.js';
import { MODEL_EVIDENCE } from './diagram-model.js';
import { playbookView } from './playbook-image.js';
import { renamedRows } from './roadmap-rows.js';
import type { ArchitectWorld } from './world.js';
import { stored } from './stored.js';

// The copy of the files of the playbook view that the scenarios of features/arch/playbook-diagram.feature change: what a
// step file reads of it, and what a pull request does to a brick of it.

export type Json = Record<string, unknown>;

export interface PlaybookCopy {
  sources: Sources;
  playbook: unknown;
  /** The committed view, or the text a scenario put in its place. */
  svg: string;
}

export const copyOf = (world: ArchitectWorld) => stored<PlaybookCopy>(world, 'playbookCopy');

export function view(c: PlaybookCopy): { svg: string } | { reasons: string[] } {
  try {
    return { svg: playbookView(c.sources, c.playbook) };
  } catch (error) {
    if (error instanceof ArchitectureRefused) return { reasons: error.reasons };
    throw error;
  }
}

export function made(c: PlaybookCopy): string {
  const out = view(c);
  assert.ok('svg' in out, `the playbook view is refused:\n${'reasons' in out ? out.reasons.join('\n') : ''}`);
  return out.svg;
}

export function playbookJson(c: PlaybookCopy): Json {
  assert.ok(c.playbook && typeof c.playbook === 'object', 'playbook.json is not an object');
  return c.playbook as Json;
}

export function practice(c: PlaybookCopy, id: string): Json {
  const found = (playbookJson(c)['practices'] as Json[]).find((p) => p['id'] === id);
  assert.ok(found, `no practice ${id}`);
  return found;
}

export function brick(c: PlaybookCopy, id: string): Json {
  const value = c.sources.bricks.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no brick ${id}`);
  return value as Json;
}

/** The texts of a view around its cards, and each card by the id its opening comment names. */
export function blocks(svg: string): Map<string, string> {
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

/** A copy whose brick files and roadmap a branch can change without touching the copy it starts from. */
export function branchOf(c: PlaybookCopy): PlaybookCopy {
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

/** As a pull request that builds the brick, finds a gap in it or finds it does not apply does to its file. */
export function turn(c: PlaybookCopy, id: string, mark: string): void {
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
  nameRows(c);
}

/** Every gap row of the copy says the title of a brick that holds it. */
export function nameRows(c: PlaybookCopy): void {
  c.sources.roadmap = renamedRows(c.sources.roadmap, [...c.sources.bricks.values()]);
}

/** Ready bricks more for `practice`, in the free slots of two cards of four rows. */
export function addReady(c: PlaybookCopy, count: number, practice: { name: string; pages: string }): void {
  const frame = structuredClone(c.sources.frame) as Json;
  const bricks = new Map(c.sources.bricks);
  c.sources = { ...c.sources, frame, bricks };
  const free = ['ship', 'learn'].flatMap((anchor) => {
    (frame['anchors'] as Json[]).find((a) => a['id'] === anchor)!['rows'] = 4;
    const held = [...bricks.values()].map((v) => v as Json).filter((v) => v['anchor'] === anchor);
    const slots = Array.from({ length: 12 }, (_, slot) => slot);
    return slots.filter((s) => !held.some((v) => v['slot'] === s)).map((slot) => ({ anchor, slot }));
  });
  assert.ok(free.length >= count, `${free.length} slots are free`);
  free.slice(0, count).forEach((place, i) =>
    bricks.set(`fx-more-${i}.json`, {
      ...place,
      title: `Another brick, ${letter(i)}`,
      status: 'ready',
      text: 'A ready brick.',
      practice,
      evidence: [MODEL_EVIDENCE],
    }),
  );
}
