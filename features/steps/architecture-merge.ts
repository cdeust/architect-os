import assert from 'node:assert/strict';
import {
  type Copy,
  type Json,
  NEW_BRICK,
  brick,
  card,
  copy,
  copyOf,
  explanation,
  markReady,
  part,
  readyBrick,
  rowsOf,
  views,
} from '../support/architecture-copy.js';
import { OVERVIEW_IMAGE } from '../support/architecture-image.js';
import { gitMerge } from '../support/git-merge.js';
import { renamedRows } from '../support/roadmap-rows.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, Then, When, stored } from './helpers.js';

// Two branches, one base: each regenerates the views, git merges each view.

/** A second component on the card of an anchor of the contents: one line more. */
const secondOwner = (id: string, owner: string) => (c: Copy) => {
  const anchor = (c.frame['anchors'] as Json[]).find((a) => a['id'] === id)!;
  anchor['owners'] = [...(anchor['owners'] as string[]), owner];
};

/** A core brick of the model turned a gap of Z-1: one gap more on the card of its station. */
const markGap = (id: string) => (c: Copy) => {
  const b = brick(c, id);
  b['status'] = 'gap';
  b['gap'] = ['Z-1'];
  delete b['evidence'];
  delete b['beyond'];
};

const CHANGES: Record<string, (c: Copy) => void> = {
  'a new sentence for the brick fx-ship-core': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate refuses a mutant.'),
  'another sentence for the brick fx-ship-core': (c) =>
    void (brick(c, 'fx-ship-core')['text'] = 'The gate replays verdicts.'),
  'a new title for the brick fx-ship-neighbour, its neighbour': (c) =>
    void (brick(c, 'fx-ship-neighbour')['title'] = 'The neighbour, in lanes'),
  'a new brick in a free slot of a card': (c) =>
    void c.bricks.set('added-brick.json', structuredClone(NEW_BRICK)),
  'a new sentence for the brick fx-ship-neighbour, its neighbour': (c) =>
    void (brick(c, 'fx-ship-neighbour')['text'] = 'The neighbour, said otherwise.'),
  'the ready brick of the base removed': (c) => void c.bricks.delete('base-brick.json'),
  'the other ready brick of the base removed': (c) => void c.bricks.delete('other-brick.json'),
  'a ready brick in slot 7 of the card of ship': readyBrick('ship', 7, 'ship-seven'),
  'a ready brick in slot 4 of the card of learn': readyBrick('learn', 4, 'learn-four'),
  'a ready brick in slot 9 of the card of learn': readyBrick('learn', 9, 'learn-nine'),
  'a ready brick in slot 7 of the card of learn': readyBrick('learn', 7, 'learn-seven'),
  'a ready brick in slot 7 of the card of ground': readyBrick('ground', 7, 'ground-seven'),
  'a ready brick in slot 3 of the card of ship': readyBrick('ship', 3, 'ship-three'),
  'a new sentence for the brick fx-merge-core': (c) =>
    void (brick(c, 'fx-merge-core')['text'] = 'The operator approves the Plan.'),
  'the brick fx-check-na removed': (c) => void c.bricks.delete('fx-check-na.json'),
  'a new sentence for the brick fx-learn-gap': (c) =>
    void (brick(c, 'fx-learn-gap')['text'] = 'No incident channel.'),
  'the brick fx-ask-gap marked ready': (c) => markReady(c, 'fx-ask-gap'),
  'the brick fx-build-second marked ready': (c) => markReady(c, 'fx-build-second'),
  'the brick fx-build-gap marked ready': (c) => markReady(c, 'fx-build-gap'),
  // Z-11, which fx-build-gap leaves, stays named by fx-learn-gap, so the roadmap keeps a brick for each of its rows.
  'the brick fx-build-gap marked gap Z-2, the id of fx-build-second': (c) => {
    brick(c, 'fx-build-gap')['gap'] = ['Z-2'];
    brick(c, 'fx-learn-gap')['gap'] = ['Z-1', 'Z-11'];
    c.roadmap = renamedRows(c.roadmap, [...c.bricks.values()]);
  },
  'the brick fx-learn-gap marked ready': (c) => markReady(c, 'fx-learn-gap'),
  'the brick fx-approve-next marked ready': (c) => markReady(c, 'fx-approve-next'),
  'the brick fx-merge-next marked ready': (c) => markReady(c, 'fx-merge-next'),
  'the brick fx-ship-core marked gap Z-1': markGap('fx-ship-core'),
  'the brick fx-build-core marked gap Z-1': markGap('fx-build-core'),
  'the brick fx-learn-core marked gap Z-1': markGap('fx-learn-core'),
  'a new text for the card answer of E2': (c) =>
    void (rowsOf(part(c, 'merge', 'answer'))[0]!['to'] = 'The gate runs from main.'),
  'a new text for the card review of E2': (c) =>
    void (part(c, 'merge', 'review')['text'] = 'The review runs from the files of main.'),
  'a new row in the card answer of E2': (c) =>
    void rowsOf(part(c, 'merge', 'answer')).push({ from: 'a lane', to: 'one more' }),
  'a new line of text at the foot of the card land of E2': (c) =>
    void rowsOf(part(c, 'merge', 'land', 1)).push({ from: 'a tag', to: 'one more' }),
  'a longer question for E2, of one more line': (c) =>
    void (explanation(c, 'merge')['question'] =
      'What runs on the forge of the synthetic model, and what stops it on its way?'),
  'a longer footer for E2, of one more line': (c) =>
    void (explanation(c, 'merge')['footer'] =
      'Drawn from explain/merge.json of the synthetic model, for the scenarios alone.'),
  'a new card at the end of E1': (c) =>
    void (explanation(c, 'walk')['cards'] as Json[]).push({
      id: 'added-card',
      zone: 'operator',
      tag: 'ADDED',
      title: 'One more card',
      parts: [{ kind: 'text', text: 'A card added by a pull request.' }],
      paths: ['tools/fx-ask/src/approve.ts#approve'],
    }),
  'a second owner for the card ask of the contents': secondOwner('ask', 'ci'),
  'a second owner for the card learn of the contents': secondOwner('learn', 'ci'),
  'a new text for the card ask of E1': (c) =>
    void (rowsOf(part(c, 'walk', 'ask'))[0]!['to'] = 'The operator writes.'),
};

interface Merge {
  statuses: Map<string, number | null>;
  merged: Map<string, string>;
  both: Copy;
}

Given(
  'the base holds a ready brick in slot {int} of the card of {word}',
  function (slot: number, anchor: string) {
    readyBrick(anchor, slot, 'base-brick')(copy(this));
  },
);

Given(
  /^the base holds a ready brick in slot (\d+) of the card of (\w+), of (?:a row below|the same row)$/,
  function (slot: string, anchor: string) {
    readyBrick(anchor, Number(slot), 'other-brick')(copy(this));
  },
);

When(
  'one branch makes {} and another makes {}, each regenerating the views',
  function (first: string, second: string) {
    const base = copy(this);
    const [one, two] = [first, second].map((name) => {
      const change = CHANGES[name];
      assert.ok(change, `no change named "${name}"`);
      return change;
    });
    const ours = copyOf(base, base.svgs);
    one!(ours);
    const theirs = copyOf(base, base.svgs);
    two!(theirs);
    const both = copyOf(base, base.svgs);
    one!(both);
    two!(both);
    const [b, o, t] = [views(base), views(ours), views(theirs)];
    const statuses = new Map<string, number | null>();
    const merged = new Map<string, string>();
    for (const path of new Set([...b.keys(), ...o.keys(), ...t.keys()])) {
      const [base, ours, theirs] = [b, o, t].map((made) => made.get(path) ?? '');
      const run = gitMerge({ base: base!, ours: ours!, theirs: theirs! });
      statuses.set(path, run.status);
      merged.set(path, run.merged);
    }
    this.state['architectureMerge'] = { statuses, merged, both } satisfies Merge;
  },
);

Then('git merges each view with no conflict', function () {
  const { statuses } = stored<Merge>(this, 'architectureMerge');
  assert.deepEqual(
    [...statuses].filter(([, status]) => status !== 0),
    [],
  );
});

Then('each merged view is what the merged files give', function () {
  const { merged, both } = stored<Merge>(this, 'architectureMerge');
  const expected = views(both);
  assert.deepEqual([...merged.keys()].sort(), [...expected.keys()].sort());
  for (const [path, svg] of merged) assert.equal(svg, expected.get(path), path);
});

Given('the base makes {}', function (name: string) {
  const change = CHANGES[name];
  assert.ok(change, `no change named "${name}"`);
  change(copy(this));
});

// A line of the overview two pull requests both change is a conflict, which regenerating the views resolves; a merge
// with no conflict into a line the merged files do not give would be a wrong picture no one sees.
function mergesAllBut(world: ArchitectWorld, refused: readonly string[]): void {
  const { statuses, merged, both } = stored<Merge>(world, 'architectureMerge');
  for (const view of refused) assert.ok((statuses.get(view) ?? 0) > 0, `git merged ${view}`);
  const expected = views(both);
  for (const [path, status] of statuses) {
    if (refused.includes(path)) continue;
    assert.equal(status, 0, `git does not merge ${path}`);
    assert.equal(merged.get(path), expected.get(path), path);
  }
}

Then(
  'git does not merge the view {string}, and merges every other into what the merged files give',
  function (view: string) {
    mergesAllBut(this, [view]);
  },
);

Then(
  'git merges neither the image of the part {string} nor the overview, and merges every other into what the merged files give',
  function (part: string) {
    mergesAllBut(this, [`docs/diagrams/catalogue/${part}.svg`, OVERVIEW_IMAGE]);
  },
);

Then('git does not merge every view', function () {
  const { statuses } = stored<Merge>(this, 'architectureMerge');
  assert.ok(
    [...statuses.values()].some((status) => status !== null && status > 0),
    'git merged every view',
  );
});
