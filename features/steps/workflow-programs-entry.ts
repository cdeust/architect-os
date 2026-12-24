import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import type { DataTable } from '@cucumber/cucumber';
import { parse } from 'yaml';
import { CASES } from '../../tools/workflow-programs/features/steps/cases.js';
import {
  type Scenario,
  baseScenario,
  gitHub,
} from '../../tools/workflow-programs/features/steps/fixtures.js';
import { MERGED_IN_GIT } from '../support/merge-chain.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/**
 * The four programs of the merge chain, started as pipeline-after-merge.yml starts them: the paths its jobs check out,
 * the command each names, plain Node, no install (docs/design/journal/407.md).
 */
interface Step {
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
interface Ended {
  code: number | null;
  stdout: string;
  stderr: string;
  outputs: string;
}

const PROGRAM_JOBS = ['resolve', 'verdict', 'merge', 'decide-again'] as const;
const TOOL = 'tools/workflow-programs';
const cell = (text: string): string => (text === '(none)' ? '' : text.replaceAll('\\n', '\n'));

function stepsOf(job: string): Step[] {
  const workflow = readFileSync(join(ROOT, '.github/workflows/pipeline-after-merge.yml'), 'utf8');
  const steps = (parse(workflow) as { jobs: Record<string, { steps: Step[] }> }).jobs[job]?.steps;
  assert.ok(steps !== undefined, `pipeline-after-merge.yml has no job ${job}`);
  return steps;
}

/** The paths a job checks out, each written from the root of the repository. */
function checkedOut(job: string): string[] {
  const checkout = stepsOf(job).find((step) => step.uses?.startsWith('actions/checkout@'));
  const paths = String(checkout?.with?.['sparse-checkout'] ?? '')
    .split('\n')
    .filter(Boolean);
  assert.ok(
    paths.length > 0 && paths.every((path) => /^\/[\w./-]+$/.test(path)),
    `the job ${job} names no closed list of paths`,
  );
  return paths;
}

/** What a job runs before its program: `merge` has git make the merge (features/descriptive/rattle-surface.feature). */
const BEFORE: Record<string, string[]> = { merge: [MERGED_IN_GIT] };

/** The words of the last command of a job, the one that starts a program. */
function commandOf(job: string): string[] {
  const commands = stepsOf(job).flatMap((step) => (step.run === undefined ? [] : [step.run]));
  const program = commands.pop() ?? '';
  assert.deepEqual(commands, BEFORE[job] ?? [], `the job ${job} runs another command`);
  assert.ok(program.startsWith('node '), `the job ${job} does not start its program with node`);
  return program.split(' ').slice(1);
}

Given('a directory that holds only what the jobs of the merge chain check out', function () {
  // The space and the absence of any node_modules above it: what the runner's checkout may not rely on.
  const directory = mkdtempSync(join(tmpdir(), 'merge chain-'));
  this.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const tree = join(directory, 'checkout');
  for (const path of new Set(PROGRAM_JOBS.flatMap(checkedOut))) {
    cpSync(join(ROOT, path), join(tree, path), {
      recursive: true,
      // What a checkout holds: neither the output of a build nor an install.
      filter: (from) => !/\/(?:dist|node_modules)$/.test(from),
    });
  }
  this.state['chain'] = { directory, tree };
});

type Chain = { directory: string; tree: string };

function start(
  { directory, tree }: Chain,
  operands: string[],
  event: string,
  variables: Record<string, string>,
): Ended {
  const output = join(directory, 'output');
  writeFileSync(join(directory, 'event.json'), event);
  writeFileSync(output, '');
  const run = spawnSync(process.execPath, operands, {
    cwd: tree,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', ...variables },
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr, outputs: readFileSync(output, 'utf8') };
}

When(
  'the command of the job {string} runs there on the event {string} with the variables {string}',
  function (job: string, event: string, variables: string) {
    const chain = stored<Chain>(this, 'chain');
    const environment = Object.fromEntries(
      (variables === '(none)' ? [] : variables.split(' ')).map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at), pair.slice(at + 1).replace('<dir>', chain.directory)];
      }),
    );
    this.state['entry'] = start(chain, commandOf(job), event, environment);
  },
);

When(
  'the command of the job {string}, its operand replaced by {string}, runs there',
  function (job: string, operand: string) {
    const command = [...commandOf(job).slice(0, -1), operand];
    this.state['entry'] = start(stored<Chain>(this, 'chain'), command, '{}', {});
  },
);

Then(
  'it ends with {int}, printing {string} and {string}',
  function (code: number, stdout: string, stderr: string) {
    const ended = stored<Ended>(this, 'entry');
    assert.deepEqual(
      { code: ended.code, stdout: ended.stdout, stderr: ended.stderr },
      { code, stdout: cell(stdout), stderr: cell(stderr) },
    );
  },
);

Then('it wrote the outputs {string}', function (outputs: string) {
  assert.equal(stored<Ended>(this, 'entry').outputs, cell(outputs));
});

/**
 * What GitHub and gh answer in a case of the programs: each pull request read as merged after its merge, and the
 * attestations of the subject that gh is given, or of its type where the case scripts one answer for it.
 */
function hostedBy(world: ArchitectWorld, change: (scenario: Scenario) => void): void {
  const { directory } = stored<Chain>(world, 'chain');
  const scenario = baseScenario();
  change(scenario);
  const { event, receipts, environment, pulls } = scenario;
  const answers: Record<string, unknown> = { ...gitHub(scenario), ...scenario.answers };
  for (const { number } of pulls) {
    const [pull, merge] = [
      `GET /repos/o/r/pulls/${String(number)}`,
      `PUT /repos/o/r/pulls/${String(number)}/merge`,
    ];
    const { sha } = (answers[merge] ?? {}) as { sha?: string };
    answers[`(merged) ${pull}`] = { ...(answers[pull] as object), merged: true, merge_commit_sha: sha };
  }
  writeFileSync(join(directory, 'answers.json'), JSON.stringify(answers));
  writeFileSync(join(directory, 'receipts.json'), JSON.stringify(receipts));
  writeFileSync(join(directory, 'calls'), '');
  writeFileSync(join(directory, 'verified'), '');
  const gh = join(directory, 'gh');
  // gh as the programs call it: it gives the keys that sign, then what it is asked for is recorded, and the attestations
  // of that subject are printed; a subject without one is refused.
  writeFileSync(
    gh,
    [
      `#!${process.execPath}`,
      "const { appendFileSync, readFileSync } = require('node:fs');",
      "if (process.argv.includes('trusted-root')) return process.stdout.write('the root');",
      "const type = process.argv[process.argv.indexOf('--predicate-type') + 1];",
      "const subject = readFileSync(process.argv[process.argv.indexOf('verify') + 1], 'utf8');",
      `appendFileSync(${JSON.stringify(join(directory, 'verified'))}, type + ' ' + JSON.parse(subject).run_id + '\\n');`,
      `const receipts = JSON.parse(readFileSync(${JSON.stringify(join(directory, 'receipts.json'))}, 'utf8'));`,
      "const found = receipts[type + ' ' + subject] ?? receipts[type];",
      'if (found === undefined) process.exit(1);',
      'process.stdout.write(JSON.stringify(found));',
      '',
    ].join('\n'),
  );
  chmodSync(gh, 0o700);
  world.state['github'] = { event: JSON.stringify(event), environment };
}

Given(
  'a GitHub where the pull request 7 is approved by its review and its owner, and judged green by its gate',
  function () {
    hostedBy(this, () => undefined);
  },
);

Given('a GitHub with {}', function (name: string) {
  const change = CASES[name];
  assert.ok(change !== undefined, `no case "${name}"`);
  hostedBy(this, change);
});

const outputsOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );

When('the commands of the jobs run there in turn, each with the outputs of the job before it', function () {
  const chain = stored<Chain>(this, 'chain');
  const { directory } = chain;
  const github = stored<{
    event: string;
    environment: Record<string, string>;
  }>(this, 'github');
  const handed = ['DECISION', 'PR_NUMBERS', 'HEAD_SHA', 'REVIEW', 'GATE'] as const;
  const runner = Object.fromEntries(
    Object.entries(github.environment).filter(([name]) => !(handed as readonly string[]).includes(name)),
  );
  const common = {
    ...runner,
    PATH: `${directory}:${process.env['PATH'] ?? ''}`,
    GITHUB_EVENT_PATH: join(directory, 'event.json'),
    GITHUB_OUTPUT: join(directory, 'output'),
    TMPDIR: directory,
    NODE_OPTIONS: `--import=${pathToFileURL(join(ROOT, TOOL, 'fixtures/forge.mjs')).href}`,
    FORGE_ANSWERS: join(directory, 'answers.json'),
    FORGE_CALLS: join(directory, 'calls'),
  };
  const resolved = start(chain, commandOf('resolve'), github.event, common);
  const decided = outputsOf(resolved.outputs);
  const decision = Object.fromEntries(handed.map((name) => [name, decided[name.toLowerCase()] ?? '']));
  const posted = start(chain, commandOf('verdict'), github.event, { ...common, ...decision });
  // What git said of the merge comes with the variables of the scenario: its commits are in no repository.
  const merged = start(chain, commandOf('merge'), github.event, { ...common, ...decision });
  this.state['chain ended'] = { resolved, posted, merged };
});

Then('each ends with 0, and the merge of #{int} is to be tested', function (number: number) {
  const { resolved, posted, merged } = stored<Record<string, Ended>>(this, 'chain ended');
  assert.deepEqual(
    [resolved, posted, merged].map((ended) => [ended?.code, ended?.stderr]),
    [
      [0, ''],
      [0, ''],
      [0, ''],
    ],
  );
  assert.equal(posted?.outputs, 'posted=true\n');
  const { answers } = {
    answers: JSON.parse(readFileSync(join(stored<Chain>(this, 'chain').directory, 'answers.json'), 'utf8')),
  };
  const { tested_sha: tested, pr_number: by } = outputsOf(merged?.outputs ?? '');
  assert.deepEqual([tested, by], [answers[`PUT /repos/o/r/pulls/${number}/merge`].sha, String(number)]);
});

Then('the writes GitHub was asked for, with the token of each, are:', function (table: DataTable) {
  const { directory } = stored<Chain>(this, 'chain');
  const writes = readFileSync(join(directory, 'calls'), 'utf8')
    .split('\n')
    .filter((call) => call !== '' && !call.includes(' GET '))
    .map((call) => {
      const [token, method, path] = call.split(' ') as [string, string, string];
      const body = JSON.parse(call.slice(`${token} ${method} ${path} `.length)) as Record<string, string>;
      return [token, method, path, body['conclusion'] ?? body['sha']];
    });
  assert.deepEqual(writes, table.raw());
});

Then('the resolver wrote first {string}', function (outputs: string) {
  const { resolved } = stored<Record<string, Ended>>(this, 'chain ended');
  const written = resolved?.outputs ?? '';
  assert.ok(written.startsWith(cell(outputs)), written);
});

Then('gh was asked to verify the receipts of the runs:', function (table: DataTable) {
  const { directory } = stored<Chain>(this, 'chain');
  const asked = readFileSync(join(directory, 'verified'), 'utf8').split('\n').filter(Boolean);
  assert.deepEqual(
    asked.map((line) => line.replace('https://github.com/cdeust/architect-os/', '').split(' ')),
    table.raw(),
  );
});

/** The path and the text of every source file under a directory. */
const filesOf = (sources: string): [string, string][] =>
  readdirSync(join(ROOT, sources), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => [file, readFileSync(join(ROOT, sources, file), 'utf8')]);
const sourcesOf = (sources: string): string[] => filesOf(sources).map(([, text]) => text);

Then('each text "merge held: …" of {} is written in {}', function (sources: string, feature: string) {
  const raised = sourcesOf(sources)
    .flatMap((source) => [...source.matchAll(/(['"])(merge held: .+?)\1(?=[,;)\n])/g)])
    .map((match) => match[2] as string);
  assert.ok(raised.length > 10, `only ${raised.length} held merges found under ${sources}`);
  const played = readFileSync(join(ROOT, feature), 'utf8');
  assert.deepEqual(
    raised.filter((text) => !played.includes(text)),
    [],
  );
});

Then('each workflow file {} names is a file of {}', function (sources: string, workflows: string) {
  const named = new Set(sourcesOf(sources).flatMap((source) => source.match(/\b[a-z-]+\.yml\b/g) ?? []));
  assert.ok(named.has('gate-push.yml') && named.has('claude-review.yml'), [...named].join(' '));
  assert.deepEqual(
    [...named].filter((file) => !existsSync(join(ROOT, workflows, file))),
    [],
  );
});

Then(
  'no source of {} names a verdict line, one alone reads the reviews people give, and the program of the issues alone their comments',
  function (sources: string) {
    const naming = (words: RegExp): string[] =>
      filesOf(sources)
        .filter(([, text]) => words.test(text))
        .map(([file]) => file);
    // The reviews people give are read in one place, for the approval of the owner (journal, §404).
    assert.deepEqual(naming(/\/reviews`/), ['application/reading.ts']);
    assert.deepEqual(naming(/\/comments\b/), ['application/close-issues.ts'], 'the resolver reads comments');
    assert.deepEqual(naming(/\/close-issues\.js/), ['main.ts'], 'another program has what the issues hold');
    assert.deepEqual(naming(/Verdict:/), [], 'the resolver reads a verdict line');
  },
);
