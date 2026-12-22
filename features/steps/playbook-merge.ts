import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODEL_EVIDENCE } from '../support/diagram-model.js';
import {
  blocks,
  branchOf,
  brick,
  copyOf,
  made,
  turn,
  type Json,
  type PlaybookCopy,
} from '../support/playbook-copy.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, Then, When, stored } from './helpers.js';

// The steps of features/arch/playbook-diagram.feature that change a brick of a copy, and that merge with git the views two
// branches regenerated (journals §266, §267 and §413).

When('the brick {string} is turned {string} in the playbook copy', function (id: string, mark: string) {
  turn(copyOf(this), id, mark);
});

Given(
  'the bricks {string} and {string} are both titled {string} in the playbook copy',
  function (first: string, second: string, title: string) {
    for (const id of [first, second]) brick(copyOf(this), id)['title'] = title;
    copyOf(this).svg = made(copyOf(this));
  },
);

interface PlaybookMerge {
  ours: string;
  theirs: string;
  /** The exit status of `git merge-file`: 0 merged, the number of conflicts otherwise. */
  status: number | null;
  merged: string;
  /** The view the merged files give. */
  both: string;
}

// As in features/steps/architecture-diagram.ts: git merges the views each branch regenerated, from the view of the base.
function mergeBranches(
  world: ArchitectWorld,
  first: (c: PlaybookCopy) => void,
  second: (c: PlaybookCopy) => void,
): void {
  const base = copyOf(world);
  const ours = branchOf(base);
  first(ours);
  const theirs = branchOf(base);
  second(theirs);
  const both = branchOf(base);
  first(both);
  second(both);
  const dir = mkdtempSync(join(tmpdir(), 'aos-playbook-merge-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const [b, o, t] = [made(base), made(ours), made(theirs)];
  writeFileSync(join(dir, 'base.svg'), b);
  writeFileSync(join(dir, 'ours.svg'), o);
  writeFileSync(join(dir, 'theirs.svg'), t);
  const run = spawnSync('git', ['merge-file', '-p', 'ours.svg', 'base.svg', 'theirs.svg'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.ifError(run.error);
  world.state['playbookMerge'] = {
    ours: o,
    theirs: t,
    status: run.status,
    merged: run.stdout,
    both: made(both),
  } satisfies PlaybookMerge;
}

When(
  'one branch turns the brick {string} {string} and another the brick {string} {string}, each regenerating the playbook view',
  function (first: string, firstMark: string, second: string, secondMark: string) {
    mergeBranches(
      this,
      (c) => turn(c, first, firstMark),
      (c) => turn(c, second, secondMark),
    );
  },
);

When(
  'one branch adds the ready brick {string} and another the ready brick {string}, both titled {string} and citing {string}, each regenerating the playbook view',
  function (first: string, second: string, title: string, practiceName: string) {
    // Each branch takes its own free slot of the station of the model's Feedback loop brick, so the merged files are a
    // model the loader accepts: only the title is shared.
    const anchor = 'check';
    const taken = [...copyOf(this).sources.bricks.values()]
      .map((v) => v as Json)
      .filter((v) => v['anchor'] === anchor)
      .map((v) => v['slot'] as number);
    const next = Math.max(...taken) + 1;
    mergeBranches(
      this,
      (c) => add(c, { id: first, anchor, slot: next, title, practiceName }),
      (c) => add(c, { id: second, anchor, slot: next + 1, title, practiceName }),
    );
  },
);

/** As a pull request that adds a ready brick does: a file of its own, in a slot of its station. */
function add(
  c: PlaybookCopy,
  b: { id: string; anchor: string; slot: number; title: string; practiceName: string },
): void {
  const file = {
    anchor: b.anchor,
    slot: b.slot,
    title: b.title,
    status: 'ready',
    text: 'A ready brick.',
    practice: { name: b.practiceName, pages: 'p. 31-33' },
    evidence: [MODEL_EVIDENCE],
  };
  c.sources = { ...c.sources, bricks: new Map([...c.sources.bricks, [`${b.id}.json`, file]]) };
}

// What makes the conflict needed: each branch draws the block alike, so only a line that names each brick tells them
// apart; without it git would merge one drawing into a block the merged files do not give.
Then(
  'the two branches draw the block of {string} alike, with {string}',
  function (id: string, words: string) {
    const { ours, theirs } = stored<PlaybookMerge>(this, 'playbookMerge');
    const drawn = (svg: string) =>
      blocks(svg)
        .get(id)!
        .split('\n')
        .filter((line) => !line.startsWith('<title>') && !line.startsWith('<g id="practice-'));
    assert.deepEqual(drawn(ours), drawn(theirs));
    assert.ok(
      drawn(ours).some((line) => line.includes(`>${words}<`)),
      `the block of ${id} does not say "${words}"`,
    );
  },
);

Then('git does not merge the playbook view', function () {
  const { status } = stored<PlaybookMerge>(this, 'playbookMerge');
  assert.ok(status !== null && status > 0, 'git merged the playbook view');
});

Then('git merges the playbook view into what the merged files give', function () {
  const { status, merged, both } = stored<PlaybookMerge>(this, 'playbookMerge');
  assert.equal(status, 0, 'git does not merge the playbook view');
  assert.equal(merged, both);
});

Then(
  'the playbook view of the copy differs from the committed one in the block of {string} alone',
  function (id: string) {
    const c = copyOf(this);
    const before = blocks(c.svg);
    const after = blocks(made(c));
    assert.deepEqual([...after.keys()], [...before.keys()]);
    for (const [key, text] of after)
      if (key === id) assert.notEqual(text, before.get(key), `the block of ${id} is as committed`);
      else assert.equal(text, before.get(key), `${key === '' ? 'the head' : key} changed`);
  },
);

/** Where each card stands, in the order of the view. */
const places = (svg: string) =>
  [...svg.matchAll(/<g transform="translate\(0 (\d+)\)">\n<!-- practice (\S+) -->/g)].map((m) => ({
    id: m[2]!,
    y: Number(m[1]),
  }));

Then(
  'the playbook view of the copy changes the block of {string} and moves the cards under it by {int}',
  function (id: string, by: number) {
    const c = copyOf(this);
    const now = made(c);
    const [before, after] = [blocks(c.svg), blocks(now)];
    for (const key of [...before.keys()].filter((k) => k !== '' && !k.startsWith('after ')))
      assert.equal(after.get(key) === before.get(key), key !== id, `the block of ${key}`);
    const [was, is] = [places(c.svg), places(now)];
    const at = was.findIndex((p) => p.id === id);
    assert.ok(at > 0 && at < was.length - 1);
    assert.deepEqual(
      is,
      was.map((p, i) => ({ ...p, y: p.y + (i > at ? by : 0) })),
    );
  },
);
