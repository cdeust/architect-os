import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { Given, ROOT, Then, When, stored } from './helpers.js';

const WORKFLOWS = '.github/workflows';
const gitEnv = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };

/** A workflow, as far as this rule reads it. A job that calls another workflow has no step. */
const Step = z.object({
  uses: z.string().optional(),
  with: z.object({ path: z.string().optional() }).optional(),
});
const Workflow = z.object({
  jobs: z.record(z.string(), z.object({ steps: z.array(Step).optional() })),
});

/** The paths of a step that it writes, or that its job wrote: an artifact is made of a folder that is there. */
function pathsOf({ uses = '', with: given }: z.infer<typeof Step>): string[] {
  const [action] = uses.split('@');
  const paths = (given?.path ?? '').split('\n').filter((path) => path !== '');
  if (action === 'actions/upload-artifact') return paths.filter((path) => path.endsWith('/'));
  return action === 'actions/download-artifact' || action === 'actions/checkout' ? paths : [];
}

/** A path as a file of the checkout is named; none for a path elsewhere, or one that a step gives while it runs. */
function inCheckout(path: string): string[] {
  const name = posix.normalize(path.replace(/^\$\{\{ github\.workspace \}\}\//, '')).replace(/\/$/, '');
  return /^(\/|\$\{\{)/.test(name) ? [] : [name];
}

/** The folders of its checkout that a workflow writes. */
function written(workflow: string): string[] {
  const jobs = Object.values(Workflow.parse(parse(workflow)).jobs);
  return jobs.flatMap(({ steps = [] }) => steps.flatMap(pathsOf)).flatMap(inCheckout);
}

/** The files at the place of this folder, in it, or in the place of a folder above it. */
const standing = (files: string[], folder: string): string[] =>
  files.filter((file) => `${file}/`.startsWith(`${folder}/`) || `${folder}/`.startsWith(`${file}/`));

interface Found {
  folders: string[];
  /** The files that stand where a workflow writes, with the folder that each one is in the way of. */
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
  const folders = readdirSync(join(root, WORKFLOWS))
    .filter((name) => /\.ya?ml$/.test(name))
    .flatMap((name) => written(readFileSync(join(root, WORKFLOWS, name), 'utf8')));
  return {
    folders: [...new Set(folders)],
    files: [...new Set(folders.flatMap((folder) => standing(files, folder)))],
  };
}

When('I look for the files of the repository that stand where its workflows write', function () {
  this.state['workflow folders'] = look(ROOT);
});

When('I look for the files of that repository that stand where its workflows write', function () {
  this.state['workflow folders'] = look(stored<string>(this, 'workflow repository'));
});

Then(
  '{string} and {string} are among the folders that the workflows write',
  function (one: string, other: string) {
    const { folders } = stored<Found>(this, 'workflow folders');
    assert.deepEqual(
      [one, other].filter((folder) => !folders.includes(folder)),
      [],
      `the folders read are ${folders.join(', ')}`,
    );
  },
);

Then('no file is found there', function () {
  assert.deepEqual(stored<Found>(this, 'workflow folders').files, []);
});

Then('the file {string} is found there', function (file: string) {
  assert.deepEqual(stored<Found>(this, 'workflow folders').files, [file]);
});

/** A workflow of one job with these steps, beside a job that calls another workflow. */
const workflowOf = (steps: z.infer<typeof Step>[]): string =>
  stringify({ jobs: { called: { uses: './.github/workflows/other.yml' }, one: { steps } } });

Given(
  'a repository that holds a workflow which writes {string} and {string}, and the file {string}',
  function (given: string, taken: string, file: string) {
    const root = mkdtempSync(join(tmpdir(), 'aos-workflow-folders-'));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: root, env: gitEnv });
    const put = (name: string, text: string): void => {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    };
    put(
      `${WORKFLOWS}/one.yml`,
      workflowOf([
        { uses: 'actions/upload-artifact@v0', with: { path: `${given}/` } },
        { uses: 'actions/download-artifact@v0', with: { path: taken } },
      ]),
    );
    put(file, 'committed\n');
    this.state['workflow repository'] = root;
  },
);

Then(
  'a workflow whose step is {string} with the path {string} writes {string} in its checkout',
  function (uses: string, paths: string, folders: string) {
    const path = paths.split(', ').join('\n');
    const step = path === '' ? { uses } : { uses, with: { path } };
    assert.equal(written(workflowOf([step])).join(', '), folders);
  },
);
