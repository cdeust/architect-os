import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { architectureImages, loadSources, type Sources } from '../support/architecture-image.js';
import {
  MODEL_DIR,
  MODEL_EVIDENCE,
  MODEL_TREE,
  SyntheticModelRefused,
  loadSyntheticModel,
  modelDefects,
  modelOf,
  realNamesIn,
} from '../support/diagram-model.js';
import { loadPlaybook } from '../support/playbook-file.js';
import { playbookView } from '../support/playbook-image.js';
import { renamedRows } from '../support/roadmap-rows.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The scenarios of features/arch/diagram-model.feature: the synthetic model of the views (journal §227) loads through
// its one helper, the generators draw it, a broken copy is refused by its name, and no scenario of the views names a
// brick or a gap row of architect-os.

type Json = Record<string, unknown>;

interface ModelCopy {
  /** The files as read, with bricks a scenario may add to. */
  files: Omit<Sources, 'bricks'> & { bricks: Map<string, unknown> };
  playbook: unknown;
  manifest: unknown;
}

const modelCopy = (world: Parameters<typeof stored>[0]) => stored<ModelCopy>(world, 'syntheticModel');

Given('the files of the synthetic model, as committed', function () {
  const dir = join(ROOT, MODEL_DIR);
  const files = loadSources(dir);
  this.state['syntheticModel'] = {
    files: {
      ...files,
      frame: structuredClone(files.frame),
      overview: structuredClone(files.overview),
      bricks: new Map([...files.bricks].map(([name, value]) => [name, structuredClone(value)])),
      explanations: new Map([...files.explanations].map(([name, value]) => [name, structuredClone(value)])),
      roadmap: files.roadmap.map((row) => ({ ...row })),
    },
    playbook: structuredClone(loadPlaybook(dir)),
    manifest: JSON.parse(readFileSync(join(dir, MODEL_TREE), 'utf8')) as unknown,
  } satisfies ModelCopy;
});

Then(
  'the synthetic model loads, the views and the view of the playbook are drawn from it, and it lacks nothing',
  function () {
    const c = modelCopy(this);
    const model = modelOf(c.files, c.playbook, c.manifest, ROOT);
    assert.deepEqual(modelDefects(model), []);
    assert.deepEqual(loadSyntheticModel(ROOT).sources.roadmap, model.sources.roadmap);
    const views = architectureImages(model.sources);
    assert.ok(views.size >= 3, 'the views of the model are not drawn');
    assert.ok(playbookView(model.sources, model.playbook).startsWith('<svg'));
  },
);

// Broken copies of the model.

function brick(c: ModelCopy, id: string): Json {
  const value = c.files.bricks.get(`${id}.json`);
  assert.ok(value && typeof value === 'object', `no brick ${id}`);
  return value as Json;
}

/**
 * A brick turned ready, as a pull request that builds it does: a row leaves the roadmap when no other brick holds it, and
 * a gap row that stays takes the name of a brick that does.
 */
function ready(c: ModelCopy, id: string): void {
  const b = brick(c, id);
  for (const key of ['gap', 'roadmap', 'reason']) delete b[key];
  b['status'] = 'ready';
  b['evidence'] = [MODEL_EVIDENCE];
  dropOrphanRows(c);
}

function dropOrphanRows(c: ModelCopy): void {
  const bricks = [...c.files.bricks.values()] as Json[];
  const held = (key: 'gap' | 'roadmap', value: string) =>
    bricks.some((b) => Array.isArray(b[key]) && (b[key] as string[]).includes(value));
  const kept = c.files.roadmap.filter((row) =>
    row.mark === 'gap' ? held('gap', row.id) : held('roadmap', row.label),
  );
  c.files = { ...c.files, roadmap: renamedRows(kept, bricks) };
}

function manifestFiles(c: ModelCopy): Json {
  return (c.manifest as { files: Json }).files;
}

const BREAKS: Record<string, (c: ModelCopy) => void> = {
  'a manifest that is not an object': (c) => void (c.manifest = ['package.json']),
  'a manifest with an unknown key': (c) => void ((c.manifest as Json)['directories'] = ['ci']),
  'a manifest whose files are a list': (c) => void ((c.manifest as Json)['files'] = ['package.json']),
  'a path that leaves the model': (c) => void (manifestFiles(c)['../package.json'] = '{}'),
  'an absolute path': (c) => void (manifestFiles(c)['/etc/hosts'] = ''),
  'a directory given as a file': (c) => void (manifestFiles(c)['ci/'] = ''),
  'the shapes of a credential copied in the model': (c) =>
    void (manifestFiles(c)['.github/claude-review/credential-shapes.json'] = '[]'),
  'a file that is a directory too': (c) => void (manifestFiles(c)['ci'] = ''),
  'a file without its text': (c) => void (manifestFiles(c)['ci/fx-gate.yml'] = 7),
  'no brick marked n/a': (c) => {
    for (const [name, value] of c.files.bricks)
      if ((value as Json)['status'] === 'n/a') ready(c, name.replace(/\.json$/, ''));
  },
  'no brick marked next': (c) => {
    for (const [name, value] of c.files.bricks)
      if ((value as Json)['status'] === 'next') ready(c, name.replace(/\.json$/, ''));
  },
  'no gap id held by two bricks': (c) => ready(c, 'fx-build-second'),
  'no gap id of two digits': (c) => ready(c, 'fx-build-gap'),
  'no practice cited by one brick alone': (c) => {
    // Every brick gets a twin of its practice and its mark, in a free slot of its card, holding no component.
    const taken = new Set(
      [...c.files.bricks.values()].map((b) => `${(b as Json)['anchor']}#${(b as Json)['slot']}`),
    );
    for (const [name, value] of [...c.files.bricks]) {
      const twin = structuredClone(value) as Json;
      delete twin['components'];
      delete twin['beyond'];
      let slot = 0;
      while (taken.has(`${twin['anchor']}#${slot}`)) slot += 1;
      taken.add(`${twin['anchor']}#${slot}`);
      twin['slot'] = slot;
      c.files.bricks.set(name.replace(/\.json$/, '-twin.json'), twin);
    }
  },
  'no practice cited by two bricks': (c) => {
    const none = { name: 'none', reason: 'a scenario took its practice away' };
    brick(c, 'fx-learn-spare')['practice'] = none;
    brick(c, 'fx-build-second')['practice'] = none;
  },
  'no brick of no practice': (c) => {
    for (const value of c.files.bricks.values()) {
      const b = value as Json;
      if ((b['practice'] as Json)['name'] === 'none') b['practice'] = { name: 'Hooks', pages: 'p. 40-43' };
    }
  },
  'one beyond entry': (c) => void delete brick(c, 'fx-ship-core')['beyond'],
  'the evidence left out of the manifest': (c) => void delete manifestFiles(c)[MODEL_EVIDENCE],
  'a brick the views refuse': (c) => void (brick(c, 'fx-ship-core')['status'] = 'done'),
  'a playbook the view refuses': (c) =>
    void (((c.playbook as Json)['edges'] as Json[])[0]!['kind'] = 'maybe'),
};

When('the synthetic model is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no defect named "${defect}"`);
  change(modelCopy(this));
});

Then('the synthetic model is refused, including: {}', function (reason: string) {
  const c = modelCopy(this);
  let reasons: string[] = [];
  try {
    modelOf(c.files, c.playbook, c.manifest, ROOT);
  } catch (error) {
    if (!(error instanceof SyntheticModelRefused)) throw error;
    reasons = error.reasons;
  }
  assert.ok(reasons.length > 0, 'the broken model was not refused');
  assert.ok(
    reasons.some((r) => r.includes(reason)),
    `"${reason}" is not among:\n${reasons.join('\n')}`,
  );
});

// No scenario of the views names what architect-os holds.

/** The feature files and the step files of the views whose scenarios change or break a copy. */
const SCENARIO_FILES = [
  'features/arch/architecture-diagram.feature',
  'features/arch/overview-diagram.feature',
  'features/arch/explanation-diagrams.feature',
  'features/arch/playbook-diagram.feature',
  'features/arch/diagram-model.feature',
  'features/steps/architecture-diagram.ts',
  'features/steps/architecture-merge.ts',
  'features/steps/catalogue-diagram.ts',
  'features/steps/explanation-diagram.ts',
  'features/steps/overview-diagram.ts',
  'features/steps/view-contrast.ts',
  'features/steps/playbook-diagram.ts',
  'features/steps/playbook-merge.ts',
  'features/steps/playbook-broken.ts',
  'features/support/architecture-breaks.ts',
  'features/support/architecture-copy.ts',
  'features/support/diagram-model.ts',
  'features/support/playbook-copy.ts',
];

function committedNames(): { bricks: string[]; gaps: string[] } {
  const bricks = readdirSync(join(ROOT, 'docs', 'diagrams', 'architecture', 'bricks')).map((name) =>
    name.replace(/\.json$/, ''),
  );
  const gaps = loadSources(ROOT)
    .roadmap.filter((row) => row.mark === 'gap')
    .map((row) => row.id);
  assert.ok(bricks.length > 0);
  return { bricks, gaps };
}

Then(
  'the scenarios of the views and their steps name no brick and no gap row of the committed files',
  function () {
    const { bricks, gaps } = committedNames();
    const found = SCENARIO_FILES.flatMap((path) =>
      realNamesIn(readFileSync(join(ROOT, path), 'utf8'), bricks, gaps).map((name) => `${path}: ${name}`),
    );
    assert.deepEqual(found, []);
  },
);

Then(
  'a text that names the brick {string} as {string} is found, as {string}',
  function (id: string, text: string, finding: string) {
    assert.deepEqual(realNamesIn(text, [id], []), [finding]);
    assert.deepEqual(realNamesIn(text.replaceAll(id, `${id}x`), [id], []), []);
  },
);

Then('a text that names the gap row {string} is found, and a longer id is not', function (id: string) {
  assert.deepEqual(realNamesIn(`| gap ${id} |`, [], [id]), [`the gap row ${id}`]);
  assert.deepEqual(realNamesIn(`| gap ${id}0 |`, [], [id]), []);
  assert.deepEqual(realNamesIn(`| gap X${id} |`, [], [id]), []);
  assert.deepEqual(realNamesIn(`| gap A-${id} |`, [], [id]), []);
});
