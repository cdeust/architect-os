import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { SCAN, SCAN_STEP, WHOLE, WHOLE_STEP } from '../../tools/watch/src/application/scan.js';
import { filesOf } from '../../tools/watch/src/domain/scan.js';
import { COMMITTED, PARTS, SCANS } from '../../tools/watch/src/infrastructure/scan-command.js';
import { parseScans } from '../../tools/watch/src/infrastructure/scan-schema.js';
import { ROOT, Then } from './helpers.js';
import { OLD_COMMIT, SCAN as WORKFLOW, SCAN_PART, SCAN_PUBLISH, SCAN_REPORT } from './scan-caller.js';

/**
 * The hosted part of the recurring scan (docs/design/journal/421.md): the names its four workflows share with
 * the code that counts them, and the instructions its first session reads. Its script is in scan-report.ts.
 */

const FOLDER = '.github/claude-scan';
const committed = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');

interface Step {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Workflow {
  concurrency?: unknown;
  jobs: Record<string, { name?: string; 'timeout-minutes'?: number; steps?: Step[] }>;
}
const QUEUE = 'watch-intent-${{ github.run_id }}-${{ github.run_attempt }}-${{ inputs.part }}';
const LIST = { name: '${{ inputs.list }}', path: '${{ runner.temp }}/scan' };
const DEBUG = { name: 'Refuse a run with debug logging', if: "runner.debug == '1'", run: 'exit 1' };

type Steps = Step[] | undefined;
const entries = (steps: Steps, entry: string): number =>
  (steps ?? []).filter((step) => step.run?.includes(`tools/watch/src/scan-hosted.ts ${entry}`)).length;
/** The commands of the script a job runs, in their order. */
const commands = (steps: Steps): string[] =>
  (steps ?? []).flatMap(
    ({ run }) => /^python3 -I \.github\/claude-scan\/report\.py (\w+)$/.exec(run ?? '')?.[1] ?? [],
  );
const artifacts = (steps: Steps, action: string): unknown[] =>
  (steps ?? [])
    .filter(({ uses }) => uses?.startsWith(`actions/${action}-artifact@`))
    .map((step) => step.with);

type Texts = Record<string, string>;
const FILES = [WORKFLOW, SCAN_PART, SCAN_REPORT, SCAN_PUBLISH];
function assertAgrees(texts: Texts): void {
  const [caller, part, report, publication] = FILES.map((file) => parse(texts[file]!) as Workflow) as [
    Workflow,
    Workflow,
    Workflow,
    Workflow,
  ];
  const { select } = caller.jobs;
  const { scan, whole, unsent, hold } = part.jobs;
  const { validate, publish } = report.jobs;
  const { alerts } = publication.jobs;
  // One run at a time: two of them would each pick the same parts.
  assert.deepEqual(caller.concurrency, { group: 'codebase-scan', 'cancel-in-progress': false });
  // The name GitHub gives a job of a called workflow: that of the calling job, then its own.
  assert.deepEqual([scan?.name, whole?.name], [SCAN, WHOLE]);
  assert.equal(whole?.steps?.at(-1)?.name, WHOLE_STEP);
  const models = (scan?.steps ?? []).filter((step) => step.uses?.startsWith('anthropics/') === true);
  assert.deepEqual(
    models.map(({ name }) => name),
    [SCAN_STEP],
  );
  // `report.py publish` looks for the jobs that published a reading and told the owner of it, by their names.
  const script = readFileSync(join(ROOT, FOLDER, 'report.py'), 'utf8');
  const named = (name: string): string | undefined => new RegExp(`^${name} = "(.+)"$`, 'm').exec(script)?.[1];
  assert.deepEqual(
    [named('PUBLISH'), named('HOLD')],
    [`${part.jobs['report']?.name} / ${publish?.name} / ${alerts?.name}`, hold?.name],
    'the jobs the script looks for',
  );
  // GitHub's own limit is six hours. A job with no model says how long it may last: a call GitHub never answers would
  // hold it, and with it the publications of the area that wait.
  const own = [select, alerts, whole, unsent, hold].map((job) => job?.['timeout-minutes']);
  assert.ok(
    own.every((minutes) => Number.isInteger(minutes)),
    `a job without a model has no time limit: ${own.join(', ')}`,
  );
  assert.deepEqual([entries(select?.steps, 'select'), entries(hold?.steps, 'hold')], [1, 1]);
  const lists = (select?.steps ?? []).map(({ run }) => run ?? '').join('\n');
  assert.ok(
    lists.includes(`git ls-tree -r -l -z HEAD > "$ARCHITECT_OS_RUN_DIR/state/${COMMITTED}"`),
    'the files',
  );
  assert.ok(
    lists.includes(`"$ARCHITECT_OS_RUN_DIR/state/${PARTS}" >> "$GITHUB_OUTPUT"`),
    'the list of the parts',
  );
  assert.deepEqual(
    [...artifacts(select?.steps, 'upload'), ...artifacts(hold?.steps, 'upload')].map(
      (given) => (given as Step).name,
    ),
    ['scan-parts-${{ github.run_attempt }}', QUEUE],
  );
  assert.deepEqual(
    [scan, validate, alerts].map((job) => artifacts(job?.steps, 'download')),
    [[LIST], [LIST], [LIST]],
  );
  // What reads the list: `admit` twice, `prepare` and `publish`.
  const reads = [scan, validate, alerts]
    .flatMap((job) => job?.steps ?? [])
    .flatMap(({ env }) => env?.['PARTS'] ?? []);
  assert.deepEqual(reads, Array<string>(4).fill(`${LIST.path}/${PARTS}`));
  assert.deepEqual(
    [scan, validate, alerts].map((job) => commands(job?.steps)),
    [['admit', 'prepare', 'pack'], ['admit', 'unpack', 'judge'], ['publish']],
  );
  for (const job of [scan, validate, alerts]) assert.deepEqual(job?.steps?.[0], DEBUG);
}
const texts = (): Texts => Object.fromEntries(FILES.map((file) => [file, committed(file)]));

Then('the workflows of the scan agree with its code on every name they share', function () {
  assertAgrees(texts());
});

/** The step alone, in a repository whose remote is another one of this machine. */
Then('a rerun of all the jobs of the scan is {} when main is {}', function (outcome: string, state: string) {
  const root = mkdtempSync(join(tmpdir(), 'aos-scan-rerun-'));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]): string => {
    const { status, stdout, stderr } = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    return stdout.trim();
  };
  const commit = (): string => {
    git('-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-q', '--allow-empty', '-m', 'one more');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', state === 'not there' ? 'other' : 'main');
  git('remote', 'add', 'origin', root);
  const sha = commit();
  if (state === 'at a later commit') commit();
  const { select } = (parse(committed(WORKFLOW)) as Workflow).jobs;
  const step = select?.steps?.find(({ name }) => name === OLD_COMMIT);
  const { status, stdout } = spawnSync('bash', ['-e', '-c', step!.run!], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'], GITHUB_SHA: sha },
  });
  assert.equal(status === 0 ? 'made' : 'refused', outcome);
  assert.equal(stdout.startsWith('::error title=Old commit::'), state === 'at a later commit');
});

const REFUSAL = '      - name: Refuse a run with debug logging\n';
/** The file changed, and the change. */
const CHANGES: Record<string, [string, string, string]> = {
  'another name for the job of the model': [SCAN_PART, `name: ${SCAN}\n`, 'name: Read\n'],
  'another name for the step of the model': [SCAN_PART, `name: ${SCAN_STEP}`, 'name: Ask Claude'],
  'another name for the job that reports': [SCAN_PART, 'name: Report\n', 'name: Publish\n'],
  'another name for the job that asks for the publication': [SCAN_REPORT, 'name: Publish\n', 'name: Send\n'],
  'another name for the job that publishes': [SCAN_PUBLISH, 'name: Alerts\n', 'name: Send\n'],
  'another name for the job that says a part was read whole': [SCAN_PART, `name: ${WHOLE}\n`, 'name: Done\n'],
  'another name for the step that says a part was read whole': [
    SCAN_PART,
    `name: ${WHOLE_STEP}`,
    'name: Say it',
  ],
  'another name for the job that tells the owner': [SCAN_PART, 'name: Hold\n', 'name: Tell\n'],
  'a publication that may wait for ever': [SCAN_PUBLISH, '    timeout-minutes: 120\n', ''],
  'another name for the queue': [SCAN_PART, 'name: watch-intent-', 'name: scan-intent-'],
  'one name for the intents of all its parts': [SCAN_PART, 'attempt }}-${{ inputs.part }}', 'attempt }}'],
  'a list of files under another name': [WORKFLOW, `state/${COMMITTED}`, 'state/files.txt'],
  'a list of files that quotes a path': [WORKFLOW, 'ls-tree -r -l -z', 'ls-tree -r -l'],
  'a list of parts nobody reads': [SCAN_PART, `scan/${PARTS}`, 'scan/parts.json'],
  'a step that runs another entry': [SCAN_PART, 'scan-hosted.ts hold', 'scan-hosted.ts select'],
  'a session that is not told what is published': [SCAN_PART, 'report.py prepare', 'report.py unpack'],
  'a validation that does not ask what other runs read': [SCAN_REPORT, 'report.py admit', 'report.py unpack'],
  'the two runs side by side': [WORKFLOW, '  cancel-in-progress: false\n', ''],
  'a session that goes on under debug logging': [SCAN_PART, REFUSAL, '      - name: Go on\n'],
  'a judge that goes on under debug logging': [SCAN_REPORT, REFUSAL, '      - name: Go on\n'],
  'a publisher that goes on under debug logging': [SCAN_PUBLISH, REFUSAL, '      - name: Go on\n'],
};
Then('a workflow of the scan with {} is refused', function (change: string) {
  const [file, find, replace] = CHANGES[change] ?? [];
  assert.ok(file !== undefined && find !== undefined && replace !== undefined, `no change named "${change}"`);
  const text = committed(file);
  assert.ok(text.includes(find), `the committed workflow no longer has: ${find}`);
  const changed = text.replace(find, () => replace);
  assert.throws(() => assertAgrees({ ...texts(), [file]: changed }), assert.AssertionError);
});

const INSTRUCTIONS = `${FOLDER}/instructions.txt`;
/**
 * The instructions are text a session reads with Read: UTF-8 with a final newline and no GitHub expression, which would
 * be read as text. Every file they send it to is committed or written by the script before the session, every heading they
 * name is in the file they name it for, and the categories they explain are those the schema of the answer accepts.
 */
function assertInstructions(text: string): void {
  assert.ok(text.endsWith('\n') && !/[\0\ufffd]/.test(text), 'text with a final newline');
  assert.ok(!text.includes('${{'), 'a GitHub expression');
  const named = [
    ...text.matchAll(/(?<![\w/])\.?[\w-]+(?:\/[\w.-]+)*\/[\w-]+(?:\.[a-z]+)+|\b[A-Z]+\.md\b/g),
  ].map(([path]) => path);
  assert.deepEqual([...new Set(named)].sort(), [
    '.github/claude-security-review/false-positive-filtering.txt',
    '.github/claude-security-review/scan-instructions.txt',
    '.scan/files.txt',
    '.scan/known.json',
    'CLAUDE.md',
    'docs/architecture.md',
  ]);
  for (const path of named.filter((name) => !name.startsWith('.scan/')))
    assert.ok(
      existsSync(join(ROOT, path)),
      `the instructions send the session to ${path}, which is not there`,
    );
  const guide = readFileSync(join(ROOT, '.github/claude-security-review/scan-instructions.txt'), 'utf8');
  const bounds = /from "([^"]+)" to "([^"]+)"/.exec(text)?.slice(1) ?? [];
  assert.equal(bounds.length, 2, 'the headings between which the categories are');
  const [from, to] = bounds.map((heading) => guide.search(new RegExp(`^\\W*${heading}`, 'm'))) as [
    number,
    number,
  ];
  assert.ok(from !== -1 && from < to, `the headings ${bounds.join(' and ')} are not in their file`);
  const { category } = (
    JSON.parse(readFileSync(join(ROOT, FOLDER, 'candidates.schema.json'), 'utf8')) as {
      properties: { candidates: { items: { properties: Record<string, { enum: string[] }> } } };
    }
  ).properties.candidates.items.properties;
  const [, categories] = text.split('\nTHE CATEGORIES OF THE OUTPUT\n');
  assert.deepEqual(
    [...(categories ?? '').matchAll(/^- ([a-z-]+): \S/gm)].map(([, name]) => name),
    category!.enum,
  );
}
Then(
  'the first session of the scan is sent to read its instructions, which lead only to what exists',
  function () {
    assert.ok(committed(SCAN_PART).includes(`- ${INSTRUCTIONS}: the scan you run.\n`));
    assertInstructions(readFileSync(join(ROOT, INSTRUCTIONS), 'utf8'));
  },
);
const INSTRUCTION_BREAKS: Record<string, [find: string, replace: string]> = {
  empty: ['[^]+', ''],
  'without a final newline': ['\n$', ''],
  'with a GitHub expression': ['\nRULES\n', '\nRULES ${{ github.sha }}\n'],
  'that name a file that is not there': ['docs/architecture\\.md', 'docs/architecture-of-old.md'],
  'that forget what is already published': ['\\.scan/known\\.json', 'the known flaws'],
  'that name a heading its file does not have': ['"CI and supply chain"', '"Continuous integration"'],
  'that name the headings in the other order': [
    '"SECURITY CATEGORIES TO EXAMINE" to "CI and supply chain"',
    '"CI and supply chain" to "SECURITY CATEGORIES TO EXAMINE"',
  ],
  'without one of the categories of the answer': ['\n- isolation: .*', ''],
  'with a category the answer refuses': ['\n- isolation: ', '\n- container: '],
};
Then('a copy of the instructions of the scan {} is refused', function (kind: string) {
  const [find, replace] = INSTRUCTION_BREAKS[kind] ?? [];
  assert.ok(find !== undefined && replace !== undefined, `no broken instructions named "${kind}"`);
  const text = readFileSync(join(ROOT, INSTRUCTIONS), 'utf8');
  const broken = text.replace(new RegExp(find), () => replace);
  assert.notEqual(broken, text);
  assert.throws(() => assertInstructions(broken), assert.AssertionError);
});

function filesOfTheRepository(): string[] {
  const { status, stdout } = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(status, 0);
  return stdout.split('\0').filter(Boolean);
}

Then(
  'every file of the repository is in one area of the scan or is left out by name, and no area is empty',
  function () {
    const { areas, unscanned } = parseScans(readFileSync(join(ROOT, SCANS), 'utf8'));
    const files = filesOfTheRepository();
    const read = areas.flatMap((area) => {
      const own = filesOf(
        area,
        unscanned,
        files.map((path) => ({ path })),
      ).map(({ path }) => path);
      assert.notDeepEqual(own, [], `no file is in the area ${area.id}`);
      return own;
    });
    const out = files.filter((path) => new RegExp(unscanned).test(path));
    assert.deepEqual([...read, ...out].sort(), files.sort());
  },
);
Then('no line of a file in an area of the scan is over {int} bytes', function (limit: number) {
  const { areas, unscanned } = parseScans(readFileSync(join(ROOT, SCANS), 'utf8'));
  // A file deleted in the working tree is still in the index.
  const committed = filesOfTheRepository().filter((path) => existsSync(join(ROOT, path)));
  const read = areas.flatMap((area) =>
    filesOf(
      area,
      unscanned,
      committed.map((path) => ({ path })),
    ),
  );
  const over = read.filter(({ path }) =>
    readFileSync(join(ROOT, path), 'latin1')
      .split('\n')
      .some((line) => line.length > limit),
  );
  assert.deepEqual(over, []);
});
Then('the area {string} of the scan reads {string}', function (id: string, path: string) {
  const { areas, unscanned } = parseScans(readFileSync(join(ROOT, SCANS), 'utf8'));
  assert.ok(existsSync(join(ROOT, path)), `${path} is not in the repository`);
  const read = areas.filter((area) => filesOf(area, unscanned, [{ path }]).length > 0);
  assert.deepEqual(
    read.map((area) => area.id),
    [id],
  );
});
