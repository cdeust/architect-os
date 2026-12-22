import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Given, ROOT, Then, When, stored } from './helpers.js';

// The decidable form of « a change of code that leaves its diagram as it was » (journal, §129): every component of
// the tree is named by one group of the images of the catalogue, one per part, and every name is a component.

/** Parse the COMPONENT pattern of .dependency-cruiser.cjs into single components and parent folders (plus packages/*). */
function componentRoots(root: string): { single: string[]; folders: string[] } {
  const source = readFileSync(join(root, '.dependency-cruiser.cjs'), 'utf8');
  const match = /const\s+COMPONENT\s*=\s*'\^\(([^)]+)\)\/'/.exec(source);
  assert.ok(match, 'COMPONENT pattern not found in .dependency-cruiser.cjs');
  const single: string[] = [];
  const folders: string[] = ['packages'];
  for (const part of match[1]!.split('|')) {
    if (part.endsWith('/[^/]+')) folders.push(part.slice(0, -'/[^/]+'.length));
    else single.push(part);
  }
  return { single, folders };
}

/** The tracked components of the tree at `root`, read from `git ls-files -z` (untracked directories are ignored). */
export function componentsOf(root: string): string[] {
  const { single, folders } = componentRoots(root);
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((entry) => entry !== '');
  const found = new Set<string>();
  for (const file of tracked) {
    const parts = file.split('/');
    const top = parts[0]!;
    if (single.includes(top) && parts.length >= 2) {
      found.add(top);
    } else if (folders.includes(top) && parts.length >= 3 && !parts[1]!.startsWith('.')) {
      found.add(`${top}/${parts[1]!}`);
    }
  }
  return [...found].sort();
}

const SVG_PARSER = [
  'import json, sys, xml.etree.ElementTree as ET',
  'SVG = "{http://www.w3.org/2000/svg}"',
  'VISIBLE = {SVG + tag for tag in ("rect", "path", "text", "line", "polyline", "circle", "ellipse", "polygon")}',
  'root = ET.parse(sys.argv[1]).getroot()',
  'groups = []',
  'for node in root.iter(SVG + "g"):',
  '    if "data-components" in node.attrib:',
  '        names = [n for n in node.attrib["data-components"].split(" ") if n]',
  '        visible = any(child.tag in VISIBLE for child in node.iter())',
  '        groups.append({"names": names, "visible": visible})',
  'print(json.dumps(groups))',
].join('\n');

interface SvgGroup {
  names: string[];
  visible: boolean;
}

/**
 * The groups of the SVG carrying `data-components`, parsed as XML so comments and text never count. The parser reads
 * the image from a file, never from its stdin: Node on macOS left about one call in a hundred blocked on a pipe that
 * carried more than about 128 KiB, the parser waiting in `read()` and Node in `spawnSync` (journal §270). The file is
 * under tmpdir(), which `./aos` sets under the runtime root, and is removed whatever the parser does.
 */
function groupsOf(svg: string): SvgGroup[] {
  const dir = mkdtempSync(join(tmpdir(), 'aos-diagram-components-'));
  try {
    const image = join(dir, 'image.svg');
    writeFileSync(image, svg);
    return JSON.parse(
      execFileSync('python3', ['-I', '-B', '-c', SVG_PARSER, image], { encoding: 'utf8' }),
    ) as SvgGroup[];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What the gate refuses: a component without its group, a name that is not a component, a component named twice, or an empty group. */
export function diagramDefects(components: readonly string[], svg: string): string[] {
  const groups = groupsOf(svg);
  const empty = groups
    .filter((group) => !group.visible)
    .map((group) => `a group naming ${group.names.join(' ')} has no visible element`);
  const names = groups.filter((group) => group.visible).flatMap((group) => group.names);
  const count = (name: string) => names.filter((other) => other === name).length;
  return [
    ...empty,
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
  /** The images of the parts of the catalogue, one after the other under one root. */
  svg: string;
}
const copyOf = (world: Parameters<typeof stored>[0]) => stored<Copy>(world, 'diagramCopy');

/** What each image of a folder draws, one after the other: the reading below is of all of them together. */
const partsOf = (folder: string) =>
  readdirSync(folder)
    .sort()
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .join('\n');

Given('the components of the tree and the committed images of the catalogue', function () {
  this.state['diagramCopy'] = {
    components: componentsOf(ROOT),
    svg: `<svg xmlns="http://www.w3.org/2000/svg">${partsOf(join(ROOT, 'docs', 'diagrams', 'catalogue'))}</svg>`,
  } satisfies Copy;
});

const BREAKS: Record<string, (copy: Copy) => void> = {
  'a component added to the tree without its group': (copy) => void copy.components.push('tools/new-tool'),
  'the attribute of the group of data removed': (copy) =>
    void (copy.svg = copy.svg.replace(' data-components="data"', '')),
  'the attribute of the group of data moved into an XML comment': (copy) =>
    void (copy.svg = copy.svg
      .replace(' data-components="data"', '')
      .replace(
        /<\/svg>$/,
        '<!-- <g data-components="data"><rect x="0" y="0" width="1" height="1"/></g> --></svg>',
      )),
  'an empty group naming data': (copy) =>
    void (copy.svg = copy.svg
      .replace(' data-components="data"', '')
      .replace(/<\/svg>$/, '<g data-components="data"><title>empty</title></g></svg>')),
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

Then('the diagram copy is refused, including {string}', function (reason: string) {
  const { components, svg } = copyOf(this);
  const defects = diagramDefects(components, svg);
  assert.ok(defects.includes(reason), defects.join('\n'));
});

Then('the components of the tree include {string}', function (names: string) {
  const { components } = copyOf(this);
  for (const name of names.split(' ')) assert.ok(components.includes(name), `${name} is not read`);
  assert.ok(!components.some((name) => name.startsWith('.') || name.includes('/.')));
});

Then('an untracked directory under tools\\/ is ignored by the component reader', function () {
  const dir = mkdtempSync(join(tmpdir(), 'aos-diagram-git-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    writeFileSync(
      join(dir, '.dependency-cruiser.cjs'),
      readFileSync(join(ROOT, '.dependency-cruiser.cjs'), 'utf8'),
    );
    mkdirSync(join(dir, 'tools', 'tracked'), { recursive: true });
    writeFileSync(join(dir, 'tools', 'tracked', 'index.ts'), 'export {};\n');
    mkdirSync(join(dir, 'tools', 'untracked'), { recursive: true });
    writeFileSync(join(dir, 'tools', 'untracked', 'index.ts'), 'export {};\n');
    execFileSync('git', ['add', '.dependency-cruiser.cjs', 'tools/tracked/index.ts'], { cwd: dir });
    assert.deepEqual(componentsOf(dir), ['tools/tracked']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
