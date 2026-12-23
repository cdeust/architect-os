import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
import { gunzipSync, gzipSync } from 'node:zlib';
import type { ArchitectWorld } from '../support/world.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/** The script of the recurring scan (docs/design/journal/421.md and 426.md), run by python3 as its jobs run it. */

const FOLDER = join(ROOT, '.github/claude-scan');
const SCRIPT = join(FOLDER, 'report.py');

interface Alert {
  ruleId: string;
  level: string;
  message: { text: string };
  locations: [{ physicalLocation: { artifactLocation: { uri: string }; region: Record<string, number> } }];
  partialFingerprints: { primaryLocationLineHash: string };
}
interface Analysis {
  runs: [
    {
      tool: { driver: { name: string; rules: { id: string }[] } };
      automationDetails: { id: string };
      properties: Record<string, number | string>;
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
/** An answer of GitHub to `gh api --include`. No status: the call ends without an answer. */
interface Answer {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
}
interface Scene {
  root: string;
  /** What GitHub holds: the analysis before, and the files it was made of. */
  earlier?: { analysis: Analysis; files: Record<string, string> };
  ran: { status: number | null; stdout: string; stderr: string };
}

const SHA = '0123456789abcdef0123456789abcdef01234567';
const BEFORE = 'fedcba9876543210fedcba9876543210fedcba98';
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
const confirmed = (found: readonly unknown[]) => found.map((_, index) => verdict({ candidate: index + 1 }));
const packed = (items: readonly unknown[]): string => gzipSync(JSON.stringify(items)).toString('base64');
const unpacked = (text: string): Finding[] =>
  JSON.parse(gunzipSync(Buffer.from(text, 'base64')).toString()) as Finding[];

const sceneOf = (world: ArchitectWorld): Scene => stored<Scene>(world, 'scan');
const put = ({ root }: Scene, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const textOf = ({ root }: Scene, path: string): string => readFileSync(join(root, path), 'utf8');

function run(scene: Scene, command: string, env: Record<string, string>): void {
  const { root, earlier } = scene;
  if (earlier !== undefined) put(scene, 'state/earlier.json', JSON.stringify(earlier));
  const { status, stdout, stderr } = spawnSync('python3', ['-I', SCRIPT, command], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: Infinity,
    env: {
      PATH: [join(root, 'bin'), process.env['PATH']].join(delimiter),
      AREA: 'steps',
      PART: 'steps 2',
      PARTS: join(root, 'state/scan-parts.json'),
      ...(earlier === undefined ? {} : { EARLIER: join(root, 'state/earlier.json') }),
      GITHUB_REPOSITORY: 'cdeust/architect-os',
      GITHUB_SHA: SHA,
      GITHUB_RUN_ID: '900',
      GITHUB_OUTPUT: join(root, 'outputs'),
      GH_TOKEN: TOKEN,
      ...env,
    },
  });
  scene.ran = { status, stdout, stderr };
}
const report = (scene: Scene, command: string, found: readonly unknown[], judged: readonly unknown[]): void =>
  run(scene, command, { CANDIDATES: packed(found), VERDICTS: packed(judged) });

/** The outputs of the step, one a line. */
function outputs({ root }: Scene): Record<string, string> {
  const file = join(root, 'outputs');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return Object.fromEntries([...text.matchAll(/^(\w+)=(.*)$/gm)].map(([, name, value]) => [name, value]));
}

/** The analysis `report.py sarif` made, once it exited 0 without a word on stderr. */
function made({ ran }: Scene): { unjudged: boolean; analysis: Analysis; alerts: Alert[] } {
  assert.deepEqual([ran.status, ran.stderr], [0, '']);
  const { unjudged, sarif } = JSON.parse(ran.stdout) as { unjudged: boolean; sarif: Analysis };
  return { unjudged, analysis: sarif, alerts: sarif.runs[0].results };
}
const lineOf = ({ locations }: Alert): number => locations[0].physicalLocation.region['startLine']!;

function newScene(world: ArchitectWorld, text: string): Scene {
  const root = mkdtempSync(join(tmpdir(), 'aos-scan-'));
  world.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const scene: Scene = { root, ran: { status: null, stdout: '', stderr: '' } };
  world.state['scan'] = scene;
  const area = ['src/run.py', 'src/link.py', 'src/gone.py', 'src/first.py'];
  put(
    scene,
    'state/scan-parts.json',
    JSON.stringify({ areas: { steps: area }, parts: { 'steps 2': area.slice(0, 3) } }),
  );
  put(scene, 'src/run.py', text);
  put(scene, 'other/run.py', text);
  symlinkSync('../other/run.py', join(root, 'src/link.py'));
  return scene;
}
Given(/^an area whose file "src\/run\.py" holds:$/, function (text: string) {
  newScene(this, `${text}\n`);
});
const spelled = (text: string): string => text.replaceAll('\\n', '\n').replaceAll('\\f', '\f');
Given(/^an area whose file "src\/run\.py" holds "(.*)"$/, function (text: string) {
  newScene(this, `${spelled(text)}\n`);
});

When(
  /^the scan found "(.+)" at line (\d+) of "([^"]+)", (\w+) at ([\d.]+)$/,
  function (quote: string, line: string, file: string, judged: string, confidence: string) {
    const found = finding({ quote: quote.replace('\\u0020', ' '), line: Number(line), file });
    report(sceneOf(this), 'sarif', [found], [verdict({ verdict: judged, confidence: Number(confidence) })]);
  },
);
When(
  'the scan found two confirmed flaws on that line, {string} at {string} and {string} at {string}',
  function (category: string, severity: string, other: string, another: string) {
    const found = [finding({ category, severity }), finding({ category: other, severity: another })];
    report(sceneOf(this), 'sarif', found, confirmed(found));
  },
);
When('the scan found {string} at the lines {int} and {int}, both confirmed', function (quote, one, other) {
  const found = [one, other].map((line: number) => finding({ quote: quote as string, line }));
  report(sceneOf(this), 'sarif', found, confirmed(found));
});
When('the scan found two flaws, and the second session judged {}', function (which: string) {
  const judged: Record<string, unknown[]> = {
    'the second one alone': [verdict({ candidate: 2 })],
    'both, the second one first': [verdict({ candidate: 2 }), verdict({ verdict: 'refuted' })],
    none: [],
  };
  const verdicts = judged[which];
  assert.ok(verdicts !== undefined, which);
  report(sceneOf(this), 'sarif', [finding(), finding({ category: 'other' })], verdicts);
});
Then('the analysis holds the flaw {string} and the part {}', function (category: string, next: string) {
  const { alerts, unjudged } = made(sceneOf(this));
  const rules = alerts.map(({ ruleId }) => ruleId);
  assert.deepEqual(rules, category === '' ? [] : [`${category}-high`]);
  assert.equal(unjudged, next === 'is read again');
});

Then(/^the analysis of the area holds (\d+) alerts?$/, function (count: string) {
  assert.equal(made(sceneOf(this)).alerts.length, Number(count));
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
    const alert = made(sceneOf(this)).alerts[rank - 1]!;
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
  },
);
Then('its alerts are at the lines {int} and {int}, one identity each', function (one: number, other: number) {
  const { alerts } = made(sceneOf(this));
  assert.deepEqual(alerts.map(lineOf), [one, other]);
  const marks = alerts.map(({ partialFingerprints }) => partialFingerprints.primaryLocationLineHash);
  const [digest] = marks[0]!.split(':');
  assert.match(digest!, /^[0-9a-f]{16}$/);
  assert.deepEqual(marks, [`${digest}:1`, `${digest}:2`]);
});
Then(
  'its message says the description, the scenario, the recommendation and {string}',
  function (validation: string) {
    const { description, exploit_scenario, recommendation } = TEXTS;
    assert.equal(
      made(sceneOf(this)).alerts[0]!.message.text,
      `${description} Exploit scenario: ${exploit_scenario} Recommendation: ${recommendation} Validation: ${validation}.`,
    );
  },
);
/** The counts are in the analysis, which the maintainers read: every one that is not zero, by its name. */
Then('the analysis counts {string}', function (text: string) {
  const { part, ...counts } = made(sceneOf(this)).analysis.runs[0].properties;
  assert.equal(part, 'steps 2');
  assert.deepEqual(Object.keys(counts).sort(), [
    'candidates',
    'carried',
    'confirmed',
    'doubted',
    'refuted',
    'repeated',
    'unplaced',
    'unproven',
  ]);
  const held = Object.entries(counts).filter(([, count]) => count !== 0);
  assert.equal(held.map(([name, count]) => `${count} ${name}`).join(', '), text);
});
Then(
  'the analysis is of the category {string} and gives a rule to each category and each severity',
  function (category: string) {
    const [{ tool, automationDetails }] = made(sceneOf(this)).analysis.runs;
    // GitHub reads the category before the last slash.
    assert.equal(automationDetails.id, `${category}/900`);
    const schema = JSON.parse(readFileSync(join(FOLDER, 'candidates.schema.json'), 'utf8')) as {
      properties: { candidates: { items: { properties: Record<string, { enum: string[] }> } } };
    };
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
    report(sceneOf(this), 'sarif', [finding({ description })], [verdict()]);
  },
);
Then(
  'the message of its alert shows {string} in the place of the credential, on one line',
  function (mark: string) {
    const { ran } = sceneOf(this);
    const { text } = made(sceneOf(this)).alerts[0]!.message;
    assert.ok(!ran.stdout.includes(CREDENTIAL));
    assert.ok(text.startsWith(`The key ${mark} is sent`), text);
    assert.doesNotMatch(text, /[\n\u200b]/);
  },
);

/** The file where the action writes the messages of a session: its answer is in the last one. */
const answered = (scene: Scene, answer: unknown): Record<string, string> => {
  const messages = [{ type: 'system' }, { type: 'assistant', message: 'WALRUS' }];
  put(
    scene,
    'state/execution.json',
    JSON.stringify([...messages, { type: 'result', ...(answer as object) }]),
  );
  return { ANSWER: join(scene.root, 'state/execution.json') };
};
const structured = (output: unknown) => ({ structured_output: output });
const REFUSED: Record<string, [command: string, answer: unknown]> = {
  'no structured output': ['pack', { result: 'WALRUS' }],
  'a list where the object is': ['pack', structured([finding()])],
  'a candidate with a key nobody asked for': [
    'pack',
    structured({ candidates: [finding({ note: 'WALRUS' })] }),
  ],
  'a candidate of another severity': ['pack', structured({ candidates: [finding({ severity: 'LOW' })] })],
  'a candidate without its quote': ['pack', structured({ candidates: [finding({ quote: '' })] })],
  'a verdict with a text': ['judge', structured({ verdicts: [verdict({ reason: 'WALRUS' })] })],
  'a confidence that is not a number': ['judge', structured({ verdicts: [verdict({ confidence: 'high' })] })],
  'a verdict for the rank zero': ['judge', structured({ verdicts: [verdict({ candidate: 0 })] })],
};
When('a session of the scan answers {}', function (kind: string) {
  const [command, answer] = REFUSED[kind] ?? [];
  assert.ok(command !== undefined, `no answer named "${kind}"`);
  const scene = sceneOf(this);
  run(scene, command, answered(scene, answer));
});
When('the second session judges {}', function (what: string) {
  const judged: Record<string, unknown[]> = {
    'one finding twice': [verdict(), verdict({ verdict: 'refuted' })],
    'a finding nobody sent it': [verdict({ candidate: 2 })],
  };
  report(sceneOf(this), 'sarif', [finding()], judged[what]!);
});
/** The script printed no text of the finding and no token. */
function assertSilent({ ran }: Scene): void {
  for (const word of ['WALRUS', 'OSPREY', 'LEMMING', 'eval(name)', 'src/run.py', TOKEN, 'Traceback'])
    assert.ok(!`${ran.stdout}${ran.stderr}`.includes(word), `the log shows ${word}`);
}
Then('the script refuses it, exits 2 and prints nothing of the finding', function () {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stdout, outputs(scene)], [2, '', {}]);
  assert.match(scene.ran.stderr, /^refused: \$.*\n$/);
  assertSilent(scene);
});

// source: MAX_ARG_STRLEN, 32 pages of 4096 bytes (include/uapi/linux/binfmts.h): one variable of the environment, its
// name and its final zero byte included. Past it, the step that holds the candidates cannot start.
const VARIABLE_BYTES = 32 * 4096;
/** Text that no compression makes much shorter, a different one for each number. */
const noise = (seed: number): string =>
  Array.from({ length: 6 }, (_, turn) =>
    createHash('sha256').update(`${seed} ${turn}`).digest('base64url'),
  ).join('');
Given('a session that finds {int} flaws on as many lines, one in ten of them HIGH', function (count: number) {
  const names = Array.from({ length: count }, (_, index) => `eval(name_${index})`);
  newScene(this, `${names.join('\n')}\n`);
  this.state['flaws'] = names.map((quote, index) =>
    finding({
      quote,
      line: index + 1,
      severity: index % 10 === 0 ? 'HIGH' : 'MEDIUM',
      description: noise(index),
    }),
  );
});
/** A pass as the three jobs make it: the session finds what is not published yet, and all of it. */
When('passes follow one another for as long as one asks for the next', function () {
  const scene = sceneOf(this);
  const flaws = stored<Finding[]>(this, 'flaws');
  const passes: { sent: Finding[]; left: boolean }[] = [];
  for (let next = true; next;) {
    const known = new Set(scene.earlier?.analysis.runs[0].results.map(lineOf));
    rmSync(join(scene.root, 'outputs'), { force: true });
    run(
      scene,
      'pack',
      answered(scene, structured({ candidates: flaws.filter(({ line }) => !known.has(line)) })),
    );
    assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
    const { candidates, left } = outputs(scene) as { candidates: string; left: string };
    assert.ok(Buffer.byteLength(`CANDIDATES=${candidates}\0`) <= VARIABLE_BYTES);
    const sent = unpacked(candidates);
    run(scene, 'judge', answered(scene, structured({ verdicts: confirmed(sent) })));
    assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
    run(scene, 'sarif', { CANDIDATES: candidates, VERDICTS: outputs(scene)['verdicts']! });
    const { analysis, unjudged } = made(scene);
    assert.equal(unjudged, false);
    scene.earlier = { analysis, files: { 'src/run.py': textOf(scene, 'src/run.py') } };
    passes.push({ sent, left: left === 'true' });
    next = sent.length > 0;
  }
  this.state['passes'] = passes;
});
Then(
  'every one of the {int} flaws is an alert, the HIGH ones after the first pass',
  function (count: number) {
    const { earlier } = sceneOf(this);
    const passes = stored<{ sent: Finding[]; left: boolean }[]>(this, 'passes');
    const lines = earlier!.analysis.runs[0].results.map(lineOf).sort((a, b) => a - b);
    assert.deepEqual(
      lines,
      Array.from({ length: count }, (_, index) => index + 1),
    );
    assert.equal(passes[0]!.sent.filter(({ severity }) => severity === 'HIGH').length, count / 10);
    // The passes that left something, then the one that sent the rest, then the one that found nothing.
    assert.ok(passes.length > 2, 'one pass held them all: the scenario proves nothing');
    assert.deepEqual(
      passes.map(({ left }) => left),
      passes.map((_, index) => index < passes.length - 2),
    );
    assert.deepEqual(passes.at(-1)!.sent, []);
  },
);

/** The analysis GitHub gives back: the one the script makes of the finding, confirmed, on that line. */
function heldBefore(scene: Scene, line = 1): NonNullable<Scene['earlier']> {
  report(scene, 'sarif', [finding({ line, description: 'Said before.' })], [verdict()]);
  return { analysis: made(scene).analysis, files: { 'src/run.py': textOf(scene, 'src/run.py') } };
}
Given('the analysis before held an alert on its line {int}', function (line: number) {
  const scene = sceneOf(this);
  scene.earlier = heldBefore(scene, line);
  assert.deepEqual(scene.earlier.analysis.runs[0].results.map(lineOf), [line]);
});
When(/^the file becomes "([^]*)" and the scan finds nothing$/, function (text: string) {
  const scene = sceneOf(this);
  put(scene, 'src/run.py', `${spelled(text)}\n`);
  report(scene, 'sarif', [], []);
});
When('the file {} and the scan finds nothing', function (change: string) {
  const scene = sceneOf(this);
  if (change === 'is removed') rmSync(join(scene.root, 'src/run.py'));
  else {
    assert.equal(change, 'leaves the area');
    put(scene, 'state/scan-parts.json', JSON.stringify({ areas: { steps: ['src/first.py'] }, parts: {} }));
  }
  report(scene, 'sarif', [], []);
});
Then('the alert of the analysis before is {}', function (place: string) {
  const { alerts } = made(sceneOf(this));
  const [before] = sceneOf(this).earlier!.analysis.runs[0].results;
  if (place === 'closed') {
    assert.deepEqual(alerts, []);
    return;
  }
  assert.deepEqual(
    alerts.map((alert) => `at line ${lineOf(alert)}`),
    [place],
  );
  const { locations: _, ...said } = before!;
  const { locations: __, ...kept } = alerts[0]!;
  assert.deepEqual(kept, said);
});

/** A `gh` that answers from `forge.json` and writes down each call with the body it was given. */
const GH = `#!/usr/bin/env python3
import json, os, pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
assert sys.argv[1:3] == ["api", "--include"], sys.argv
asked = sys.argv[3].split("/architect-os/", 1)[1]
body = json.loads(pathlib.Path(sys.argv[sys.argv.index("--input") + 1]).read_text()) if "--input" in sys.argv else None
said = {"path": sys.argv[3], "options": sys.argv[4:], "body": body, "names": sorted(os.environ)}
with open(root / "calls", "a") as calls:
    calls.write(json.dumps(said) + "\\n")
forge = json.loads((root / "forge.json").read_text())
key = next(name for name in sorted(forge, key=len, reverse=True) if asked.startswith(name))
answer = forge[key].pop(0) if len(forge[key]) > 1 else forge[key][0]
(root / "forge.json").write_text(json.dumps(forge))
status = answer.get("status")
if status is None:
    sys.exit("error connecting to api.github.com")
# The form of gh 2.89: a line feed after the first line, both characters after a header.
print(f"HTTP/2.0 {status} Said")
for name, value in answer.get("headers", {}).items():
    print(f"{name}: {value}", end="\\r\\n")
print(end="\\r\\n")
text = answer.get("body")
print(text if isinstance(text, str) else json.dumps(text), end="")
sys.exit(0 if status < 300 else "gh: WALRUS")
`;
const ok = (body: unknown, status = 200): Answer => ({ status, body });
const NOT_FOUND: Answer = { status: 404, body: { message: 'no analysis found' } };
/** What GitHub says when it cannot answer now: the scenario of the waits reads the time the script gives each. */
const LATER: Answer[] = [
  { status: 502, headers: { 'Retry-After': '0' }, body: 'WALRUS' },
  { status: 429, headers: { 'Retry-After': '0' }, body: 'WALRUS' },
];
const TOOL = 'Codebase scan of architect-os';
const alert = (number: number, tool = TOOL, area = 'steps') => ({
  number,
  tool: { name: tool },
  most_recent_instance: { category: `codebase-scan/${area}` },
});
/** A list GitHub gives by pages of 100, read until an empty one. */
const listed = (...items: unknown[]): Answer[] => [
  ...Array.from({ length: Math.ceil(items.length / 100) }, (_, page) =>
    ok(items.slice(page * 100, (page + 1) * 100)),
  ),
  ok([]),
];
const COMPLETE = ok({ processing_status: 'complete' });
const first: Record<string, Answer[]> = {
  'code-scanning/analyses': [NOT_FOUND],
  'code-scanning/alerts': [NOT_FOUND, ...listed(alert(7))],
  'code-scanning/sarifs': [ok({ id: 'one-upload' }, 202)],
  'code-scanning/sarifs/one-upload': [COMPLETE],
};
const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);
const FORGES: Record<string, (scene: Scene) => Record<string, Answer[]>> = {
  'nothing was ever sent': () => first,
  'the area has an analysis with that alert': (scene) => {
    const { analysis, files } = heldBefore(scene);
    return {
      ...first,
      'code-scanning/analyses': listed(
        { id: 1, category: 'codebase-scan/data', tool: { name: TOOL }, commit_sha: SHA },
        { id: 2, category: 'codebase-scan/steps', tool: { name: 'Another tool' }, commit_sha: SHA },
        { id: 3, category: 'codebase-scan/steps', tool: { name: TOOL }, commit_sha: BEFORE },
        { id: 4, category: 'codebase-scan/steps', tool: { name: TOOL }, commit_sha: SHA },
      ),
      'code-scanning/analyses/3': [ok(analysis)],
      [`contents/src/run.py?ref=${BEFORE}`]: [ok(files['src/run.py'])],
      'code-scanning/alerts': [...listed(alert(7)), ...listed(alert(7))],
    };
  },
  'another tool and another area have alerts': () => ({
    ...first,
    'code-scanning/analyses': [ok([])],
    'code-scanning/alerts': [
      ...listed(alert(5, 'Another tool'), alert(6, TOOL, 'data')),
      ...listed(alert(5, 'Another tool'), alert(6, TOOL, 'data'), alert(7), alert(8, TOOL, 'data')),
    ],
  }),
  'the area has 1000 alerts': () => ({
    ...first,
    'code-scanning/alerts': [
      ...listed(...range(1000).map((number) => alert(number))),
      ...listed(...range(1001).map((number) => alert(number))),
    ],
  }),
  'GitHub does not know the upload at once': () => ({
    ...first,
    'code-scanning/sarifs/one-upload': [NOT_FOUND, COMPLETE],
  }),
  'GitHub answers each call later': () =>
    Object.fromEntries(Object.entries(first).map(([path, answers]) => [path, [...LATER, ...answers]])),
  'GitHub refuses the token': () => ({
    ...first,
    'code-scanning/analyses': [{ status: 403, body: `Forbidden ${TOKEN}` }],
  }),
  'GitHub refuses the analysis': () => ({
    ...first,
    'code-scanning/sarifs': [{ status: 422, body: 'WALRUS' }],
  }),
  'GitHub cannot process the analysis': () => ({
    ...first,
    'code-scanning/sarifs/one-upload': [ok({ processing_status: 'failed', errors: ['WALRUS'] })],
  }),
  'GitHub answers another shape': () => ({ ...first, 'code-scanning/sarifs': [ok({ message: 'WALRUS' })] }),
  'GitHub answers what is not JSON': () => ({ ...first, 'code-scanning/sarifs': [ok('<html>WALRUS')] }),
};
Given('a code scanning where {}', function (what: string) {
  const scene = sceneOf(this);
  const forge = FORGES[what];
  assert.ok(forge !== undefined, `no code scanning where "${what}"`);
  const answers = forge(scene);
  mkdirSync(join(scene.root, 'bin'));
  writeFileSync(join(scene.root, 'bin/gh'), GH, { mode: 0o755 });
  put(scene, 'forge.json', JSON.stringify(answers));
});
When('the scan is published with one confirmed finding', function () {
  report(sceneOf(this), 'publish', [finding()], [verdict()]);
});
When('the scan is published with one finding nobody judged', function () {
  report(sceneOf(this), 'publish', [finding()], []);
});

interface Call {
  path: string;
  options: string[];
  body: { commit_sha: string; ref: string; sarif: string; tool_name: string } | null;
  names: string[];
}
const callsOf = ({ root }: Scene): Call[] =>
  readFileSync(join(root, 'calls'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Call);

Then(
  /^it exits 0, gives the alerts "([^"]+)" and says that the part is (read again|done)$/,
  function (alerts: string, next: string) {
    const scene = sceneOf(this);
    assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
    const count = (JSON.parse(alerts) as number[]).length;
    // The log is public: how many the alerts are is in the queue of the owner too, and nothing else is said.
    assert.deepEqual(JSON.parse(scene.ran.stdout), { event: 'scan-published', part: 'steps 2', new: count });
    assert.deepEqual(outputs(scene), { alerts, again: String(next === 'read again') });
  },
);
Then(
  'GitHub received one analysis of main at the commit of the run, with {int} alert(s)',
  function (alerts: number) {
    const scene = sceneOf(this);
    const calls = callsOf(scene);
    // A call GitHub did not answer is made again, with the same analysis.
    const sent = new Set(calls.flatMap(({ body }) => (body === null ? [] : [JSON.stringify(body)])));
    assert.equal(sent.size, 1);
    const { sarif, ...rest } = JSON.parse([...sent][0]!) as NonNullable<Call['body']>;
    assert.deepEqual(rest, { commit_sha: SHA, ref: 'refs/heads/main', tool_name: TOOL });
    const analysis = JSON.parse(gunzipSync(Buffer.from(sarif, 'base64')).toString()) as Analysis;
    assert.equal(analysis.runs[0].results.length, alerts);
    assert.equal(analysis.runs[0].tool.driver.name, TOOL);
    for (const { path, names } of calls) {
      assert.match(path, /^repos\/cdeust\/architect-os\/(?:code-scanning|contents)\//);
      // No answer of the model is in the environment of `gh`.
      for (const name of ['CANDIDATES', 'VERDICTS']) assert.ok(!names.includes(name), name);
    }
  },
);
Then('nothing it printed is a text of the finding', function () {
  assertSilent(sceneOf(this));
});
Then('it exits 3, gives no alert and says only {string}', function (said: string) {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stdout, scene.ran.stderr], [3, '', `${said}\n`]);
  assert.deepEqual(outputs(scene), {});
  assertSilent(scene);
});

When('the first session of the scan is prepared', function () {
  run(sceneOf(this), 'prepare', {});
});
Then('it is given the files of its part, and of the area the flaw published already', function () {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stdout, scene.ran.stderr], [0, '', '']);
  assert.equal(textOf(scene, '.scan/files.txt'), 'src/run.py\nsrc/link.py\nsrc/gone.py\n');
  const [known, ...others] = JSON.parse(textOf(scene, '.scan/known.json')) as Record<string, unknown>[];
  const { flaw, ...place } = known!;
  assert.deepEqual([place, others], [{ file: 'src/run.py', line: 1, category: 'injection' }, []]);
  assert.ok((flaw as string).startsWith('Said before.'), flaw as string);
});
When('the second session of the scan is prepared for two findings', function () {
  run(sceneOf(this), 'unpack', { CANDIDATES: packed([finding(), finding({ line: 9 })]) });
});
Then('it is given both, each with its rank', function () {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stdout, scene.ran.stderr], [0, '', '']);
  assert.deepEqual(JSON.parse(textOf(scene, '.scan/candidates.json')), [
    { candidate: 1, ...finding() },
    { candidate: 2, ...finding({ line: 9 }) },
  ]);
});

/** `pause` alone, at a clock that says 1000: the script would wait for that long. */
const PAUSE = `
import importlib.util, json, sys, time
spec = importlib.util.spec_from_file_location("report", sys.argv[1])
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)
time.time = lambda: 1000
print(json.dumps(report.pause(int(sys.argv[2]), json.loads(sys.argv[3]))))
`;
Then(
  /^a call that ends with status (\d+) and (.+) is made again after (\d+) seconds$/,
  function (status: string, headers: string, seconds: string) {
    assert.equal(pauseOf(status, headers), Number(seconds));
  },
);
Then(/^a call that ends with status (\d+) and (.+) is not made again$/, function (status, headers) {
  assert.equal(pauseOf(status as string, headers as string), null);
});
function pauseOf(status: string, headers: string): unknown {
  const { stdout, stderr } = spawnSync('python3', ['-I', '-B', '-c', PAUSE, SCRIPT, status, headers], {
    encoding: 'utf8',
  });
  assert.equal(stderr, '');
  return JSON.parse(stdout);
}
