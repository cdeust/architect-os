import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ROOT, Then } from './helpers.js';

interface Workflow {
  jobs: Record<string, { steps?: { uses?: string; run?: string; with?: Record<string, unknown> }[] }>;
}
/** What each action does with its input `path`: it writes there, or takes the files that are there. */
const WRITES = /^actions\/(?:checkout|download-artifact)@/;
const TAKES = /^actions\/upload-artifact@/;
/** A path that a step or the runner gives is no name that a commit can choose. */
const named = (path: string): boolean => path !== '' && !/^\/|\$|"/.test(path);

/** The folders of the checkout that the jobs of a workflow write. */
const writtenBy = (workflow: Workflow): string[] =>
  Object.values(workflow.jobs)
    .flatMap(({ steps = [] }) => steps)
    .flatMap(({ uses = '', run = '', with: given = {} }) => {
      const paths = String(given['path'] ?? '').split('\n');
      const made = [...run.matchAll(/\bmkdir (?:-p )?(\S+)/g)].map(([, path]) => path!);
      if (WRITES.test(uses)) return paths;
      return TAKES.test(uses) ? paths.filter((path) => path.endsWith('/')) : made;
    })
    .filter(named)
    .map((path) => path.replace(/\/$/, ''));

/** Those that a program of the CI makes: a path it names, in a text that makes a folder. */
const madeBy = (program: string): string[] =>
  program.includes('.mkdir(')
    ? [...program.matchAll(/\bPath\("([^"]+)"\)/g)].map(([, path]) => path!).filter(named)
    : [];

/** The files at this path, in it, or in the place of a folder above it. */
const standing = (files: readonly string[], folder: string): string[] =>
  files.filter((file) => `${file}/`.startsWith(`${folder}/`) || `${folder}/`.startsWith(`${file}/`));

Then(
  'the folders that the jobs of the CI write are free, {string} and {string} among them',
  function (one: string, other: string) {
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
      .split('\0')
      .filter(Boolean);
    const read = (pattern: RegExp): string[] =>
      files.filter((file) => pattern.test(file)).map((file) => readFileSync(join(ROOT, file), 'utf8'));
    const folders = new Set([
      ...read(/^\.github\/workflows\/[^/]+\.yml$/).flatMap((text) => writtenBy(parse(text) as Workflow)),
      ...read(/^(?:\.github|scripts)\/.*\.py$/).flatMap(madeBy),
    ]);
    assert.deepEqual(
      [one, other].filter((folder) => !folders.has(folder)),
      [],
    );
    assert.deepEqual(
      [...folders].flatMap((folder) => standing(files, folder)),
      [],
    );
  },
);

Then('the folder {string} is taken by the file {string}', function (folder: string, file: string) {
  assert.deepEqual(standing([file], folder), [file]);
});
Then('the folder {string} is not taken by the file {string}', function (folder: string, file: string) {
  assert.deepEqual(standing([file], folder), []);
});

const STEPS = `
jobs:
  called:
    uses: ./.github/workflows/other.yml
  one:
    steps:
      - run: 'true'
      - uses: actions/checkout@v0
      - uses: actions/checkout@v0
        with: { path: second }
      - uses: actions/setup-node@v0
        with: { path: kept/ }
      - uses: actions/upload-artifact@v0
        with: { path: "given/\\none.txt\\nlast/of/it/\\n" }
      - uses: actions/upload-artifact@v0
        with: { path: "\${{ runner.temp }}/x/" }
      - uses: actions/upload-artifact@v0
        with: { path: /tmp/x/ }
      - uses: actions/download-artifact@v0
        with: { path: taken }
      - uses: actions/download-artifact@v0
        with: { path: "\${{ steps.a.outputs.path }}" }
      - run: |
          mkdir made
          mkdir "$RUNNER_TEMP/x" /tmp/y
`;
const PROGRAM = 'out = Path("written")\nelse_ = Path("/etc/x")\nout.mkdir()\n';
Then('of these steps and of this program the folders {string} are read', function (folders: string) {
  const read = [...writtenBy(parse(STEPS) as Workflow), ...madeBy(PROGRAM)];
  assert.deepEqual(read.sort(), folders.split(' '));
  // A program that makes no folder only reads the paths it names.
  assert.deepEqual(madeBy(PROGRAM.replace('mkdir', 'exists')), []);
});
