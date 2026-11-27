import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The decidable form of « a change of code that leaves its diagram as it was » (journal, §123): every component of
// the tree is named by one group of the image of the architecture, and every name is a component.

/** The single components and the folders whose entries are components (COMPONENT of .dependency-cruiser.cjs, packages/*). */
const SINGLE = ['gateway', 'data'];
const FOLDERS = ['services', 'modules', 'tools', 'packages'];

const directory = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** The components of the tree at `root`, sorted. */
export function componentsOf(root: string): string[] {
  return [
    ...SINGLE.filter((name) => directory(join(root, name))),
    ...FOLDERS.flatMap((folder) =>
      directory(join(root, folder))
        ? readdirSync(join(root, folder))
            .filter((name) => !name.startsWith('.') && directory(join(root, folder, name)))
            .map((name) => `${folder}/${name}`)
        : [],
    ),
  ].sort();
}

/** The component paths each group of the image names, one entry per group. */
const named = (svg: string): string[][] =>
  [...svg.matchAll(/<g\b[^>]*\sdata-components="([^"]*)"/g)].map((match) =>
    (match[1] as string).split(' ').filter((name) => name !== ''),
  );

/** What the gate refuses: a component without its group, a name that is not a component, a component named twice. */
export function diagramDefects(components: readonly string[], svg: string): string[] {
  const names = named(svg).flat();
  const count = (name: string) => names.filter((other) => other === name).length;
  return [
    ...components.filter((name) => count(name) === 0).map((name) => `${name} has no group in the image`),
    ...[...new Set(names)]
      .filter((name) => !components.includes(name))
      .map((name) => `the image names ${name}, which is not a component`),
    ...components
      .filter((name) => count(name) > 1)
      .map((name) => `${name} is named by ${count(name)} groups of the image`),
  ];
}

interface Copy {
  components: string[];
  svg: string;
}
const copyOf = (world: Parameters<typeof stored>[0]) => stored<Copy>(world, 'diagramCopy');

Given('the components of the tree and the committed image of the architecture', function () {
  this.state['diagramCopy'] = {
    components: componentsOf(ROOT),
    svg: readFileSync(join(ROOT, 'docs', 'diagrams', 'architecture.svg'), 'utf8'),
  } satisfies Copy;
});

const BREAKS: Record<string, (copy: Copy) => void> = {
  'a component added to the tree without its group': (copy) => void copy.components.push('tools/new-tool'),
  'the attribute of the group of data removed': (copy) =>
    void (copy.svg = copy.svg.replace(' data-components="data"', '')),
  'a group that names a component the tree has not': (copy) =>
    void (copy.svg = copy.svg.replace('data-components="data"', 'data-components="data modules/gone"')),
  'a component named by two groups': (copy) =>
    void (copy.svg = copy.svg.replace('data-components="data"', 'data-components="data gateway"')),
  'a component removed from the tree, its group kept': (copy) =>
    void (copy.components = copy.components.filter((name) => name !== 'tools/watch')),
};

When('the diagram copy is broken with {}', function (defect: string) {
  const change = BREAKS[defect];
  assert.ok(change, `no defect named "${defect}"`);
  change(copyOf(this));
});

Then('every component has its group in the image, and every group names a component', function () {
  const { components, svg } = copyOf(this);
  assert.deepEqual(diagramDefects(components, svg), []);
});

Then('the diagram copy is refused, because {string}', function (reason: string) {
  const { components, svg } = copyOf(this);
  assert.deepEqual(diagramDefects(components, svg), [reason]);
});

Then('the components of the tree include {string}', function (names: string) {
  const { components } = copyOf(this);
  for (const name of names.split(' ')) assert.ok(components.includes(name), `${name} is not read`);
  assert.ok(!components.some((name) => name.startsWith('.') || name.includes('/.')));
});
