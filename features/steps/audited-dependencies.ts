import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ROOT, Then } from './helpers.js';

/** What `npm audit` at the root reads, against what the tree holds (features/repository/audited-dependencies.feature). */

interface Manifest {
  workspaces?: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
interface Tree {
  files: string[];
  manifests: Record<string, Manifest>;
  lock: { packages: Record<string, Manifest> };
}

const LOCK = 'package-lock.json';
/** The files in which a package manager of JavaScript writes the versions it installs. */
const LOCKS = new Set([
  LOCK,
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
]);
const KINDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

const json = <T>(path: string): T => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as T;

function committed(): Tree {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
  const named = files.filter((file) => basename(file) === 'package.json');
  return {
    files,
    manifests: Object.fromEntries(named.map((file) => [file, json<Manifest>(file)])),
    lock: json(LOCK),
  };
}

/** The dependencies a manifest declares, with their kind, in one order: what the lock must repeat for its folder. */
const declared = (manifest: Manifest | undefined): string[] =>
  KINDS.flatMap((kind) =>
    Object.entries(manifest?.[kind] ?? {}).map(([name, range]) => `${kind} ${name} ${range}`),
  ).sort();

function assertAudited({ files, manifests, lock }: Tree): void {
  assert.deepEqual(
    files.filter((file) => LOCKS.has(basename(file))),
    [LOCK],
    'the audit reads one lock',
  );
  const workspaces = manifests['package.json']!.workspaces!;
  for (const [file, manifest] of Object.entries(manifests)) {
    const wanted = declared(manifest);
    if (wanted.length === 0) continue;
    const folder = dirname(file) === '.' ? '' : dirname(file);
    assert.ok(
      folder === '' || workspaces.includes(folder),
      `${file} depends on packages and is no workspace`,
    );
    assert.deepEqual(declared(lock.packages[folder]), wanted, `the lock does not hold what ${file} declares`);
  }
}

Then(
  'the tree has the lock {string} alone, and every package with dependencies is held by it',
  function (name: string) {
    assert.equal(name, LOCK);
    assertAudited(committed());
  },
);

const CHANGES: Record<string, (tree: Tree) => void> = {
  'a second lock of npm': ({ files }) => files.push(`bench/${LOCK}`),
  'a shrinkwrap of npm': ({ files }) => files.push('npm-shrinkwrap.json'),
  'a lock of another package manager': ({ files }) => files.push('tools/new/pnpm-lock.yaml'),
  'a package that is no workspace': ({ manifests }) => {
    manifests['tools/new/package.json'] = { devDependencies: { hono: '4.0.0' } };
  },
  'a workspace that the lock does not hold': ({ lock }) => delete lock.packages['bench'],
  'a workspace whose dependencies the lock lacks': ({ manifests }) => {
    manifests['bench/package.json'] = { ...manifests['bench/package.json'], dependencies: { hono: '4.0.0' } };
  },
};

Then('the lists of the tree with {} are refused', function (change: string) {
  const make = CHANGES[change];
  assert.ok(make !== undefined, `no change named "${change}"`);
  const tree = committed();
  make(tree);
  assert.throws(() => assertAudited(tree), assert.AssertionError);
});
