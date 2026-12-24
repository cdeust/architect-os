import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cpSync,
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
import { SCAN, SCAN_STEP } from '../../tools/watch/src/application/scan.js';
import { InMemoryCi } from '../../tools/watch/src/infrastructure/in-memory-ci.js';
import { InMemoryFiles } from '../../tools/watch/src/infrastructure/in-memory-files.js';
import { COMMITTED, PARTS, SCANS, selectJob } from '../../tools/watch/src/infrastructure/scan-command.js';
import { Given, ROOT, Then, When, stored } from './helpers.js';

/** The script of the recurring scan (docs/design/journal/421.md), run by python3 as its jobs run it. */

const FOLDER = join(ROOT, '.github/claude-scan');
const SCRIPT = join(FOLDER, 'report.py');
/** What the program of the rhythm prints: `select` and the script read the same (docs/design/journal/431.md). */
const RHYTHM = 'rattle/tables/scan_rhythm.tsv';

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
/**
 * An analysis as GitHub gives it back: "a subset of the analysis data that was uploaded" ("Get a code scanning analysis
 * for a repository"), whose example shows of a result its rule, its text and the line it starts on.
 */
const givenBack = ({ runs: [run] }: Analysis): object => ({
  runs: [
    {
      tool: { driver: { name: run.tool.driver.name } },
      results: run.results.map(({ ruleId, message, locations: [{ physicalLocation }] }) => ({
        ruleId,
        message,
        locations: [
          {
            physicalLocation: {
              artifactLocation: physicalLocation.artifactLocation,
              region: { startLine: physicalLocation.region['startLine'] },
            },
          },
        ],
      })),
    },
  ],
});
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
const LATER_SHA = '89abcdef0123456789abcdef0123456789abcdef';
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
type Name = 'candidates' | 'verdicts';
const packed = (name: Name, items: readonly unknown[]): string =>
  gzipSync(JSON.stringify({ [name]: items })).toString('base64');
const unpacked = (name: Name, text: string): Finding[] =>
  (JSON.parse(gunzipSync(Buffer.from(text, 'base64')).toString()) as Record<Name, Finding[]>)[name];

const sceneOf = (world: ArchitectWorld): Scene => stored<Scene>(world, 'scan');
const put = ({ root }: Scene, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const textOf = ({ root }: Scene, path: string): string => readFileSync(join(root, path), 'utf8');

function run(scene: Scene, command: string, env: Record<string, string>, script = SCRIPT): void {
  const { root, earlier } = scene;
  if (earlier !== undefined) {
    const held = { analysis: givenBack(earlier.analysis), files: earlier.files };
    put(scene, 'state/earlier.json', JSON.stringify(held));
  }
  const { status, stdout, stderr } = spawnSync('python3', ['-I', '-B', script, command], {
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
      GITHUB_RUN_ATTEMPT: '1',
      NONE: 'false',
      GITHUB_OUTPUT: join(root, 'outputs'),
      GH_TOKEN: TOKEN,
      ...env,
    },
  });
  scene.ran = { status, stdout, stderr };
}
const report = (scene: Scene, command: string, found: readonly unknown[], judged: readonly unknown[]): void =>
  run(scene, command, { CANDIDATES: packed('candidates', found), VERDICTS: packed('verdicts', judged) });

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
const spelled = (text: string): string =>
  text.replaceAll('\\n', '\n').replaceAll('\\f', '\f').replaceAll('\\r', '\r');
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
  assert.deepEqual(rules, category === '' ? [] : [category]);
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
    const [alert] = made(sceneOf(this)).alerts;
    const mark = alert!.partialFingerprints.primaryLocationLineHash;
    assert.equal(
      alert!.message.text,
      `${description} Exploit scenario: ${exploit_scenario} Recommendation: ${recommendation} Validation: ${validation}. [HIGH, run 900 of steps 2, identity ${mark}]`,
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
    'doubted',
    'new',
    'raised',
    'refuted',
    'repeated',
    'unjudged',
    'unplaced',
    'unproven',
  ]);
  const held = Object.entries(counts).filter(([, count]) => count !== 0);
  assert.equal(held.map(([name, count]) => `${count} ${name}`).join(', '), text);
});
Then(
  'the analysis is of the category {string} and gives one rule to each category, whatever the severity',
  function (category: string) {
    const [{ tool, automationDetails }] = made(sceneOf(this)).analysis.runs;
    // GitHub reads the category before the last slash.
    assert.equal(automationDetails.id, `${category}/900`);
    const schema = JSON.parse(readFileSync(join(FOLDER, 'candidates.schema.json'), 'utf8')) as {
      properties: { candidates: { items: { properties: Record<string, { enum: string[] }> } } };
    };
    const { category: categories } = schema.properties.candidates.items.properties;
    assert.deepEqual(tool.driver.rules.map(({ id }) => id).sort(), [...categories!.enum].sort());
    // A severity of the rule would be shown in the place of the level of each alert.
    for (const rule of tool.driver.rules) assert.ok(!JSON.stringify(rule).includes('severity'), rule.id);
  },
);

const CREDENTIAL = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const DESCRIPTIONS: Record<string, string> = {
  'a credential, a line break and a character nobody sees': `The key ${CREDENTIAL} is\nsent\u200b.`,
  'a link': 'See [the fix](https://example.com/fix).',
  'a link whose two halves a character nobody sees separates':
    'See [the fix]\u200b(https://example.com/fix).',
  'a link whose text is a credential': `See [the ${CREDENTIAL}](https://example.com/fix).`,
};
When('the scan describes its finding with {}', function (what: string) {
  const description = DESCRIPTIONS[what];
  assert.ok(description !== undefined, `no description with "${what}"`);
  report(sceneOf(this), 'sarif', [finding({ description })], [verdict()]);
});
Then('the message of its alert starts with {string}', function (message: string) {
  const { ran } = sceneOf(this);
  const { text } = made(sceneOf(this)).alerts[0]!.message;
  assert.ok(!ran.stdout.includes(CREDENTIAL));
  assert.ok(text.startsWith(`${message} Exploit scenario: `), text);
});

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
    const sent = unpacked('candidates', candidates);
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

/** The analysis before: the one the script makes of the finding, confirmed, for the run before unless another is named. */
function heldBefore(
  scene: Scene,
  over: Partial<Finding> = {},
  by: { GITHUB_RUN_ID?: string; PART?: string } = {},
): NonNullable<Scene['earlier']> {
  const found = [finding({ description: 'Said before.', ...over })];
  const env = {
    CANDIDATES: packed('candidates', found),
    VERDICTS: packed('verdicts', confirmed(found)),
    GITHUB_RUN_ID: '899',
    ...by,
  };
  run(scene, 'sarif', env);
  return { analysis: made(scene).analysis, files: { 'src/run.py': textOf(scene, 'src/run.py') } };
}
Given('the analysis before held an alert on its line {int}', function (line: number) {
  const scene = sceneOf(this);
  scene.earlier = heldBefore(scene, { line });
  assert.deepEqual(scene.earlier.analysis.runs[0].results.map(lineOf), [line]);
});
/** A model may write what the end of an alert looks like: only the end the script wrote counts. */
Given('the analysis before held an alert on its line 1, whose text holds {string}', function (text: string) {
  const scene = sceneOf(this);
  scene.earlier = heldBefore(scene, { description: text });
});
Given('the analysis before held an alert on its line 1 as {string}', function (severity: string) {
  const scene = sceneOf(this);
  scene.earlier = heldBefore(scene, { severity });
  assert.equal(scene.earlier.analysis.runs[0].results[0]!.level, 'warning');
});
When('the scan found it again as {string}, confirmed', function (severity: string) {
  report(sceneOf(this), 'sarif', [finding({ severity })], [verdict()]);
});
Then(
  'its alert is the one of the analysis before, now {string}, and says both what shows it and what it said before',
  function (level: string) {
    const scene = sceneOf(this);
    const [before] = scene.earlier!.analysis.runs[0].results;
    const { alerts } = made(scene);
    assert.deepEqual(
      alerts.map((alert) => [alert.ruleId, alert.level, alert.partialFingerprints, alert.locations]),
      [[before!.ruleId, level, before!.partialFingerprints, before!.locations]],
    );
    const { text } = alerts[0]!.message;
    assert.ok(text.startsWith(TEXTS.description), text);
    assert.ok(text.includes(' Published before as MEDIUM: Said before. Exploit scenario: '), text);
    assert.ok(text.endsWith(` [HIGH, run 900 of steps 2, identity ${MARK}]`), text);
  },
);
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
/** The identity of the first alert of the finding: 16 digits of its file, its line of text and its category. */
const MARK = `${createHash('sha256').update('src/run.py\0eval(name)\0injection').digest('hex').slice(0, 16)}:1`;
const alert = (number: number, { tool = TOOL, area = 'steps', mark = MARK } = {}) => ({
  number,
  tool: { name: tool },
  most_recent_instance: {
    category: `codebase-scan/${area}`,
    message: { text: tool === TOOL ? `A flaw. [HIGH, run 900 of steps 2, identity ${mark}]` : 'A flaw.' },
  },
});
/** Of another flaw, whatever its rank among those of one text. */
const other = (number: number) => alert(number, { mark: `${'0'.repeat(16)}:${number}` });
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
  'code-scanning/alerts': listed(alert(7)),
  'code-scanning/sarifs': [ok({ id: 'one-upload' }, 202)],
  'code-scanning/sarifs/one-upload': [COMPLETE],
};
/** The area has an analysis, made of the text of the checkout, at a commit that is not ahead of the run's. */
const withEarlier = (
  scene: Scene,
  over: Partial<Finding> = {},
  by?: { GITHUB_RUN_ID?: string; PART?: string },
): Record<string, Answer[]> => {
  const { analysis, files } = heldBefore(scene, over, by);
  return {
    ...first,
    'code-scanning/analyses': listed(
      { id: 1, category: 'codebase-scan/data', tool: { name: TOOL }, commit_sha: SHA },
      { id: 2, category: 'codebase-scan/steps', tool: { name: 'Another tool' }, commit_sha: SHA },
      { id: 3, category: 'codebase-scan/steps', tool: { name: TOOL }, commit_sha: BEFORE },
      { id: 4, category: 'codebase-scan/steps', tool: { name: TOOL }, commit_sha: SHA },
    ),
    'code-scanning/analyses/3': [ok(givenBack(analysis))],
    [`contents/src/run.py?ref=${BEFORE}`]: [ok(files['src/run.py'])],
    [`compare/${SHA}...${BEFORE}`]: [ok({ status: 'behind' })],
    'actions/runs/899': [ok({ id: 899 })],
    'actions/runs/899/jobs': jobsThatEnded(
      ['steps 1 / Hold', 'failure'],
      ['steps 2 / Report / Publish / Alerts', 'success'],
      ['steps 2 / Hold', 'success'],
    ),
  };
};
/** The analysis the script sent, as GitHub holds it for the next publication. */
const sentBy = (scene: Scene): Analysis => {
  const sent = callsOf(scene).flatMap(({ body }) => (body === null ? [] : [body.sarif]));
  return JSON.parse(gunzipSync(Buffer.from(sent.at(-1)!, 'base64')).toString()) as Analysis;
};
/** The jobs of a run, each started a minute after the one before. */
const jobsThatEnded = (...ended: [name: string, conclusion: string][]): Answer[] => [
  ok({
    jobs: ended.map(([name, conclusion], minute) => ({
      name,
      conclusion,
      started_at: `2026-03-30T02:${10 + minute}:00Z`,
    })),
  }),
  ok({ jobs: [] }),
];
const LATER_TEXT = 'import os\neval(name)\nos.system(name)\n';
const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);
const FORGES: Record<string, (scene: Scene) => Record<string, Answer[]>> = {
  'nothing was ever sent': () => first,
  'the area has an analysis with that alert': (scene) => withEarlier(scene),
  'the area has that alert as MEDIUM': (scene) => withEarlier(scene, { severity: 'MEDIUM' }),
  'a maintainer dismissed that alert as MEDIUM': (scene) => ({
    ...withEarlier(scene, { severity: 'MEDIUM' }),
    'code-scanning/alerts?state=open': listed(other(6)),
  }),
  'this run sent that alert and stopped there': (scene) => withEarlier(scene, {}, { GITHUB_RUN_ID: '900' }),
  'another part of this run gave that alert': (scene) =>
    withEarlier(scene, {}, { GITHUB_RUN_ID: '900', PART: 'steps 1' }),
  'the run that gave that alert could not tell the owner': (scene) => ({
    ...withEarlier(scene),
    'actions/runs/899/jobs': jobsThatEnded(
      ['steps 1 / Report / Publish / Alerts', 'success'],
      ['steps 1 / Hold', 'success'],
      ['steps 2 / Report / Publish / Alerts', 'success'],
      ['steps 2 / Hold', 'failure'],
    ),
  }),
  'the run that gave that alert told the owner of an attempt before alone': (scene) => ({
    ...withEarlier(scene),
    'actions/runs/899/jobs': jobsThatEnded(
      ['steps 2 / Report / Publish / Alerts', 'success'],
      ['steps 2 / Hold', 'success'],
      ['steps 2 / Report / Publish / Alerts', 'failure'],
      ['steps 2 / Hold', 'skipped'],
    ),
  }),
  'the run that gave that alert stopped before it told the owner': (scene) => ({
    ...withEarlier(scene),
    'actions/runs/899/jobs': jobsThatEnded(['steps 2 / Report / Publish / Alerts', 'success']),
  }),
  'GitHub no longer has the run that gave that alert': (scene) => ({
    ...withEarlier(scene),
    'actions/runs/899': [NOT_FOUND],
  }),
  'the area has an analysis of a later commit, with a flaw on a line this one has not': (scene) => {
    const present = textOf(scene, 'src/run.py');
    put(scene, 'src/run.py', LATER_TEXT);
    const { analysis } = heldBefore(scene, { line: 3, quote: 'os.system(name)' });
    put(scene, 'src/run.py', present);
    return {
      ...first,
      'code-scanning/analyses': listed({
        id: 3,
        category: 'codebase-scan/steps',
        tool: { name: TOOL },
        commit_sha: LATER_SHA,
      }),
      'code-scanning/analyses/3': [ok(givenBack(analysis))],
      [`contents/src/run.py?ref=${LATER_SHA}`]: [ok(LATER_TEXT)],
      [`compare/${SHA}...${LATER_SHA}`]: [ok({ status: 'ahead' })],
      'code-scanning/alerts': listed(other(5), alert(7)),
    };
  },
  'another tool and another area have alerts': () => ({
    ...first,
    'code-scanning/analyses': [ok([])],
    'code-scanning/alerts': listed(
      alert(5, { tool: 'Another tool' }),
      alert(6, { area: 'data' }),
      alert(7),
      alert(8, { area: 'data' }),
    ),
  }),
  'the area has 1000 alerts': () => ({
    ...first,
    'code-scanning/alerts': listed(...range(1000).map(other), alert(1001)),
  }),
  'GitHub does not know the upload at once': () => ({
    ...first,
    'code-scanning/sarifs/one-upload': [NOT_FOUND, COMPLETE],
  }),
  'GitHub leaves the first call without an answer': () => ({
    ...first,
    'code-scanning/analyses': [{}, NOT_FOUND],
  }),
  'GitHub answers each call later': () =>
    Object.fromEntries(Object.entries(first).map(([path, answers]) => [path, [...LATER, ...answers]])),
  'GitHub refuses the token': () => ({
    ...first,
    'code-scanning/analyses': [{ status: 403, body: `Forbidden ${TOKEN}` }],
  }),
  // Each says a time past the hour of a call: it is waited for by another attempt.
  'GitHub has a limit, by its status, longer than a call': () => ({
    ...first,
    'code-scanning/analyses': [{ status: 429, headers: { 'Retry-After': '3601' }, body: 'WALRUS' }],
  }),
  'GitHub has a limit, by a header, longer than a call': () => ({
    ...first,
    'code-scanning/analyses': [{ status: 403, headers: { 'Retry-After': '3601' }, body: 'WALRUS' }],
  }),
  'GitHub has a limit, by its hour, longer than a call': () => ({
    ...first,
    'code-scanning/analyses': [
      {
        status: 403,
        headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '99999999999' },
        body: 'WALRUS',
      },
    ],
  }),
  'GitHub refuses the token, with calls left': () => ({
    ...first,
    'code-scanning/analyses': [{ status: 403, headers: { 'X-RateLimit-Remaining': '9' }, body: 'WALRUS' }],
  }),
  'GitHub lists an analysis it has not': (scene) => ({
    ...withEarlier(scene),
    'code-scanning/analyses/3': [NOT_FOUND],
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
function answers(scene: Scene, held: Record<string, Answer[]>): void {
  mkdirSync(join(scene.root, 'bin'));
  writeFileSync(join(scene.root, 'bin/gh'), GH, { mode: 0o755 });
  put(scene, 'forge.json', JSON.stringify(held));
}
Given('a code scanning where {}', function (what: string) {
  const scene = sceneOf(this);
  const forge = FORGES[what];
  assert.ok(forge !== undefined, `no code scanning where "${what}"`);
  answers(scene, forge(scene));
});
When('the scan is published with one confirmed finding', function () {
  report(sceneOf(this), 'publish', [finding()], [verdict()]);
});
/** Two publications, each after the one before: the calls of the second alone are kept. */
When('the scan finds nothing, is published, and is published again by the next run', function () {
  const scene = sceneOf(this);
  const forge = JSON.parse(readFileSync(join(scene.root, 'forge.json'), 'utf8')) as Record<string, Answer[]>;
  report(scene, 'publish', [], []);
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
  const analysis = sentBy(scene);
  for (const file of ['calls', 'outputs']) rmSync(join(scene.root, file));
  put(
    scene,
    'forge.json',
    JSON.stringify({ ...forge, 'code-scanning/analyses/3': [ok(givenBack(analysis))] }),
  );
  const none = { CANDIDATES: packed('candidates', []), VERDICTS: packed('verdicts', []) };
  run(scene, 'publish', { ...none, GITHUB_RUN_ID: '901' });
});
Then('the second publication asks nothing of the run that gave the alert', function () {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stderr, outputs(scene)['alerts']], [0, '', '[]']);
  assert.deepEqual(
    callsOf(scene).filter(({ path }) => path.includes('/actions/')),
    [],
  );
  assert.match(sentBy(scene).runs[0].results[0]!.message.text, / \[HIGH, run 899 of steps 2, told, /);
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
      assert.match(path, /^repos\/cdeust\/architect-os\/(?:actions|code-scanning|contents|compare)\//);
      // No answer of the model is in the environment of `gh`.
      for (const name of ['CANDIDATES', 'VERDICTS']) assert.ok(!names.includes(name), name);
    }
  },
);
Then('it exits 0, sends GitHub nothing, gives no alert and says that the part is read again', function () {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
  assert.deepEqual(JSON.parse(scene.ran.stdout), { event: 'scan-late', part: 'steps 2' });
  assert.deepEqual(outputs(scene), { alerts: '[]', again: 'true' });
  assert.deepEqual(
    callsOf(scene).filter(({ body }) => body !== null),
    [],
  );
});
Then('nothing it printed is a text of the finding', function () {
  assertSilent(sceneOf(this));
});
Then(/^it exits 3, gives no alert and says only "(.+?)"(, and starts again|)$/, function (said, again) {
  const scene = sceneOf(this);
  const told = again === '' ? '' : '::notice title=No answer::GITHUB\n';
  assert.deepEqual([scene.ran.status, scene.ran.stdout, scene.ran.stderr], [3, told, `${said}\n`]);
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
  assert.deepEqual(
    [place, others],
    [{ file: 'src/run.py', line: 1, category: 'injection', severity: 'HIGH' }, []],
  );
  assert.match(flaw as string, /^Said before\. .* confidence 1\.00\.$/);
});
When('the second session of the scan is prepared for two findings', function () {
  run(sceneOf(this), 'unpack', { CANDIDATES: packed('candidates', [finding(), finding({ line: 9 })]) });
});
Then('it is given both, each with its rank', function () {
  const scene = sceneOf(this);
  assert.deepEqual([scene.ran.status, scene.ran.stdout, scene.ran.stderr], [0, '', '']);
  assert.deepEqual(JSON.parse(textOf(scene, '.scan/candidates.json')), [
    { candidate: 1, ...finding() },
    { candidate: 2, ...finding({ line: 9 }) },
  ]);
});

/**
 * The file as the job `select` writes it, for a repository of two files that each fill a part: `admit` reads the second
 * of the choice, and asks about a part the choice holds.
 */
Given(
  'a list of the parts, written by the job "select" of {string}, where {string} is one',
  async function (time: string, part: string) {
    const scans = JSON.parse(readFileSync(join(ROOT, SCANS), 'utf8')) as { sessionBytes: number };
    const state = new InMemoryFiles();
    const files = ['src/link.py', 'src/run.py'];
    state.write(
      COMMITTED,
      files.map((file) => `100644 blob ${SHA} ${scans.sessionBytes}\t${file}\0`).join(''),
    );
    const repository = new InMemoryFiles();
    const area = { id: 'steps', files: '^src/', everyDays: 7 };
    repository.write(SCANS, JSON.stringify({ ...scans, areas: [area] }));
    repository.write(RHYTHM, readFileSync(join(ROOT, RHYTHM), 'utf8'));
    const host = { repository, clock: () => new Date(time), write: () => true, warn: assert.fail };
    assert.equal(await selectJob(host, new InMemoryCi([]), state, () => undefined), 0);
    const { parts } = JSON.parse(state.read(PARTS)!) as { parts: Record<string, string[]> };
    assert.deepEqual(parts, { 'steps 1': ['src/link.py'], 'steps 2': ['src/run.py'] });
    assert.ok(part in parts, `the choice holds no part "${part}"`);
    put(sceneOf(this), 'state/scan-parts.json', state.read(PARTS)!);
  },
);

/** The runs of the scan as GitHub lists them, the last one first, each with its jobs. */
interface Made {
  at: string;
  /** When it was started again, if it was. */
  again?: string;
  id?: number;
  part?: string;
  asked?: 'success' | 'failure' | 'skipped';
  over?: Record<string, unknown>;
}
const BEFORE_CHOICE = '2026-03-31T05:42:59Z';
const AFTER_CHOICE = '2026-03-31T05:43:00Z';
const job = (name: string, started_at: string, conclusion: string) => ({
  name,
  started_at,
  steps: [
    { name: 'Checkout repository', conclusion: 'success' },
    { name: SCAN_STEP, conclusion },
  ],
});
function scansOfMain(...runs: Made[]): Record<string, Answer[]> {
  const paged = (key: string, items: readonly unknown[]): Answer[] =>
    listed(...items).map(({ status, body }) => ({
      status: status!,
      body: { total_count: items.length, [key]: body },
    }));
  const wire = runs.map(({ id = 901, at, again, over }) => ({
    id,
    event: 'schedule',
    head_repository: { full_name: 'cdeust/architect-os' },
    head_branch: 'main',
    created_at: at,
    updated_at: again ?? at,
    ...over,
  }));
  const jobs = runs.map(({ id = 901, at, again, part = 'steps 2', asked = 'success' }) => {
    // Its other jobs, whose step has the same name, and the job of another part.
    const others = [job('Select', at, 'success'), job(`${part} / Report / Validate`, at, 'success')];
    const own = job(`${part} / ${SCAN}`, again ?? at, asked);
    return [`actions/runs/${id}/jobs`, paged('jobs', [...others, own])] as const;
  });
  return {
    [`actions/workflows/codebase-scan.yml/runs?branch=main&created=%3E%3D2026-03-01T05:43:00Z`]: paged(
      'workflow_runs',
      wire,
    ),
    ...Object.fromEntries(jobs),
  };
}
/** A list with 100 others before it. */
const last = <T>(item: T, before: (rank: number) => T): T[] => [...range(100).map(before), item];
const SCANNED: Record<string, () => Record<string, Answer[]>> = {
  'main is still at the commit of the run': () => ({
    ...scansOfMain(),
    'commits/main': [ok({ sha: SHA })],
  }),
  'main is at a later commit': () => ({ ...scansOfMain(), 'commits/main': [ok({ sha: LATER_SHA })] }),
  'no other run was made': () => scansOfMain(),
  'this run asked one, in an attempt before': () => scansOfMain({ id: 900, at: AFTER_CHOICE }),
  'a run asked one before the choice': () => scansOfMain({ at: BEFORE_CHOICE }),
  'a run asked one after the choice': () => scansOfMain({ at: AFTER_CHOICE }),
  'a run asked one after the choice, and it failed': () =>
    scansOfMain({ at: AFTER_CHOICE, asked: 'failure' }),
  'an older run was started again after it, and asked one': () =>
    scansOfMain({ at: '2026-03-01T05:43:00Z', again: AFTER_CHOICE }),
  'a run came to the part after the choice, and asked none': () =>
    scansOfMain({ at: AFTER_CHOICE, asked: 'skipped' }),
  'a run asked one about another part': () => scansOfMain({ at: AFTER_CHOICE, part: 'steps 1' }),
  'a run of a pull request asked one after the choice': () =>
    scansOfMain({ at: AFTER_CHOICE, over: { event: 'pull_request' } }),
  'a run of a fork asked one after the choice': () =>
    scansOfMain({ at: AFTER_CHOICE, over: { head_repository: { full_name: 'other/architect-os' } } }),
  'the run that asked one is the last of 101': () =>
    scansOfMain(...last<Made>({ at: AFTER_CHOICE }, (rank) => ({ id: rank, at: BEFORE_CHOICE }))),
  'the job that asked one is the last of 101': () => ({
    ...scansOfMain({ at: AFTER_CHOICE }),
    'actions/runs/901/jobs': listed(
      ...last(job(`steps 2 / ${SCAN}`, AFTER_CHOICE, 'success'), (rank) =>
        job(`data ${rank} / ${SCAN}`, AFTER_CHOICE, 'success'),
      ),
    ).map(({ status, body }) => ({ status: status!, body: { total_count: 101, jobs: body } })),
  }),
  'GitHub refuses the list of the runs': () => ({ 'actions/workflows': [{ status: 403, body: 'WALRUS' }] }),
  'GitHub does not know the workflow': () => ({ 'actions/workflows': [NOT_FOUND] }),
};
Given('a scan of main where {}', function (what: string) {
  const held = SCANNED[what];
  assert.ok(held !== undefined, `no scan of main where "${what}"`);
  answers(sceneOf(this), held());
});
When('a session about the part {string} is asked for', function (part: string) {
  run(sceneOf(this), 'admit', { PART: part });
});
When(
  'a session about the part {string} is asked for, in attempt {int} of its run',
  function (part: string, attempt: number) {
    run(sceneOf(this), 'admit', { PART: part, GITHUB_RUN_ATTEMPT: String(attempt) });
  },
);

/** No compression makes random bytes shorter: this text alone is longer than a variable. */
const long = (): Finding => finding({ description: randomBytes(VARIABLE_BYTES).toString('base64') });
const FOUND: Record<string, () => Finding[]> = {
  nothing: () => [],
  'one flaw': () => [finding()],
  'a flaw no variable holds and then nothing': () => [long()],
  'a flaw no variable holds and then one flaw': () => [long(), finding()],
};
When('the first session of the scan finds {}', function (what: string) {
  const scene = sceneOf(this);
  run(scene, 'pack', answered(scene, structured({ candidates: FOUND[what]!() })));
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
});
Then(
  'the pass sends {}, has {} to judge, leaves something out and says that a flaw is in no alert',
  function (others: string, left: string) {
    const { candidates, ...said } = outputs(sceneOf(this));
    assert.deepEqual(unpacked('candidates', candidates!), FOUND[others]!());
    assert.deepEqual(said, { none: String(left === 'nothing'), left: 'true', unsent: 'true' });
  },
);
Then('there is {} to judge', function (what: string) {
  assert.equal(outputs(sceneOf(this))['none'], String(what === 'nothing'));
});
Then('the verdicts are an empty list, without an answer of a second session', function () {
  const scene = sceneOf(this);
  run(scene, 'judge', { ANSWER: '', NONE: outputs(scene)['none']! });
  assert.deepEqual([scene.ran.status, scene.ran.stdout, scene.ran.stderr], [0, '', '']);
  assert.deepEqual(unpacked('verdicts', outputs(scene)['verdicts']!), []);
});
/**
 * The three jobs in a row, each given what GitHub hands from the one before. The candidates are a secret of the job
 * that writes the verdicts: an output that holds one is never sent (docs.github.com, "Workflow syntax",
 * `jobs.<job_id>.outputs`), and the next job reads an empty text in its place.
 */
When('its verdicts are written and published, each job given what GitHub hands it', function () {
  const scene = sceneOf(this);
  const { candidates, none } = outputs(scene) as { candidates: string; none: string };
  run(scene, 'judge', { ANSWER: '', NONE: none });
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
  const verdicts = outputs(scene)['verdicts']!;
  rmSync(join(scene.root, 'outputs'));
  run(scene, 'publish', { CANDIDATES: candidates, VERDICTS: verdicts.includes(candidates) ? '' : verdicts });
});
Then('it listed the jobs of {int} of the runs', function (runs: number) {
  const listings = callsOf(sceneOf(this)).flatMap(
    ({ path }) => /\/runs\/(\d+)\/jobs\?/.exec(path)?.[1] ?? [],
  );
  assert.equal(new Set(listings).size, runs, listings.join(' '));
});
Then(/^it exits 0 and says that the part is (read|not read)$/, function (said: string) {
  const scene = sceneOf(this);
  const read = said === 'read';
  assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
  assert.deepEqual(JSON.parse(scene.ran.stdout), { event: 'scan-admitted', part: 'steps 2', read });
  assert.deepEqual(outputs(scene), { read: String(read) });
});

Then(
  /^after a reading that ended "(.*)" and left "(.*)", and a report that ended "(.*)" and says again "(.*)", the part is (\w+)$/,
  function (SCAN: string, LEFT: string, REPORT: string, AGAIN: string, end: string) {
    const scene = newScene(this, '');
    run(scene, 'end', { SCAN, LEFT, REPORT, AGAIN });
    assert.deepEqual([scene.ran.status, scene.ran.stderr], [0, '']);
    assert.deepEqual(JSON.parse(scene.ran.stdout), { event: 'scan-ended', part: 'steps 2', end });
    assert.deepEqual(outputs(scene), { end });
  },
);

/** What becomes of the table of the rhythm in a copy of the script and of what it reads. */
const TABLES_CHANGED: Record<string, (table: string) => string | undefined> = {
  'no table of the rhythm': () => undefined,
  'a table without one of its lines': (table) => table.replace('end\t1\t1\t1\t1\twhole\n', ''),
  'a table whose facts are in another order': (table) =>
    table.replace('end\tread\thanded_over', 'end\thanded_over\tread'),
};
Then(/^with (.+) the script exits 3 and says only "(.+)"$/, function (what: string, said: string) {
  const scene = newScene(this, '');
  for (const folder of ['claude', 'claude-scan', 'claude-security-review', 'claude-review']) {
    cpSync(join(ROOT, '.github', folder), join(scene.root, '.github', folder), { recursive: true });
  }
  const committed = readFileSync(join(ROOT, RHYTHM), 'utf8');
  const changed = TABLES_CHANGED[what]!(committed);
  assert.notEqual(changed, committed);
  if (changed !== undefined) put(scene, RHYTHM, changed);
  const read = { SCAN: 'success', LEFT: 'false', REPORT: 'success', AGAIN: 'false' };
  run(scene, 'end', read, join(scene.root, '.github/claude-scan/report.py'));
  assert.deepEqual(scene.ran, { status: 3, stdout: '', stderr: `${said}\n` });
  assert.deepEqual(outputs(scene), {});
});

/** `pause` alone, at a clock that says 1000: the script would wait for that long. */
const PAUSE = `
import importlib.util, json, sys, time
spec = importlib.util.spec_from_file_location("report", sys.argv[1])
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)
clock = [1000]
time.time = time.monotonic = lambda: clock[0]
patience, asked = report.Patience(), []
for status, headers, text in json.loads(sys.argv[2]):
    asked.append(patience.pause(status, headers, text))
    clock[0] += asked[-1] or 0
print(json.dumps(asked))
`;
Then(
  /^a call that ends with status (\d+) and (.+) is made again after (\d+) seconds$/,
  function (status: string, headers: string, seconds: string) {
    assert.deepEqual(pausesOf([Number(status), headers]), [Number(seconds)]);
  },
);
/** A call that GitHub ends the same way each time, at that clock: what the script says of it. */
const ENDS = `
import importlib.util, json, sys, time
spec = importlib.util.spec_from_file_location("report", sys.argv[1])
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)
clock, answer = [1000], json.loads(sys.argv[3])
time.time = time.monotonic = lambda: clock[0]
time.sleep = lambda seconds: clock.__setitem__(0, clock[0] + seconds)
forge = report.Forge({"GITHUB_REPOSITORY": "o/r", "GH_TOKEN": "of-nobody"})
forge.call = lambda path, options, body: answer
try:
    forge.text(sys.argv[2])
except report.Unavailable as ended:
    print(json.dumps([str(ended), ended.silent]))
`;
Then(
  /^a call to (\S+) that GitHub ends with status (\d+) and (\{.*\}) says "(.+)", and starts (the job again|nothing)$/,
  function (path: string, status: string, headers: string, said: string, starts: string) {
    const answer = JSON.stringify([Number(status), JSON.parse(headers), '']);
    const operands = ['-I', '-B', '-c', ENDS, join(ROOT, '.github/claude-scan/report.py'), path, answer];
    const ran = spawnSync('python3', operands, { encoding: 'utf8' });
    assert.equal(ran.stderr, '');
    assert.deepEqual(JSON.parse(ran.stdout), [said, starts === 'the job again']);
  },
);
const LIMIT = JSON.stringify({
  message: 'You have exceeded a secondary rate limit. Please wait a few minutes.',
});
const NO_TIME = '{"x-ratelimit-remaining": "9"}';
Then(
  /^a call that meets a limit without a time, with status (\d+), is made again after "(.+)" seconds, then no more$/,
  function (status: string, seconds: string) {
    const waits = seconds.split(' ').map(Number);
    const refused: Refused = [Number(status), NO_TIME, LIMIT];
    assert.deepEqual(pausesOf(...Array<Refused>(waits.length + 1).fill(refused)), [...waits, null]);
  },
);
/** What GitHub answers a call that goes on failing, and the waits: `null` is the end. */
const LASTING: Record<string, { refusals: Refused[]; waits: (number | null)[] }> = {
  'a limit that says when, each time': {
    refusals: Array<Refused>(5).fill([403, '{"retry-after": "900"}', LIMIT]),
    waits: [900, 900, 900, 900, null],
  },
  'limits that say when and limits that do not': {
    refusals: [
      [403, '{"retry-after": "900"}', LIMIT],
      [429, NO_TIME],
      [403, '{"retry-after": "1500"}', LIMIT],
      [403, NO_TIME, LIMIT],
      [429, '{"retry-after": "1021"}'],
      [429, '{"retry-after": "1020"}'],
      [429, NO_TIME],
    ],
    waits: [900, 60, 1500, 120, null, 1020, null],
  },
  'a limit that says when beside the limit of the hour': {
    refusals: [
      [403, '{"retry-after": "5400", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "4599"}'],
      [429, '{"retry-after": "1800"}'],
      [429, '{"retry-after": "1"}'],
    ],
    waits: [5400, 1800, null],
  },
  'the limit of the hour, over each time': {
    refusals: Array<Refused>(1801).fill([403, '{"x-ratelimit-remaining": "0", "x-ratelimit-reset": "990"}']),
    waits: [...Array<number>(1800).fill(4), null],
  },
  'a limit that ends past the hour': { refusals: [[403, '{"retry-after": "3601"}']], waits: [null] },
  'no answer, 900 times': {
    refusals: Array<Refused>(901).fill([0, '{}']),
    waits: [...Array<number>(900).fill(4), null],
  },
  'the limit of the hour, then one without a time': {
    refusals: [
      [403, '{"x-ratelimit-remaining": "0", "x-ratelimit-reset": "4599"}'],
      ...Array<Refused>(6).fill([429, NO_TIME]),
    ],
    waits: [3600, 60, 120, 240, 480, 960, null],
  },
};
Then(/^a call that meets (.+) waits no longer than it has, each wait a whole one$/, function (what: string) {
  const lasting = LASTING[what];
  assert.ok(lasting !== undefined, `nothing GitHub answers is named "${what}"`);
  assert.deepEqual(pausesOf(...lasting.refusals), lasting.waits);
});
Then(/^a call that ends with status (\d+) and (.+) is not made again$/, function (status, headers) {
  assert.deepEqual(pausesOf([Number(status), headers as string]), [null]);
});
type Refused = [status: number, headers: string, text?: string];
/** The pause after each of the answers of one call, on a clock that the pauses alone move. */
function pausesOf(...refusals: Refused[]): unknown {
  const answers = refusals.map(([status, headers, text = '{}']) => [status, JSON.parse(headers), text]);
  const args = ['-I', '-B', '-c', PAUSE, SCRIPT, JSON.stringify(answers)];
  const { stdout, stderr } = spawnSync('python3', args, { encoding: 'utf8' });
  assert.equal(stderr, '');
  return JSON.parse(stdout);
}
