import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { Given, ROOT, Then, When, stored } from './helpers.js';

const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
/** The programs that a job starts from the files of main. */
const PROGRAM = /^(?:\.github|scripts|rattle)\/.*\.py$/;
const gitEnv = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };

/** A workflow, as far as this rule reads it. A job that calls another workflow has no step. */
const Step = z.object({
  uses: z.string().optional(),
  run: z.string().optional(),
  'working-directory': z.string().optional(),
  with: z.object({ path: z.string().optional() }).optional(),
});
type Step = z.infer<typeof Step>;
const Workflow = z.object({
  jobs: z.record(z.string(), z.object({ steps: z.array(Step).optional() })),
});

/** What each action does with its input `path`: it writes there, or takes the files that the job wrote there. */
const WRITES = /^actions\/(?:checkout|download-artifact|cache(?:\/(?:restore|save))?)@/;
const TAKES = /^actions\/upload-artifact@/;
/** A command that makes folders, up to its end: `mkdir`, and `install` with `-d`. */
const MAKES = /\b(?:mkdir|install(?=[^\n;|&]*\s-d\b))\s+([^\n;|&)]*)/g;
/** The options of the two, with the word that the first three take. */
const OPTIONS = /(?:^|\s)(?:-[mog]\s+\S+|-\S+)/g;

/** The paths of a step that it writes, or that its job wrote: an artifact is made of a folder that is there. */
function pathsOf({ uses = '', run = '', with: given, 'working-directory': at = '' }: Step): string[] {
  const paths = (given?.path ?? '').split('\n').filter((path) => path !== '');
  const made = [...run.matchAll(MAKES)].flatMap(([, words]) =>
    words!
      .replace(OPTIONS, ' ')
      .split(/\s+/)
      .map((word) => word.replace(/["']/g, ''))
      .filter((word) => word !== '')
      .map((word) => (/^[/~$]/.test(word) ? word : posix.join(at, word))),
  );
  if (paths.length === 0) return made;
  if (TAKES.test(uses)) return paths.filter((path) => path.endsWith('/'));
  assert.match(uses, WRITES, `whether ${uses} writes at its path is not said here`);
  return paths;
}

/** A path as a file of the checkout is named; none for a path elsewhere, or one that a step gives while it runs. */
function inCheckout(path: string): string[] {
  const inside = path.replace(/^(?:\$\{\{ github\.workspace \}\}|\$\{?GITHUB_WORKSPACE\}?)\//, '');
  const name = posix.normalize(inside).replace(/\/$/, '');
  return /^[/~]|\$/.test(name) ? [] : [name];
}

/** The folders of its checkout that a workflow writes. */
function written(workflow: string): string[] {
  const jobs = Object.values(Workflow.parse(parse(workflow)).jobs);
  return jobs.flatMap(({ steps = [] }) => steps.flatMap(pathsOf)).flatMap(inCheckout);
}

/** Those that a program makes: each path that it names, in a text that makes a folder. */
const made = (program: string): string[] =>
  program.includes('.mkdir(')
    ? [...program.matchAll(/\bPath\((["'])(.+?)\1\)/g)].flatMap(([, , path]) => inCheckout(path!))
    : [];

/** The files at the place of this folder, in it, or in the place of a folder above it. */
const standing = (files: string[], folder: string): string[] =>
  files.filter((file) => `${file}/`.startsWith(`${folder}/`) || `${folder}/`.startsWith(`${file}/`));

interface Found {
  jobs: string[];
  programs: string[];
  /** The files that stand where a job writes, with the folder that each one is in the way of. */
  files: string[];
}

function look(root: string): Found {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: root,
    env: gitEnv,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
    .split('\0')
    .filter((name) => name !== '');
  const read = (names: RegExp): string[] =>
    files.filter((name) => names.test(name)).map((name) => readFileSync(join(root, name), 'utf8'));
  const jobs = read(WORKFLOW).flatMap(written);
  const programs = read(PROGRAM).flatMap(made);
  const folders = [...jobs, ...programs];
  return { jobs, programs, files: [...new Set(folders.flatMap((folder) => standing(files, folder)))] };
}

When('I look for the files of the repository that stand where its jobs write', function () {
  this.state['written folders'] = look(ROOT);
});

When('I look for the files of that repository that stand where its jobs write', function () {
  this.state['written folders'] = look(stored<string>(this, 'written repository'));
});

Then(
  /^"([^"]+)" and "([^"]+)" are among the folders that the (jobs write|programs make)$/,
  function (one: string, other: string, who: string) {
    const found = stored<Found>(this, 'written folders');
    const folders = who === 'jobs write' ? found.jobs : found.programs;
    assert.deepEqual(
      [one, other].filter((folder) => !folders.includes(folder)),
      [],
      `the folders read are ${folders.join(', ')}`,
    );
  },
);

Then('no file is found there', function () {
  assert.deepEqual(stored<Found>(this, 'written folders').files, []);
});

Then('the file {string} is found there', function (file: string) {
  assert.deepEqual(stored<Found>(this, 'written folders').files, [file]);
});

/** A workflow of one job with these steps, beside a job that calls another workflow. */
const workflowOf = (steps: Step[]): string =>
  stringify({ jobs: { called: { uses: './.github/workflows/other.yml' }, one: { steps } } });
const withPath = (uses: string, paths: string): string =>
  workflowOf([paths === '' ? { uses } : { uses, with: { path: paths.split(', ').join('\n') } }]);

Given(
  'a repository whose jobs write {string}, {string} and {string}, which holds the file {string}',
  function (given: string, taken: string, folder: string, file: string) {
    const root = mkdtempSync(join(tmpdir(), 'aos-written-folders-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: root, env: gitEnv });
    const put = (name: string, text: string): void => {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    };
    put(
      '.github/workflows/one.yml',
      workflowOf([
        { uses: 'actions/upload-artifact@v0', with: { path: `${given}/` } },
        { uses: 'actions/download-artifact@v0', with: { path: taken } },
      ]),
    );
    put('scripts/one.py', `FOLDER = Path("${folder}")\nFOLDER.mkdir()\n`);
    put(file, 'committed\n');
    this.state['written repository'] = root;
  },
);

Then(
  'a workflow whose step is {string} with the path {string} writes {string} in its checkout',
  function (uses: string, paths: string, folders: string) {
    assert.equal(written(withPath(uses, paths)).join(', '), folders);
  },
);
Then(
  'a workflow whose step is {string} with the path {string} is refused, by the name of the action',
  function (uses: string, paths: string) {
    const workflow = withPath(uses, paths);
    assert.throws(() => written(workflow), {
      name: 'AssertionError',
      message: `whether ${uses} writes at its path is not said here`,
    });
  },
);
Then(
  'a workflow whose step runs {string} in {string} writes {string} in its checkout',
  function (run: string, folder: string, folders: string) {
    const step = folder === '' ? { run } : { run, 'working-directory': folder };
    assert.equal(written(workflowOf([step])).join(', '), folders);
  },
);
Then(
  'a program of the text {string} makes {string} in its checkout',
  function (text: string, folders: string) {
    assert.equal(made(text).join(', '), folders);
  },
);
