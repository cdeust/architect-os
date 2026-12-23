import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'yaml';
import { SCAN, SCAN_STEP, publishedBy } from '../../tools/watch/src/application/scan.js';
import type { ArchitectWorld } from '../support/world.js';
import { filesOf } from '../../tools/watch/src/domain/scan.js';
import { SCANS } from '../../tools/watch/src/infrastructure/scan-command.js';
import { parseScans } from '../../tools/watch/src/infrastructure/scan-schema.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';
import { SCAN as WORKFLOW, SCAN_REPORT } from './scan-caller.js';

/** The hosted part of the recurring scan (docs/design/journal/421.md): its two workflows and its script. */

const SCRIPT = join(ROOT, '.github/claude-scan/report.py');
const committed = (file: string): string => readFileSync(join(ROOT, '.github/workflows', file), 'utf8');

interface Step {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  concurrency?: unknown;
  jobs: Record<string, { name?: string; steps?: Step[] }>;
}
const AREA = '${{ needs.select.outputs.area }}';
const QUEUE = 'watch-intent-${{ github.run_id }}-${{ github.run_attempt }}';
const DEBUG = { name: 'Refuse a run with debug logging', if: "runner.debug == '1'", run: 'exit 1' };

const entries = (steps: Step[] | undefined, entry: string): number =>
  (steps ?? []).filter((step) => step.run?.includes(`tools/watch/src/scan-hosted.ts ${entry}`)).length;

function assertAgrees(caller: string, called: string): void {
  const { jobs, concurrency } = parse(caller) as Workflow;
  const { validate, publish } = (parse(called) as Workflow).jobs;
  // One run at a time: two of them would each pick the same area.
  assert.deepEqual(concurrency, { group: 'codebase-scan', 'cancel-in-progress': false });
  assert.equal(jobs['scan']?.name, SCAN + AREA);
  const models = (jobs['scan']?.steps ?? []).filter((step) => step.uses?.startsWith('anthropics/') === true);
  assert.deepEqual(
    models.map(({ name }) => name),
    [SCAN_STEP],
  );
  // The name GitHub gives a job of a called workflow: that of the calling job, then its own.
  assert.equal(`${jobs['report']?.name} / ${publish?.name}`, publishedBy(AREA));
  assert.deepEqual([entries(jobs['select']?.steps, 'select'), entries(jobs['hold']?.steps, 'hold')], [1, 1]);
  const kept = (jobs['hold']?.steps ?? []).filter((step) =>
    step.uses?.startsWith('actions/upload-artifact@'),
  );
  assert.deepEqual(
    kept.map((step) => step.with?.['name']),
    [QUEUE],
  );
  for (const job of [jobs['scan'], validate, publish]) assert.deepEqual(job?.steps?.[0], DEBUG);
}

Then('the workflows of the scan agree with its code on every name they share', function () {
  assertAgrees(committed(WORKFLOW), committed(SCAN_REPORT));
});

const REFUSAL = '      - name: Refuse a run with debug logging\n';
const last = (text: string, find: string, replace: string): string => {
  const index = text.lastIndexOf(find);
  return text.slice(0, index) + replace + text.slice(index + find.length);
};
/** The file changed, and the change: the first place that holds the text unless it says the last. */
const CHANGES: Record<string, [string, string, string, 'last'?]> = {
  'another name for the job of the model': [WORKFLOW, `name: ${SCAN}\${{`, 'name: Read ${{'],
  'another name for the step of the model': [WORKFLOW, `name: ${SCAN_STEP}`, 'name: Ask Claude'],
  'another name for the job that reports': [WORKFLOW, 'name: Report ${{', 'name: Publish ${{'],
  'another name for the job that publishes': [SCAN_REPORT, 'name: Publish\n', 'name: Alerts\n'],
  'another name for the queue': [WORKFLOW, 'name: watch-intent-', 'name: scan-intent-'],
  'a step that runs another entry': [WORKFLOW, 'scan-hosted.ts hold', 'scan-hosted.ts select'],
  'the two runs side by side': [WORKFLOW, '  cancel-in-progress: false\n', ''],
  'a session that goes on under debug logging': [WORKFLOW, REFUSAL, '      - name: Go on\n'],
  'a publisher that goes on under debug logging': [SCAN_REPORT, REFUSAL, '      - name: Go on\n', 'last'],
};
Then('a workflow of the scan with {} is refused', function (change: string) {
  const [file, find, replace, place] = CHANGES[change] ?? [];
  assert.ok(file !== undefined && find !== undefined && replace !== undefined, `no change named "${change}"`);
  const text = committed(file);
  assert.ok(text.includes(find), `the committed workflow no longer has: ${find}`);
  const changed = place === 'last' ? last(text, find, replace) : text.replace(find, () => replace);
  const [caller, called] =
    file === WORKFLOW ? [changed, committed(SCAN_REPORT)] : [committed(WORKFLOW), changed];
  assert.throws(() => assertAgrees(caller, called), assert.AssertionError);
});

Then(
  'every file of the repository is in one area of the scan or is left out by name, and no area is empty',
  function () {
    const { areas, unscanned } = parseScans(readFileSync(join(ROOT, SCANS), 'utf8'));
    const { status, stdout } = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(status, 0);
    const files = stdout.split('\0').filter(Boolean);
    const read = areas.flatMap((area) => {
      const own = filesOf(area, unscanned, files);
      assert.notDeepEqual(own, [], `no file is in the area ${area.id}`);
      return own;
    });
    const out = files.filter((path) => new RegExp(unscanned).test(path));
    assert.deepEqual([...read, ...out].sort(), files.sort());
  },
);

interface Alert {
  ruleId: string;
  level: string;
  message: { text: string };
  locations: [{ physicalLocation: { artifactLocation: { uri: string }; region: Record<string, number> } }];
  partialFingerprints: Record<string, string>;
}
interface Analysis {
  runs: [
    {
      tool: { driver: { name: string; rules: { id: string }[] } };
      automationDetails: { id: string };
      results: Alert[];
    },
  ];
}
interface Finding {
  file: string;
  line: number;
  quote: string;
  [name: string]: unknown;
}
interface ScanTrial {
  root: string;
  files: string[];
  earlier?: Analysis;
  /** What GitHub answers, by the path asked: the answers in their order, the last one again. */
  forge: Record<string, Answer[]>;
  ran: { status: number | null; stdout: string; stderr: string };
}
/** An answer of `gh api`: its body, or what it says when it exits 1. */
type Answer = { body: unknown } | { refused: string };

const SHA = '0123456789abcdef0123456789abcdef01234567';
const TOKEN = 'gho_' + 'F4k3T0k3nOfTh3J0bThatPubl1sh3s0000000';
/** Words no log may hold: one in each text of the finding. */
const TEXTS = {
  description: 'An argument named WALRUS reaches the interpreter.',
  exploit_scenario: 'A caller sends OSPREY.',
  recommendation: 'Parse it with LEMMING.',
};
const finding = (over: Partial<Finding> = {}): Finding => ({
  file: 'src/run.py',
  line: 1,
  quote: 'eval(name)',
  severity: 'HIGH',
  category: 'injection',
  ...TEXTS,
  ...over,
});
const verdict = (over: Record<string, unknown> = {}) => ({
  candidate: 1,
  verdict: 'confirmed',
  confidence: 1,
  ...over,
});
const trialOf = (world: ArchitectWorld): ScanTrial => stored<ScanTrial>(world, 'scan');
const put = ({ root }: ScanTrial, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

function run(trial: ScanTrial, command: string, candidates: string, verdicts: string): void {
  const { root, files, earlier } = trial;
  const { status, stdout, stderr } = spawnSync('python3', ['-I', SCRIPT, command], {
    cwd: root,
    encoding: 'utf8',
    env: {
      PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
      CANDIDATES: candidates,
      VERDICTS: verdicts,
      AREA: 'steps',
      FILES: JSON.stringify(files),
      ...(earlier === undefined ? {} : { EARLIER: JSON.stringify(earlier) }),
      GITHUB_REPOSITORY: 'cdeust/architect-os',
      GITHUB_SHA: SHA,
      GITHUB_RUN_ID: '900',
      GITHUB_OUTPUT: join(root, 'outputs'),
      GH_TOKEN: TOKEN,
    },
  });
  trial.ran = { status, stdout, stderr };
}
const answers = (trial: ScanTrial, command: string, found: Finding[], judged: unknown[]): void =>
  run(trial, command, JSON.stringify({ candidates: found }), JSON.stringify({ verdicts: judged }));

/** The analysis `report.py sarif` made, once it exited 0 without a word on stderr. */
function made(trial: ScanTrial): { counts: Record<string, number>; analysis: Analysis; alerts: Alert[] } {
  assert.deepEqual([trial.ran.status, trial.ran.stderr], [0, '']);
  const { counts, sarif } = JSON.parse(trial.ran.stdout) as {
    counts: Record<string, number>;
    sarif: Analysis;
  };
  return { counts, analysis: sarif, alerts: sarif.runs[0].results };
}

function newTrial(world: ArchitectWorld, text: string): void {
  const root = mkdtempSync(join(tmpdir(), 'aos-scan-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const files = ['src/run.py', 'src/link.py', 'src/gone.py'];
  const trial: ScanTrial = { root, files, forge: {}, ran: { status: null, stdout: '', stderr: '' } };
  world.state['scan'] = trial;
  put(trial, 'src/run.py', `${text}\n`);
  put(trial, 'other/run.py', `${text}\n`);
  symlinkSync('../other/run.py', join(root, 'src/link.py'));
}
Given(/^an area whose file "src\/run\.py" holds:$/, function (text: string) {
  newTrial(this, text);
});
Given(/^an area whose file "src\/run\.py" holds "(.+)"$/, function (text: string) {
  newTrial(this, text.replaceAll('\\n', '\n'));
});

When(
  /^the scan found "(.+)" at line (\d+) of "([^"]+)", (\w+) at ([\d.]+)$/,
  function (quote: string, line: string, file: string, judged: string, confidence: string) {
    const found = finding({ quote: quote.replace('\\u0020', ' '), line: Number(line), file });
    answers(trialOf(this), 'sarif', [found], [verdict({ verdict: judged, confidence: Number(confidence) })]);
  },
);

When(
  'the scan found two confirmed flaws on that line, {string} at {string} and {string} at {string}',
  function (category: string, severity: string, other: string, another: string) {
    const found = [finding({ category, severity }), finding({ category: other, severity: another })];
    answers(trialOf(this), 'sarif', found, [verdict(), verdict({ candidate: 2 })]);
  },
);
/** The longest answer the committed schema admits, in the characters that take the most bytes. */
function longest(): Finding[] {
  interface Shape {
    maxItems: number;
    items: { properties: Record<string, { maxLength?: number }> };
  }
  const { properties } = JSON.parse(
    readFileSync(join(ROOT, '.github/claude-scan/candidates.schema.json'), 'utf8'),
  ) as { properties: { candidates: Shape } };
  const { maxItems, items } = properties.candidates;
  const texts = Object.entries(items.properties).flatMap(([name, { maxLength }]) =>
    maxLength === undefined ? [] : [[name, '\u{1F9ED}'.repeat(maxLength)]],
  );
  return Array.from({ length: maxItems }, () => ({ ...finding(), ...Object.fromEntries(texts) }));
}
// source: MAX_ARG_STRLEN, 32 pages of 4096 bytes (include/uapi/linux/binfmts.h): one variable of the environment, its
// name and its final zero byte included. Past it, the step that holds the candidates cannot start.
const VARIABLE_BYTES = 32 * 4096;
Then('the longest answer of the scan fits in one variable of the environment, and is read', function () {
  const found = longest();
  const held = Buffer.byteLength(`CANDIDATES=${JSON.stringify({ candidates: found })}\0`);
  assert.ok(held <= VARIABLE_BYTES, `${held} bytes of ${VARIABLE_BYTES}`);
  const judged = found.map((_, index) => verdict({ candidate: index + 1 }));
  answers(trialOf(this), 'sarif', found, judged);
  assert.deepEqual(made(trialOf(this)).counts['unplaced'], found.length);
});

Then(/^the analysis of the area holds (\d+) alerts?$/, function (count: string) {
  assert.equal(made(trialOf(this)).alerts.length, Number(count));
});
Then(
  'its alert {int} is {string}, {string}, at line {int} from column {int} to column {int} of {string}',
  function (
    rank: number,
    rule: string,
    level: string,
    line: number,
    start: number,
    end: number,
    file: string,
  ) {
    const alert = made(trialOf(this)).alerts[rank - 1]!;
    assert.deepEqual([alert.ruleId, alert.level], [rule, level]);
    assert.deepEqual(alert.locations, [
      {
        physicalLocation: {
          artifactLocation: { uri: file },
          region: { startLine: line, startColumn: start, endLine: line, endColumn: end },
        },
      },
    ]);
    assert.deepEqual(Object.keys(alert.partialFingerprints), ['primaryLocationLineHash']);
    assert.match(alert.partialFingerprints['primaryLocationLineHash']!, /^[0-9a-f]{16}:1$/);
  },
);
Then(
  'its message says the description, the scenario, the recommendation and {string}',
  function (validation: string) {
    const { description, exploit_scenario, recommendation } = TEXTS;
    assert.equal(
      made(trialOf(this)).alerts[0]!.message.text,
      `${description} Exploit scenario: ${exploit_scenario} Recommendation: ${recommendation} Validation: ${validation}.`,
    );
  },
);
Then(
  'the counts of the scan are {int} found, {int} confirmed, {int} carried over, {int} without their line, {int} said twice',
  function (candidates: number, confirmed: number, carried: number, unplaced: number, repeated: number) {
    assert.deepEqual(made(trialOf(this)).counts, { candidates, confirmed, carried, unplaced, repeated });
  },
);
Then(
  'the analysis is of the category {string} and gives a rule to each category and each severity',
  function (category: string) {
    const [{ tool, automationDetails }] = made(trialOf(this)).analysis.runs;
    // GitHub reads the category before the last slash.
    assert.equal(automationDetails.id, `${category}/900`);
    const schema = JSON.parse(
      readFileSync(join(ROOT, '.github/claude-scan/candidates.schema.json'), 'utf8'),
    ) as { properties: { candidates: { items: { properties: Record<string, { enum: string[] }> } } } };
    const { category: categories, severity } = schema.properties.candidates.items.properties;
    assert.deepEqual(
      tool.driver.rules.map(({ id }) => id).sort(),
      categories!.enum
        .flatMap((name) => severity!.enum.map((level) => `${name}-${level.toLowerCase()}`))
        .sort(),
    );
  },
);

const CREDENTIAL = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
When(
  'the scan describes its finding with a credential, a line break and a character nobody sees',
  function () {
    const description = `The key ${CREDENTIAL} is\nsent\u200b.`;
    answers(trialOf(this), 'sarif', [finding({ description })], [verdict()]);
  },
);
Then(
  'the message of its alert shows {string} in the place of the credential, on one line',
  function (mark: string) {
    const { ran } = trialOf(this);
    const { text } = made(trialOf(this)).alerts[0]!.message;
    assert.ok(!ran.stdout.includes(CREDENTIAL));
    assert.ok(text.startsWith(`The key ${mark} is sent`), text);
    assert.doesNotMatch(text, /[\n\u200b]/);
  },
);

const REFUSED: Record<string, [string | Finding[], unknown[]]> = {
  'candidates that are not JSON': ['{"candidates": [WALRUS', [verdict()]],
  'a candidate with a key nobody asked for': [[finding({ note: 'WALRUS' })], [verdict()]],
  'a candidate of another severity': [[finding({ severity: 'LOW' })], [verdict()]],
  'a candidate without its quote': [[finding({ quote: '' })], [verdict()]],
  'verdicts for fewer candidates': [[finding(), finding()], [verdict()]],
  'verdicts in another order': [
    [finding(), finding()],
    [verdict({ candidate: 2 }), verdict()],
  ],
  'a verdict with a text': [[finding()], [verdict({ reason: 'WALRUS' })]],
  'a confidence that is not a number': [[finding()], [verdict({ confidence: 'high' })]],
};
When('the scan answers {}', function (answer: string) {
  const [found, judged] = REFUSED[answer] ?? [];
  assert.ok(found !== undefined && judged !== undefined, `no answer named "${answer}"`);
  const candidates = typeof found === 'string' ? found : JSON.stringify({ candidates: found });
  run(trialOf(this), 'sarif', candidates, JSON.stringify({ verdicts: judged }));
});
/** The script printed no text of the finding and no token. */
function assertSilent({ ran }: ScanTrial): void {
  for (const word of ['WALRUS', 'OSPREY', 'LEMMING', 'eval(name)', 'src/run.py', TOKEN, 'Traceback'])
    assert.ok(!`${ran.stdout}${ran.stderr}`.includes(word), `the log shows ${word}`);
}
Then('the script refuses it, exits 2 and prints nothing of the finding', function () {
  const trial = trialOf(this);
  assert.deepEqual([trial.ran.status, trial.ran.stdout], [2, '']);
  assert.match(trial.ran.stderr, /^refused: \$.*\n$/);
  assertSilent(trial);
});

/** The analysis GitHub gives back: the one the script makes of the confirmed finding. */
function heldBefore(trial: ScanTrial): Analysis {
  answers(trial, 'sarif', [finding({ description: 'Said before.' })], [verdict()]);
  return made(trial).analysis;
}
Given('the analysis before held an alert on that line', function () {
  const trial = trialOf(this);
  trial.earlier = heldBefore(trial);
});
const TREES: Record<string, (trial: ScanTrial) => void> = {
  'nothing changes': () => undefined,
  'a line is added above': (trial) => put(trial, 'src/run.py', '# added\neval(name)\n'),
  'the line is corrected': (trial) => put(trial, 'src/run.py', 'parse(name)\n'),
  'the file is removed': ({ root }) => rmSync(join(root, 'src/run.py')),
  'the file leaves the area': (trial) => (trial.files = ['src/link.py']),
};
When('{} and the scan finds nothing', function (change: string) {
  const trial = trialOf(this);
  const apply = TREES[change];
  assert.ok(apply !== undefined, `no change named "${change}"`);
  apply(trial);
  answers(trial, 'sarif', [], []);
});
Then(
  /^the analysis of the area holds (\d) alerts? (?:at line (\d) )?of the analysis before(?: at line (\d))?$/,
  function (count: string, first: string | null, second: string | null) {
    const { alerts } = made(trialOf(this));
    const before = trialOf(this).earlier!.runs[0].results[0]!;
    assert.equal(alerts.length, Number(count));
    for (const { message, partialFingerprints, ruleId, level, locations } of alerts) {
      const { text } = before.message;
      assert.deepEqual([message.text, ruleId, level], [text, before.ruleId, before.level]);
      assert.deepEqual(partialFingerprints, before.partialFingerprints);
      assert.equal(locations[0].physicalLocation.region['startLine'], Number(first ?? second));
    }
  },
);

/** A `gh` that answers from `forge.json` and writes down each call with the body it was given. */
const GH = `#!/usr/bin/env python3
import json, os, pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
asked = sys.argv[2].split("/code-scanning/", 1)[1]
body = json.loads(pathlib.Path(sys.argv[sys.argv.index("--input") + 1]).read_text()) if "--input" in sys.argv else None
said = {"path": sys.argv[2], "options": sys.argv[3:], "body": body, "names": sorted(os.environ)}
with open(root / "calls", "a") as calls:
    calls.write(json.dumps(said) + "\\n")
forge = json.loads((root / "forge.json").read_text())
key = next(name for name in sorted(forge, key=len, reverse=True) if asked.startswith(name))
answer = forge[key].pop(0) if len(forge[key]) > 1 else forge[key][0]
(root / "forge.json").write_text(json.dumps(forge))
if "refused" in answer:
    sys.exit(answer["refused"])
print(answer["body"] if isinstance(answer["body"], str) else json.dumps(answer["body"]))
`;
const NOT_FOUND: Answer = { refused: 'gh: no analysis found (HTTP 404)' };
const UNAVAILABLE: Answer = { refused: 'gh: WALRUS (HTTP 502)' };
const NOTHING: Answer = { body: [] };
const TOOL = 'Codebase scan of architect-os';
const alert = (number: number, tool = TOOL, area = 'steps') => ({
  number,
  tool: { name: tool },
  most_recent_instance: { category: `codebase-scan/${area}` },
});
/** Each list is read page by page until an empty one. */
const listed = (...items: unknown[]): Answer[] => [{ body: items }, NOTHING];
const COMPLETE: Answer = { body: { processing_status: 'complete' } };
const first = {
  analyses: [NOT_FOUND],
  alerts: [NOT_FOUND, ...listed(alert(7))],
  sarifs: [{ body: { id: 'one-upload' } }],
  'sarifs/one-upload': [COMPLETE],
};
const FORGES: Record<string, (trial: ScanTrial) => Record<string, Answer[]>> = {
  'nothing was ever sent': () => first,
  'the area has an analysis with that alert': (trial) => ({
    ...first,
    analyses: listed(
      { id: 1, category: 'codebase-scan/data', tool: { name: TOOL } },
      { id: 2, category: 'codebase-scan/steps', tool: { name: 'Another tool' } },
      { id: 3, category: 'codebase-scan/steps', tool: { name: TOOL } },
      { id: 4, category: 'codebase-scan/steps', tool: { name: TOOL } },
    ),
    'analyses/3': [{ body: heldBefore(trial) }],
    alerts: [...listed(alert(7)), ...listed(alert(7))],
  }),
  'another tool and another area have alerts': () => ({
    ...first,
    analyses: [NOTHING],
    alerts: [
      ...listed(alert(5, 'Another tool'), alert(6, TOOL, 'data')),
      ...listed(alert(5, 'Another tool'), alert(6, TOOL, 'data'), alert(7), alert(8, TOOL, 'data')),
    ],
  }),
  'GitHub does not know the upload at once': () => ({ ...first, 'sarifs/one-upload': [NOT_FOUND, COMPLETE] }),
  'GitHub fails once to list the alerts of the analysis': () => ({
    ...first,
    alerts: [NOT_FOUND, UNAVAILABLE, ...listed(alert(7))],
  }),
  'GitHub no longer lists the alerts': () => ({ ...first, alerts: [NOT_FOUND, UNAVAILABLE] }),
  'GitHub refuses the token': () => ({
    ...first,
    analyses: [{ refused: `gh: Forbidden ${TOKEN} (HTTP 403)` }],
  }),
  'GitHub refuses the analysis': () => ({ ...first, sarifs: [{ refused: 'gh: WALRUS (HTTP 422)' }] }),
  'GitHub cannot process the analysis': () => ({
    ...first,
    'sarifs/one-upload': [{ body: { processing_status: 'failed', errors: ['WALRUS'] } }],
  }),
  'GitHub answers another shape': () => ({ ...first, sarifs: [{ body: { message: 'WALRUS' } }] }),
  'GitHub answers what is not JSON': () => ({ ...first, sarifs: [{ body: '<html>WALRUS' }] }),
};
Given('a code scanning where {}', function (what: string) {
  const trial = trialOf(this);
  const forge = FORGES[what];
  assert.ok(forge !== undefined, `no code scanning where "${what}"`);
  trial.forge = forge(trial);
  mkdirSync(join(trial.root, 'bin'));
  writeFileSync(join(trial.root, 'bin/gh'), GH, { mode: 0o755 });
  writeFileSync(join(trial.root, 'forge.json'), JSON.stringify(trial.forge));
});
When('the scan is published with one confirmed finding', function () {
  answers(trialOf(this), 'publish', [finding()], [verdict()]);
});

interface Call {
  path: string;
  options: string[];
  body: { commit_sha: string; ref: string; sarif: string; tool_name: string } | null;
  names: string[];
}
const callsOf = ({ root }: ScanTrial): Call[] =>
  readFileSync(join(root, 'calls'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Call);
const outputs = ({ root }: ScanTrial): string =>
  existsSync(join(root, 'outputs')) ? readFileSync(join(root, 'outputs'), 'utf8') : '';

Then(/^it exits 0, gives the alerts "([^"]+)" and says (.+)$/, function (alerts: string, said: string) {
  const trial = trialOf(this);
  assert.deepEqual([trial.ran.status, trial.ran.stderr], [0, '']);
  assert.deepEqual(JSON.parse(trial.ran.stdout), JSON.parse(said));
  assert.equal(outputs(trial), `alerts=${alerts}\n`);
});
Then(
  'GitHub received one analysis of main at the commit of the run, with {int} alert',
  function (alerts: number) {
    const trial = trialOf(this);
    const calls = callsOf(trial);
    const sent = calls.filter(({ body }) => body !== null);
    assert.equal(sent.length, 1);
    const { sarif, ...rest } = sent[0]!.body!;
    assert.deepEqual(rest, { commit_sha: SHA, ref: 'refs/heads/main', tool_name: TOOL });
    const analysis = JSON.parse(gunzipSync(Buffer.from(sarif, 'base64')).toString()) as Analysis;
    assert.equal(analysis.runs[0].results.length, alerts);
    assert.equal(analysis.runs[0].tool.driver.name, TOOL);
    for (const { path, names } of calls) {
      assert.ok(path.startsWith('repos/cdeust/architect-os/code-scanning/'), path);
      // No answer of the model is in the environment of `gh`.
      for (const name of ['CANDIDATES', 'VERDICTS']) assert.ok(!names.includes(name), name);
    }
  },
);
Then('nothing it printed is a text of the finding', function () {
  assertSilent(trialOf(this));
});
Then('it exits 3, gives no alert and says only {string}', function (said: string) {
  const trial = trialOf(this);
  assert.deepEqual([trial.ran.status, trial.ran.stdout, trial.ran.stderr], [3, '', `${said}\n`]);
  assert.equal(outputs(trial), '');
  assertSilent(trial);
});
