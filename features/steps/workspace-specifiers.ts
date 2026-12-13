// features/descriptive/workspace-specifiers.feature: the `paths` of tsconfig.base.json against the exports of the
// workspace packages. The rule is read from the files themselves: the workspaces of the root package.json, the
// `exports` of each, and the one `paths` table tsx applies to the suite (cucumber.mjs, TSX_TSCONFIG_PATH: the
// configuration of features/ extends the base and adds no path of its own).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Given, ROOT, stored, Then, When } from './helpers.js';

type Paths = Readonly<Record<string, readonly string[]>>;

/** An export of a workspace package that names one of its sources: the specifier, and that source from the root. */
interface SourceExport {
  readonly specifier: string;
  readonly source: string;
}

const json = (file: string): unknown => JSON.parse(readFileSync(join(ROOT, file), 'utf8'));

/** The source an export target names: the file itself, or the source its build comes from; undefined for any other file. */
function sourceOf(target: string): string | undefined {
  const built = /^\.\/dist\/(src\/.+)\.js$/.exec(target);
  if (built) return built[1] + '.ts';
  return /^\.\/src\/.+\.ts$/.test(target) ? target.slice(2) : undefined;
}

/** Every export of every workspace of the root manifest that names a source, in the order of the files. */
function sourceExports(): SourceExport[] {
  const found: SourceExport[] = [];
  for (const directory of (json('package.json') as { workspaces: string[] }).workspaces) {
    const manifest = json(join(directory, 'package.json')) as {
      name: string;
      exports?: Record<string, string | { default: string }>;
    };
    for (const [subpath, entry] of Object.entries(manifest.exports ?? {})) {
      const source = sourceOf(typeof entry === 'string' ? entry : entry.default);
      if (source === undefined) continue;
      found.push({ specifier: join(manifest.name, subpath), source: join(directory, source) });
    }
  }
  return found;
}

/**
 * The file `paths` gives a specifier, from the root: the one target of its exact key. undefined without that key, and
 * when the key gives anything but one target: with a second, which file is loaded would depend on what the disk holds.
 * A pattern maps nothing here: it would also give a name to a module its package does not export, which plain Node
 * refuses where the suite would load it.
 */
function mapped(paths: Paths, specifier: string): string | undefined {
  const targets = paths[specifier];
  return targets?.length === 1 ? normalize(targets[0]!) : undefined;
}

/** What the table gets wrong, in order: the exports it does not map to their own source, then the keys no export names. */
function refused(paths: Paths, exports: readonly SourceExport[]): string[] {
  const named = new Set(exports.map(({ specifier }) => specifier));
  return [
    ...exports.filter(({ specifier, source }) => mapped(paths, specifier) !== source).map((e) => e.specifier),
    ...Object.keys(paths).filter((key) => !named.has(key)),
  ];
}

const CONTEXT = '@architect-os/sandbox/runtime-context';

/** The broken copies of the `paths` table, by the name the feature gives them. */
const CHANGES: Readonly<Record<string, (paths: Paths) => Paths>> = {
  'without the entry of one subpath of the sandbox': ({ [CONTEXT]: _, ...rest }) => rest,
  'with one subpath of the sandbox aimed at the build': (paths) => ({
    ...paths,
    [CONTEXT]: ['./packages/sandbox/dist/src/runtime-context.js'],
  }),
  'with a second target after the source of the contracts': (paths) => ({
    ...paths,
    '@architect-os/contracts': [
      ...paths['@architect-os/contracts']!,
      './packages/contracts/dist/src/index.js',
    ],
  }),
  'without the entry of the sandbox': ({ '@architect-os/sandbox': _, ...rest }) => rest,
  'with one subpath of the sandbox mapped to another source': (paths) => ({
    ...paths,
    '@architect-os/sandbox/step-admission': ['./packages/sandbox/src/step-admission-issuer.ts'],
  }),
  'with a pattern in place of the entry of one subpath': ({ [CONTEXT]: _, ...rest }) => ({
    ...rest,
    '@architect-os/sandbox/*': ['./packages/sandbox/src/*.ts'],
  }),
  'with an entry for a module the sandbox does not export': (paths) => ({
    ...paths,
    '@architect-os/sandbox/authority-floor': ['./packages/sandbox/src/authority-floor.ts'],
  }),
};

Given(
  'the exports of the workspace packages and the paths of the base TypeScript configuration',
  function () {
    const base = json('tsconfig.base.json') as { compilerOptions: { paths: Paths; baseUrl?: string } };
    // The targets are read from the directory of the file: a base URL would move them.
    assert.equal(base.compilerOptions.baseUrl, undefined);
    this.state['paths'] = base.compilerOptions.paths;
    this.state['exports'] = sourceExports();
  },
);

Then(
  'every export that names a source of its package is mapped to that source, and nothing else is',
  function () {
    const exports = stored<SourceExport[]>(this, 'exports');
    // Not vacuous: the two entries and the subpaths of the sandbox that the tools import are among them.
    const specifiers = exports.map(({ specifier }) => specifier);
    for (const expected of [
      '@architect-os/contracts',
      '@architect-os/sandbox',
      '@architect-os/sandbox/step-admission-issuer',
    ])
      assert.ok(specifiers.includes(expected), `${expected} is not among the exports read`);
    assert.deepEqual(refused(stored<Paths>(this, 'paths'), exports), []);
  },
);

Then(
  'importing each mapped specifier gives the module that importing its source file gives',
  async function () {
    for (const { specifier, source } of stored<SourceExport[]>(this, 'exports')) {
      const byName: unknown = await import(specifier);
      const byFile: unknown = await import(pathToFileURL(join(ROOT, source)).href);
      // A module namespace has no `toString`: compared here, never handed to the formatter of a failed assertion.
      assert.ok(byName === byFile, `${specifier} loads another instance than ${source}`);
    }
  },
);

When('the paths are changed: {}', function (change: string) {
  const broken = CHANGES[change];
  assert.ok(broken, `unknown change: ${change}`);
  this.state['paths'] = broken(stored<Paths>(this, 'paths'));
});

Then('the first specifier the rule refuses is {string}', function (specifier: string) {
  assert.equal(refused(stored<Paths>(this, 'paths'), stored<SourceExport[]>(this, 'exports'))[0], specifier);
});
