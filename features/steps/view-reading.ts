import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FEATURE, MARKED, UNMARKED, loopArguments } from '../support/drawn-views.js';
import type { ArchitectWorld } from '../support/world.js';
import { ROOT, Then } from './helpers.js';

// The static reading of the views, played by features/arch/isolation-diagram.feature on broken copies of them:
// features/scripts/architecture_typography.py and architecture-loop.py each refuse what a scenario adds.

Then(
  'the typography check refuses each inserted fragment with its reason',
  function (table: { hashes(): { fragment: string; reason: string }[] }) {
    const path = join(ROOT, 'docs/diagrams/architecture.svg');
    const typography = 'features/scripts/architecture_typography.py';
    execFileSync('python3', ['-B', typography, path], { cwd: ROOT });
    const original = readFileSync(path, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'architecture-typography-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const specimen = join(dir, 'diagram.svg');
    for (const { fragment, reason } of table.hashes()) {
      writeFileSync(specimen, original.replace('</svg>', fragment + '</svg>'));
      const run = spawnSync('python3', ['-B', typography, specimen], { cwd: ROOT, encoding: 'utf8' });
      assert.ifError(run.error);
      assert.equal(run.status, 1, fragment);
      assert.ok(run.stderr.includes(reason), `${fragment}: expected "${reason}" in ${run.stderr}`);
    }
  },
);

function refuseBrokenOverview(
  world: ArchitectWorld,
  overview: string,
  reason: string,
  mutate: (source: string) => string,
): void {
  assert.ok([...MARKED, ...UNMARKED].includes(overview), `not a view of the README: ${overview}`);
  execFileSync('python3', loopArguments(), { cwd: ROOT });
  const dir = mkdtempSync(join(tmpdir(), 'architecture-overview-'));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const specimen = join(dir, 'overview.svg');
  const original = readFileSync(join(ROOT, overview), 'utf8');
  const broken = mutate(original);
  assert.notEqual(broken, original);
  writeFileSync(specimen, broken);
  const run = spawnSync('python3', loopArguments({ [overview]: specimen }), { cwd: ROOT, encoding: 'utf8' });
  assert.ifError(run.error);
  assert.equal(run.status, 1, `${overview} must be refused: ${reason}`);
  assert.ok(run.stderr.includes(reason), `${overview}: expected "${reason}" in ${run.stderr}`);
}

Then(
  'the architecture diagram validator refuses the overview {string} broken with {string}, because {string}',
  function (this: ArchitectWorld, overview: string, fragment: string, reason: string) {
    refuseBrokenOverview(this, overview, reason, (original) =>
      original.replace('</svg>', fragment + '</svg>'),
    );
  },
);

Then(
  'the architecture diagram validator refuses the overview {string} broken inside its motion with {string}, because {string}',
  function (this: ArchitectWorld, overview: string, fragment: string, reason: string) {
    refuseBrokenOverview(this, overview, reason, (original) => {
      assert.equal(original.split('<g class="motion">').length, 2, `${overview} holds one group of motion`);
      return original.replace('<g class="motion">', `<g class="motion">${fragment}`);
    });
  },
);

Then(
  'the architecture diagram validator refuses the overview {string} with {string} replaced by {string}, because {string}',
  function (this: ArchitectWorld, overview: string, from: string, to: string, reason: string) {
    // A cell writes a new line as \n: the scale is one line per declaration.
    const [was, now] = [from, to].map((text) => text.replaceAll('\\n', '\n'));
    refuseBrokenOverview(this, overview, reason, (original) => {
      assert.equal(original.split(was!).length, 2, `${overview} holds "${from}" once`);
      return original.replace(was!, now!);
    });
  },
);

Then(
  'the architecture diagram validator refuses an explanation of a feature without its Spec write verification',
  function (this: ArchitectWorld) {
    refuseBrokenOverview(
      this,
      FEATURE,
      'the feature explanation must show that the host checks, by its digest, that each file Spec writes arrived complete',
      (original) =>
        original.replaceAll(
          'checks, by its digest, that each file Spec writes arrived complete',
          'tracks each write',
        ),
    );
  },
);

Then(
  'the architecture diagram validator rejects each inserted fragment',
  function (table: { raw(): string[][] }) {
    const path = join(ROOT, 'docs/diagrams/architecture.svg');
    execFileSync('python3', ['-B', 'features/scripts/architecture-loop.py', path], { cwd: ROOT });
    const original = readFileSync(path, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'architecture-diagram-'));
    this.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const specimen = join(dir, 'diagram.svg');
    for (const [fragment] of table.raw()) {
      assert.ok(fragment, 'expected an SVG fragment');
      writeFileSync(specimen, original.replace('</svg>', fragment + '</svg>'));
      const run = spawnSync('python3', ['-B', 'features/scripts/architecture-loop.py', specimen], {
        cwd: ROOT,
      });
      assert.ifError(run.error);
      assert.equal(run.status, 1, fragment);
    }
  },
);
