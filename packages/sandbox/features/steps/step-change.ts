// Steps of step-change.feature: the change of a pass, from the host's reading to the checks and the reviews.

import type { DataTable } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { codexModels } from '@architect-os/contracts';
import { checkOutcome } from '../../src/pass-end.js';
import { withInput } from '../../src/child-input.js';
import { freezeStepLauncher } from '../../src/step-admission.js';
import { checkSchema, parseStepFile } from '../../src/step-file.js';
import {
  parseScenarioSuites,
  plannedJournalPaths,
  selectedSuites,
  checkSelection,
  checkInput,
  checkVariables,
  journalGuidance,
  launcherFiles,
  requireJournalAddition,
  reviewBrief,
  stepDependencies,
} from '../../src/step-tool.js';
import type { CodeProcess } from '../../src/code-tool.js';
import type { ChangedFile, TreeChange } from '../../src/tree-fingerprint.js';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { Given, PKG, ROOT, stored, Then, When } from './helpers.js';
import { startingCommit, stepChange } from './step-tool.js';

const selectionConfig = {
  name: 'scenarios',
  command: ['node', '${launcher}/change-check.mjs', 'scenarios'],
  limitSeconds: 60,
};

const unescaped = (text: string) => JSON.parse(`"${text.replaceAll('"', '\\"')}"`) as string;
const changeOf = (...files: ChangedFile[]): TreeChange => ({
  start: 'c'.repeat(40),
  tree: 'd'.repeat(40),
  files,
});

const selectionChange = changeOf({ path: 'features/steps/launcher-checkout.ts', status: 'M' });
const suiteFile = 'scenario-suites.json';
const rules = () => parseScenarioSuites(read(suiteFile)).rules;
const checkoutJournalPaths = (brief: string) => plannedJournalPaths(brief, rules());
const admissionSelection = (change: TreeChange) =>
  selectedSuites(
    rules(),
    change.files.map(({ path }) => path),
  );

const subscription = (checks = [selectionConfig]) =>
  parseStepFile({
    build: { provider: 'openai', model: codexModels[0], effort: 'high', limitSeconds: 90 },
    checks,
  });

Then(
  'every scenario rule names real files and the launcher freezes the rules for the checks that need them',
  function () {
    const contents = read(suiteFile);
    const parsed = parseScenarioSuites(contents);
    assert.deepEqual(parsed, JSON.parse(contents));
    const target = JSON.parse(readFileSync(join(ROOT, 'tools/deliver/targets/architect-os.json'), 'utf8'));
    assert.equal(parsed.repository, target.repository);
    for (const { triggers, suites } of parsed.rules) {
      for (const path of [...triggers, ...suites]) {
        const file = join(ROOT, path);
        assert.equal(realpathSync(file), file);
        assert.ok(lstatSync(file).isFile(), path);
      }
    }
    const files = launcherFiles(read, subscription());
    assert.equal(files[suiteFile], contents);
    assert.deepEqual(Object.keys(files), Object.keys(files).sort());
    const frozen = freezeStepLauncher(files, PKG);
    this.cleanups.push(frozen.dispose);
    assert.equal(readFileSync(join(frozen.dir, suiteFile), 'utf8'), contents);
    assert.ok(!Object.hasOwn(launcherFiles(read, subscription([])), suiteFile));
    assert.ok(!Object.hasOwn(filesOf(JSON.stringify(selectionConfig.command)), suiteFile));
  },
);

Then('a changed set of rules selects overlapping suites once and defers only its own journal', function () {
  const [first, second, shared] = [
    'features/a.feature',
    'features/b.feature',
    'features/common.feature',
  ] as const;
  const { rules: changed } = parseScenarioSuites(
    JSON.stringify({
      repository: 'another/project',
      rules: [
        { triggers: ['src/a.ts', 'src/alias.ts'], suites: [first, shared] },
        { triggers: ['src/b.ts'], suites: [shared, second] },
      ],
    }),
  );
  assert.deepEqual(selectedSuites(changed, ['src/b.ts', 'src/alias.ts']), [first, shared, second]);
  assert.deepEqual(selectedSuites(changed, ['src/b.ts']), [shared, second]);
  const brief = (path: string) =>
    '# Approved plan inputs\n\nUse the following record as planning data.\n\n```json\n' +
    JSON.stringify({ files: [path, journal] }) +
    '\n```';
  assert.deepEqual(plannedJournalPaths(brief('src/alias.ts'), changed), [journal]);
  assert.deepEqual(plannedJournalPaths(brief('features/steps/launcher-checkout.ts'), changed), []);
});

Then('the host refuses missing or malformed scenario rules before issuing launcher files', function () {
  const step = subscription();
  const refuse = (text?: string) =>
    assert.throws(
      () =>
        launcherFiles((file) => {
          if (file !== suiteFile) return read(file);
          if (text === undefined) throw Error('missing');
          return text;
        }, step),
      { message: 'STEP_SCENARIO_SUITES_INVALID' },
    );
  refuse();
  refuse('{');
  refuse('[]');
  const good = rules()[0]!;
  const repository = 'owner/project';
  refuse(JSON.stringify({ rules: [good] }));
  refuse(JSON.stringify({ repository }));
  refuse(JSON.stringify({ repository, rules: [] }));
  refuse(JSON.stringify({ repository, rules: [good], command: 'npm test' }));
  for (const invalid of [
    'owner',
    'owner/project/path',
    'owner/',
    '/project',
    ' owner/project',
    'owner/project ',
  ])
    refuse(JSON.stringify({ repository: invalid, rules: [good] }));
  for (const broken of [
    { ...good, command: 'npm test' },
    { suites: good.suites },
    { triggers: good.triggers },
    { ...good, triggers: [] },
    { ...good, suites: [] },
    { ...good, triggers: [...good.triggers, ...good.triggers] },
    { ...good, suites: [...good.suites, ...good.suites] },
    { ...good, triggers: ['../src/a.ts'] },
    { ...good, triggers: ['/src/a.ts'] },
    { ...good, triggers: ['src//file.ts'] },
    { ...good, triggers: ['-flag'] },
    { ...good, triggers: ['src/file.ts!'] },
    { ...good, triggers: ['src/file.ts\n'] },
    { ...good, suites: ['features/a.ts'] },
    { ...good, suites: ['outside/a.feature'] },
    { ...good, suites: ['features/*.feature'] },
    { ...good, suites: ['features/../a.feature'] },
  ])
    refuse(JSON.stringify({ repository, rules: [good, broken] }));
});

Then('the checkout evidence preserves elapsed time and every source of truncation', async function () {
  const { tree } = selectionChange;
  const ordinary = {
    ...selectionConfig,
    exitCode: 0,
    stopped: false,
    cut: false,
    output: 'ordinary ' + tree,
    durationSeconds: 13,
  };
  const unused = { check: async () => assert.fail('unexpected extra check'), now: Date.now };
  const unrelated = { ...selectionConfig, command: ['npm', 'run', 'scenarios'] };
  assert.equal(await checkSelection(unused, unrelated, selectionChange, rules(), ordinary), ordinary);
  assert.equal(await checkSelection(unused, selectionConfig, changeOf(), rules(), ordinary), ordinary);
  const expired = await checkSelection(unused, selectionConfig, selectionChange, rules(), {
    ...ordinary,
    durationSeconds: selectionConfig.limitSeconds,
  });
  assert.ok(expired);
  assert.equal(expired.exitCode, 75);
  assert.equal(expired.stopped, true);
  assert.equal(expired.cut, false);
  assert.equal(expired.durationSeconds, selectionConfig.limitSeconds);
  assert.equal(expired.output, ordinary.output + '\nNo time remained for the selected feature files.');
  for (const cut of ['neither', 'first', 'second', 'combined']) {
    let elapsed = 0;
    const output = 'selection ' + tree;
    const previous = {
      ...ordinary,
      output: cut === 'combined' ? ordinary.output.padStart(4000, '.') : ordinary.output,
      cut: cut === 'first',
    };
    const check = async (_command: readonly string[], remaining: number) => {
      assert.equal(remaining, 47);
      elapsed += 2000;
      return { stopped: false, exitCode: 0, cut: cut === 'second', output };
    };
    const result = await checkSelection(
      { check, now: () => elapsed },
      selectionConfig,
      selectionChange,
      rules(),
      previous,
    );
    assert.ok(result);
    assert.equal(result.durationSeconds, 15);
    assert.equal(result.output, (previous.output + '\n' + output).slice(-4000));
    assert.equal(result.cut, cut !== 'neither');
    assert.equal(result.exitCode, cut === 'second' ? 75 : 0);
  }
});

Then(
  'the launcher supplies the five admission features only to the relevant scenarios check',
  async function () {
    const paths =
      'features/repository/launcher-checkout.feature packages/sandbox/features/authority-floor.feature packages/sandbox/features/step-admission.feature packages/sandbox/features/step-admission-next.feature packages/sandbox/features/step-admission-issuer.feature'.split(
        ' ',
      );
    assert.deepEqual(admissionSelection(selectionChange), paths);
    assert.deepEqual(admissionSelection(changeOf({ path: paths[0]!, status: 'M' })), paths);
    assert.equal(
      admissionSelection(changeOf({ path: 'docs/design/journal/524.md', status: 'A' })),
      undefined,
    );
    const unused = { check: async () => assert.fail('unexpected extra check'), now: Date.now };
    for (const command of [
      ['npm', 'test'],
      ['node', '${launcher}/change-check.mjs', 'witness'],
    ]) {
      assert.equal(
        await checkSelection(unused, { ...selectionConfig, command }, selectionChange, rules()),
        undefined,
      );
    }
    const docker = reviewBrief('brief', undefined, [], undefined, undefined, undefined, undefined, {
      ...selectionChange,
      checked: true,
      docker: true,
    });
    const combined = reviewBrief('brief', undefined, [], undefined, undefined, undefined, undefined, {
      ...changeOf(
        { path: 'features/a.feature', status: 'M' },
        { path: 'steps/earlier/record.json', status: 'A' },
      ),
      checked: true,
      pass: 2,
      docker: true,
    });
    assert.ok(combined.includes('Project files across all passes: 1. Host records: 1.'));
    assert.ok(combined.includes('steps/earlier/record.json'));
    assert.match(docker, /omits installed dependencies/);
    assert.doesNotMatch(docker, /with the packages installed/);
  },
);

Then(
  'the Docker admission result is {string} after {string}',
  async function (expected: string, which: string) {
    const { tree } = selectionChange;
    let called = 0;
    const deps = {
      now: () => 0,
      check: async (command: readonly string[], seconds: number, inputs?: string, change?: TreeChange) => {
        called++;
        assert.deepEqual(command, selectionConfig.command);
        assert.equal(inputs, undefined);
        assert.equal(seconds, called === 1 ? 50 : 60);
        assert.deepEqual(
          JSON.parse(checkInput(command, seconds, change, 0)).selectedFeatures,
          admissionSelection(selectionChange),
        );
        return {
          exitCode: which === 'test failed' ? 1 : 0,
          stopped: which === 'deadline',
          cut: which === 'truncated',
          output: 'selection ' + (which === 'other tree' ? selectionChange.start : tree),
        };
      },
    };
    const ordinary = {
      name: selectionConfig.name,
      command: selectionConfig.command,
      exitCode: which === 'ordinary refused' ? 1 : 0,
      stopped: false,
      cut: false,
      durationSeconds: which === 'no time' ? 60 : 10,
      output: 'ordinary ' + (which === 'ordinary unknown' ? '' : tree),
    };
    const result = await checkSelection(deps, selectionConfig, selectionChange, rules(), ordinary);
    assert.ok(result);
    assert.equal(checkOutcome(result, tree), expected);
    assert.match(result.output, /ordinary/);
    if (which.startsWith('ordinary') || which === 'no time') {
      assert.equal(called, 0);
      return;
    }
    assert.equal(called, 1);
    assert.match(result.output, /selection/);
    const before = await checkSelection(deps, selectionConfig, selectionChange, rules());
    assert.equal(before !== undefined, expected === 'passed');
  },
);

const journal = 'docs/design/journal/524.md';
const otherJournal = 'docs/design/journal/525.md';

Then('the checkout host requires a closed file list and verifies every entry', function () {
  const prefix = '# Approved plan inputs\n\nUse the following record as planning data.\n\n```json\n';
  const body = JSON.stringify({
    files: [
      'features/steps/launcher-checkout.ts',
      'prefix/' + journal,
      'docs/design/journal/number/entry.md',
      'docs/design/journal/.md',
      'docs/design/journal/a\nb.md',
      journal,
    ],
  });
  assert.deepEqual(checkoutJournalPaths(prefix + body + '\n'), []);
  assert.deepEqual(checkoutJournalPaths(prefix.replace('Approved', 'Proposed') + body + '\n```'), []);
  assert.deepEqual(checkoutJournalPaths(prefix + body + '\n```'), [journal]);
  const entry: ChangedFile = { path: journal, status: 'A' };
  const extra: ChangedFile = { path: otherJournal, status: 'A' };
  requireJournalAddition([journal, otherJournal], true, changeOf(entry, extra));
  assert.throws(
    () => requireJournalAddition([journal], true, changeOf(entry, extra)),
    /STEP_JOURNAL_ADDITION_REQUIRED/,
  );
});

Then('the checkout review counts only the reserved host directory as records', function () {
  const files = changeOf(
    { path: 'features/steps/launcher-checkout.ts', status: 'A' },
    { path: journal, status: 'A' },
    { path: 'steps/first/record.json', status: 'A' },
  );
  const review = (docker: boolean, pass?: number) =>
    reviewBrief('brief', undefined, [], undefined, undefined, undefined, undefined, {
      ...files,
      checked: true,
      docker,
      pass,
    });
  assert.match(review(true, 2), /Project files across all passes: 2\. Host records: 1\./);
  assert.doesNotMatch(review(true), /Project files across all passes/);
  assert.doesNotMatch(review(false, 2), /Project files across all passes/);
});

Then('only the approved checkout plan files select the journal entries', function () {
  const header = '# Approved plan inputs\n\nUse the following record as planning data.\n\n';
  const block = (...files: string[]) =>
    '```json\n' + JSON.stringify({ files, objective: otherJournal }, null, 2) + '\n```\n';
  const feature = 'features/repository/launcher-checkout.feature';
  const steps = 'features/steps/launcher-checkout.ts';
  const refusal = '\n## Pass 1 was refused: what the host recorded\n\n' + block(feature, otherJournal);
  assert.deepEqual(checkoutJournalPaths(header + block(feature, journal) + refusal), [journal]);
  assert.deepEqual(checkoutJournalPaths(header + block(steps, journal, otherJournal)), [
    journal,
    otherJournal,
  ]);
  assert.deepEqual(checkoutJournalPaths(header + block(feature) + refusal), []);
  assert.deepEqual(checkoutJournalPaths(header + block(feature, journal + '.bak')), []);
  assert.deepEqual(checkoutJournalPaths(header + block(journal) + refusal), []);
  assert.deepEqual(checkoutJournalPaths(block(feature, journal)), []);
  assert.deepEqual(checkoutJournalPaths(header + '```json\n{}'), []);
  assert.deepEqual(checkoutJournalPaths(header + '```json\n{\n```\n' + refusal), []);
});

Then('the checkout journal guard allows the tests before verification and the entry afterwards', function () {
  const entry: ChangedFile = { path: journal, status: 'A' };
  const check = (verified: boolean, ...files: ChangedFile[]) =>
    requireJournalAddition([journal], verified, changeOf(...files));
  assert.equal(journalGuidance([], false), undefined);
  assert.equal(journalGuidance([], true), undefined);
  assert.match(journalGuidance([journal], false)!, /Do not create or edit any journal file/);
  assert.match(journalGuidance([journal], true)!, /Create the planned journal entry once/);
  check(false, ...selectionChange.files);
  check(true, ...selectionChange.files);
  check(true, entry);
  assert.throws(() => check(false, entry), /STEP_JOURNAL_VERIFICATION_REQUIRED/);
  assert.throws(() => check(true, entry, ...selectionChange.files), /STEP_JOURNAL_TREE_CHANGED/);
  assert.throws(() => check(true, { ...entry, path: otherJournal }), /STEP_JOURNAL_ADDITION_REQUIRED/);
  requireJournalAddition([], false, changeOf(entry));
});

Then(
  'the checkout journal guard refuses an edit against the parent even for an addition against main',
  function () {
    const check = (status: ChangedFile['status']) =>
      requireJournalAddition([journal], true, changeOf({ path: journal, status }));
    check('A');
    for (const status of ['M', 'D', 'T'] as const) {
      assert.throws(() => check(status), /STEP_JOURNAL_ADDITION_REQUIRED/);
    }
  },
);

// --- the schema ---------------------------------------------------------------------------------------------

interface Read {
  readonly written: { name: string; command: string[]; limitSeconds: number };
  readonly parsed: ReturnType<ReturnType<typeof checkSchema>['safeParse']>;
}

When('a check with the command {string} is read', function (command: string) {
  const written = { name: 'judge', command: JSON.parse(command) as string[], limitSeconds: 60 };
  this.state['check'] = { written, parsed: checkSchema().safeParse(written) } satisfies Read;
});

Then('the check is read as it is written', function () {
  const { written, parsed } = stored<Read>(this, 'check');
  assert.deepEqual(parsed.error?.issues, undefined);
  assert.deepEqual(parsed.data, written);
});

Then('the check is refused at {string} with {string}', function (path: string, reason: string) {
  const { parsed } = stored<Read>(this, 'check');
  assert.deepEqual(
    parsed.error?.issues.map((issue) => [issue.path.join('.'), issue.message]),
    [[path, reason]],
  );
});

Then('the host gives it nothing on its input, for a change of the file {string}', function (path: string) {
  const { command, limitSeconds } = stored<Read>(this, 'check').written;
  assert.equal(checkInput(command, limitSeconds, changeOf({ status: 'M', path }), 0), '');
});

// --- what the program of the launcher is given --------------------------------------------------------------

const read = (file: string) => readFileSync(join(PKG, file), 'utf8');
const filesOf = (...commands: string[]) =>
  launcherFiles(
    read,
    parseStepFile({
      build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 60 },
      checks: commands.map((command, at) => ({
        name: `judge-${at}`,
        command: JSON.parse(command) as string[],
        limitSeconds: 60,
      })),
    }),
  );

When('I take the launcher files of a step with the check {string}', function (command: string) {
  this.state['launcher'] = filesOf(command);
});

When('I take the launcher files of a step with the checks:', function (table: DataTable) {
  this.state['launcher'] = filesOf(...table.hashes().map(({ command }) => command!));
});

Then('they include {string}', function (names: string) {
  const files = stored<Record<string, string>>(this, 'launcher');
  for (const name of names.split(' ')) assert.equal(files[name], read(name), name);
});

Then('they include none of {string}', function (names: string) {
  const files = Object.keys(stored<Record<string, string>>(this, 'launcher'));
  assert.deepEqual(
    names.split(' ').filter((name) => files.includes(name)),
    [],
  );
});

When('the launcher freezes the files of a step with the check {string}', function (command: string) {
  const frozen = freezeStepLauncher(filesOf(command), PKG);
  this.cleanups.push(frozen.dispose);
  this.state['frozen'] = frozen.dir;
});

When(
  'the frozen program is started on {string} with the input {string}',
  function (mode: string, input: string) {
    const program = join(stored<string>(this, 'frozen'), 'change-check.mjs');
    this.state['played'] = withInput(input, (stdin) =>
      spawnSync(process.execPath, [program, mode], { cwd: tmpdir(), encoding: 'utf8', stdio: [stdin] }),
    );
  },
);

const played = (world: Parameters<typeof stored>[0]) => stored<SpawnSyncReturns<string>>(world, 'played');

Then('it exits with {int} and prints {string}', function (code: number, line: string) {
  const { status, stdout, stderr } = played(this);
  assert.equal(status, code, stderr);
  assert.equal(stdout.split('\n')[0], line);
});

Then('it prints {string}', function (line: string) {
  assert.ok(played(this).stdout.split('\n').includes(line), played(this).stdout);
});

Then(
  /^the variables of a check with (?:no inputs|the inputs "(.*)") and (?:no launcher|the launcher "(.*)") are '(.*)'$/,
  function (inputs: string | null, launcher: string | null, variables: string) {
    assert.deepEqual(checkVariables(inputs ?? undefined, launcher ?? undefined), JSON.parse(variables));
  },
);

When(
  'the host prepares the input of the check {string}, limited to {int} seconds and started at {int} milliseconds, for a change of the file {string}',
  function (command: string, seconds: number, now: number, path: string) {
    const change = changeOf({ status: 'M', path });
    this.state['input'] = checkInput(JSON.parse(command) as string[], seconds, change, now);
  },
);

Then(
  'the input is, on one line, the packages of the launcher being "<modules>":',
  function (expected: string) {
    const modules = JSON.stringify(resolve(PKG, '..', '..', 'node_modules')).slice(1, -1);
    assert.equal(stored<string>(this, 'input'), expected.replace('<modules>', modules));
  },
);

Then('a check of the change with no change to judge gets nothing on its input', function () {
  assert.equal(checkInput(['node', '${launcher}/change-check.mjs', 'compile'], 7, undefined, 0), '');
});

// --- the step -----------------------------------------------------------------------------------------------

Given('the build of the step changes the files:', function (table: DataTable) {
  stepChange(this).change.files = table.hashes() as unknown as ChangedFile[];
});

Given(
  'the build of the step changes the file {string} with the status {string}',
  function (path: string, status: string) {
    stepChange(this).change.files = [{ status: status as ChangedFile['status'], path: unescaped(path) }];
  },
);

Given('the build of the step changes no file', function () {
  stepChange(this).change.files = [];
});

Given('the check {int} changes the tree of the worktree', function (n: number) {
  const { change, writeFile } = stepChange(this);
  change.onCheck = () => {
    if (change.given.length === n) writeFile();
  };
});

Given('the review sessions change the tree of the worktree', function () {
  const { change, writeFile } = stepChange(this);
  change.onReview = () => void writeFile();
});

Given('a linked worktree whose commit holds {string} and {string}', function (first: string, second: string) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'aos-step-change-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, 'checkout');
  const worktree = join(checkout, '.claude', 'worktrees', 'step');
  mkdirSync(checkout);
  gitInFixture(checkout, ['init', '-q']);
  for (const name of [first, second]) writeFileSync(join(checkout, name), `${name}\n`);
  commitAllInFixture(checkout, 'the start');
  gitInFixture(checkout, ['worktree', 'add', '-q', '--detach', worktree]);
  this.state['worktree'] = worktree;
});

When('{string} is removed from it and {string} is written in it', function (gone: string, added: string) {
  const worktree = stored<string>(this, 'worktree');
  rmSync(join(worktree, gone));
  writeFileSync(join(worktree, added), 'new\n');
});

Then('the change the real step reads there, from that commit, is:', function (table: DataTable) {
  const worktree = stored<string>(this, 'worktree');
  const start = gitInFixture(worktree, ['rev-parse', 'HEAD']).trim();
  const deps = stepDependencies({
    argv: ['node', 'step.ts'],
    env: { INIT_CWD: worktree },
    cwd: () => PKG,
  } as unknown as CodeProcess);
  const { files, ...read } = deps.change(start);
  assert.deepEqual(files, table.hashes());
  gitInFixture(worktree, ['add', '-A']);
  assert.deepEqual(read, { start, tree: gitInFixture(worktree, ['write-tree']).trim() });
});

Then('the change was read 1 time, from the commit the step started from', function () {
  const { reads } = stepChange(this).change;
  assert.deepEqual(
    reads.map(({ change, sessions }) => [change.start, sessions]),
    [[startingCommit(this).fingerprint, 1]],
  );
});

Then('the change was read 0 times', function () {
  assert.deepEqual(stepChange(this).change.reads, []);
});

Then('each of the {int} checks was given that change', function (count: number) {
  const { reads, given } = stepChange(this).change;
  assert.equal(given.length, count);
  for (const one of given) assert.equal(one, reads[0]!.change);
});

const reviewBriefs = (world: Parameters<typeof stepChange>[0]) =>
  stepChange(world)
    .calls.filter(({ tool }) => tool === 'review.json')
    .map(({ brief }) => brief);

Then(
  'the brief of each of the {int} reviews holds, once, before {string}:',
  function (count: number, heading: string, block: string) {
    const briefs = reviewBriefs(this);
    assert.equal(briefs.length, count);
    for (const brief of briefs) {
      const [before, ...others] = brief.split(`\n${block}\n\n${heading}\n`);
      assert.equal(others.length, 1, brief);
      assert.equal(before, 'Build the thing.\n');
    }
  },
);

Then('the brief of the session {int} holds, once, this text:', function (n: number, text: string) {
  const { brief } = stepChange(this).calls[n - 1]!;
  assert.equal(brief.split(`\n${text}`).length, 2, brief);
});

Then(
  'the lines of the session {int} that hold {string} are:',
  function (n: number, text: string, lines: string) {
    const brief = stepChange(this).calls[n - 1]!.brief;
    assert.deepEqual(
      brief.split('\n').filter((line) => line.includes(text)),
      lines.split('\n'),
    );
  },
);

Then(
  'the review brief of {string} composed as a specimen composes it is exactly {string}',
  function (brief: string, expected: string) {
    assert.equal(reviewBrief(brief, undefined, []), expected);
  },
);
