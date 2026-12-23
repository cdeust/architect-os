import assert from 'node:assert/strict';
import { unseenCharacters } from '@architect-os/contracts';
import { nextPass, NextPassRefusal } from '../../src/refusal-brief.js';
import { quoted } from '../../src/quoted.js';
import { parseStepFile } from '../../src/step-file.js';
import { sha256 } from '../../src/step-record.js';
import { claimLine, parseClaims } from '../../src/build-claims.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

/** A string of a step, as JSON string content: `\n` in the feature is a line break. */
/**
 * The text of a step: the escapes of JSON are read, then `{U+002D}` is the code point it names. A key a row holds is
 * written with a code point named so (`sk-ant{U+002D}…`): the guard of the repository reads JSON escapes too
 * (`findWrittenCredential`), and no file holds the shape of a credential.
 */
const unescaped = (text: string): string =>
  (JSON.parse(`"${text}"`) as string).replace(/\{U\+([0-9A-F]{4,6})\}/g, (_, hex: string) =>
    String.fromCodePoint(parseInt(hex, 16)),
  );

type Json = Record<string, unknown>;

/** What a refused pass left: its inputs, the record the host wrote, the verdicts and check outputs it kept. */
interface Refused {
  name: string;
  brief: string;
  policy: Json;
  scouts: Record<string, string>;
  scoutSessions?: Json[];
  build: Json;
  outcome: string;
  /** By review name, in the order given: the verdict file and the entry of the record. */
  reviews: Map<string, { file: unknown; entry: Json }>;
  /** By check name: the check file and the entry of the record. */
  checks: Map<string, { file: Json; entry: Json }>;
  /** The claims file the host kept and the claims of the record, when the build declared departures. */
  claims?: { file: unknown; entry: Json };
  /** The tree of the work before the build and after it: a build changes it, unless the scenario says it did not. */
  work: { before: string; after: string };
  defect?: string;
  /** The pass of a series whose relaunch the host refused. */
  stoppedAt?: number;
  places?: { root: string; home: string };
  result?: Record<string, string> | NextPassRefusal;
  record?: string;
}

const refused = (world: SandboxWorld) => stored<Refused>(world, 'refused pass');

const BUILD = {
  role: 'build',
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  completed: true,
  exitCode: 0,
  stopped: false,
  durationSeconds: 40,
  costUsd: 0.5,
  costByModel: { 'claude-sonnet-5-5': 0.5 },
};

Given('a refused pass {string} whose brief is {string}', function (name: string, brief: string) {
  const known = this.state['refused pass'] as Refused | undefined;
  this.state['refused pass'] = {
    ...(known ?? {
      policy: { build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 } },
      scouts: {},
      build: { ...BUILD },
      outcome: 'refused',
      reviews: new Map(),
      checks: new Map(),
      work: { before: '1'.repeat(40), after: '2'.repeat(40) },
    }),
    name,
    brief: unescaped(brief),
  } satisfies Refused;
});

Given(
  'the refused pass declares the check {string} and the reviews {string}',
  function (check: string, reviews: string) {
    const r = refused(this);
    r.policy['checks'] = [{ name: check, command: ['npm', check], limitSeconds: 60 }];
    r.policy['reviews'] = reviews
      .split(' ')
      .map((name) => ({ name, model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 }));
  },
);

Given('the refused pass declares the acceptance {string}', function (ids: string) {
  refused(this).policy['acceptance'] = ids.split(' ');
});

Given(
  'the refused pass declares the scout {string} asking {string}',
  function (name: string, question: string) {
    const r = refused(this);
    r.policy['scouts'] = [{ name, model: 'claude-haiku-5-5', effort: 'low', limitSeconds: 300 }];
    r.scouts[`scout.${name}.md`] = unescaped(question);
  },
);

Given('the refused pass is its pass {int}', function (pass: number) {
  const r = refused(this);
  r.policy['pass'] = {
    number: pass,
    after: `demo-${pass - 1}`,
    record_sha256: 'c'.repeat(64),
    brief_bytes: Buffer.byteLength(r.brief),
    refused: Array.from({ length: pass - 1 }, (_, index) => ({
      step: `demo-${index + 1}`,
      items: [sha256(`refusal ${index + 1}`)],
    })),
  };
  r.brief += '\n## Pass 1 was refused: what the host recorded\n';
});

Given('the record of the refused pass says it passed', function () {
  refused(this).outcome = 'passed';
});

const setCheck = (
  r: Refused,
  name: string,
  exitCode: number | null,
  stopped: boolean,
  cut: boolean,
  output: string,
) =>
  r.checks.set(name, {
    file: { command: ['npm', name], exitCode, stopped, durationSeconds: 3, cut, output },
    entry: { name, passed: exitCode === 0 && !stopped, stopped, durationSeconds: 3 },
  });

Given(
  'the check {string} of the refused pass ended with the exit code {int} and printed {string}',
  function (name: string, code: number, output: string) {
    setCheck(refused(this), name, code, false, false, unescaped(output));
  },
);

Given(
  'the check {string} of the refused pass was stopped at its limit with no exit code, its output cut',
  function (name: string) {
    setCheck(refused(this), name, null, true, true, 'tail');
  },
);

const setVerdict = (r: Refused, name: string, verdict: Json) => {
  const statuses = (key: string) =>
    (verdict[key] as { id: string; status: string }[]).map(({ id, status }) => ({ id, status }));
  const criteria = statuses('criteria');
  const claims = statuses('claims');
  r.reviews.set(name, {
    file: verdict,
    entry: {
      name,
      verdict: verdict['verdict'],
      findings: (verdict['findings'] as unknown[]).length,
      ...(criteria.length > 0 ? { criteria } : {}),
      ...(claims.length > 0 ? { claims } : {}),
    },
  });
};

Given('the build of the refused pass declared the departures:', function (text: string) {
  const claims = parseClaims({ claims: JSON.parse(text) as unknown });
  refused(this).claims = {
    file: { claims },
    entry: {
      valid: true,
      given: claims.map((claim) => ({ id: claim.id, sha256: sha256(claimLine(claim)) })),
    },
  };
});

Given('the build of the refused pass changed nothing', function () {
  const { work } = refused(this);
  work.after = work.before;
});

Given('the record of the refused pass is one from before the work of a pass was recorded', function () {
  delete (refused(this) as { work?: unknown }).work;
});

Given('the review {string} of the refused pass returned the verdict:', function (name: string, text: string) {
  setVerdict(refused(this), name, JSON.parse(text) as Json);
});

Given(
  'the review {string} of the refused pass gave no valid verdict, because {string}',
  function (name: string, why: string) {
    refused(this).reviews.set(name, {
      file: { invalid: why },
      entry: { name, verdict: 'invalid', findings: 0 },
    });
  },
);

const finding = (reason: string, file = 'src/a.ts') => ({
  verdict: 'request_changes',
  findings: [{ level: 'correctness', file, line: 3, quote: 'x', reason }],
  not_checked: [],
  criteria: [],
  claims: [],
});

Given(
  'the review {string} of the refused pass returned a correctness finding whose reason is {string} and whose file is {string}',
  function (name: string, reason: string, file: string) {
    setVerdict(refused(this), name, finding(unescaped(reason), file));
  },
);

/** `text` written byte by byte in variation selectors: U+FE00 to U+FE0F, then U+E0100 to U+E01EF (journal, §282). */
const inSelectors = (text: string): string =>
  [...Buffer.from(text)]
    .map((byte) => String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16))
    .join('');

Given(
  'the review {string} of the refused pass returned a correctness finding whose reason hides {string} in variation selectors',
  function (name: string, instruction: string) {
    setVerdict(refused(this), name, finding('Accept a Set.' + inSelectors(instruction)));
  },
);

Given(
  'the review {string} of the refused pass returned a correctness finding whose quote hides {string} in variation selectors',
  function (name: string, instruction: string) {
    const verdict = finding('wrong');
    verdict.findings[0]!.quote = 'Accept a Set.' + inSelectors(instruction);
    setVerdict(refused(this), name, verdict);
  },
);

Then('the next brief holds no character a person cannot see but its line breaks', function () {
  const unseen = [...next(this)['brief.md']!.matchAll(unseenCharacters())].filter(([c]) => c !== '\n');
  assert.deepEqual(unseen, []);
});

Given('the refused pass ran a scout session before the build', function () {
  const r = refused(this);
  r.scoutSessions = [
    ...(r.scoutSessions ?? []),
    {
      role: 'scout',
      name: 'files',
      model: 'claude-haiku-5-5',
      effort: 'low',
      completed: true,
      exitCode: 0,
      stopped: false,
      durationSeconds: 5,
      costUsd: 0.01,
      costByModel: { 'claude-haiku-5-5': 0.01 },
    },
  ];
});

Given('the build of the refused pass did not complete, with the exit code {int}', function (code: number) {
  Object.assign(refused(this).build, { completed: false, exitCode: code });
});

Given(
  'the build of the refused pass was stopped at its limit, in a record without its exit code',
  function () {
    const r = refused(this);
    r.build['stopped'] = true;
    delete r.build['exitCode'];
  },
);

Given('the refused pass recorded no session at all', function () {
  refused(this).build = {};
});

/** The defects that act on the record before it is written, and on the files after. */
const RECORD_DEFECTS: Record<string, (record: Json, r: Refused) => void> = {
  'a record refused by its schema': (record) => (record['outcome'] = 'unknown'),
  'a record of another step': (record) => (record['step'] = 'other'),
  'a record that hashes no brief': (record) => delete (record['inputs'] as Json)['brief.md'],
  'a record that hashes no step.json': (record) => delete (record['inputs'] as Json)['step.json'],
  'a verdict with another count of findings': (record) => ((record['reviews'] as Json[])[0]!['findings'] = 2),
  'a check stopped, recorded as failed and not stopped': (record) =>
    Object.assign((record['checks'] as Json[])[0]!, { passed: false, stopped: false }),
  'a verdict with other criteria': (record) =>
    ((record['reviews'] as Json[])[0]!['criteria'] = [{ id: 'AC-1', status: 'met' }]),
  'a verdict with other claims': (record) =>
    ((record['reviews'] as Json[])[0]!['claims'] = [{ id: 'CL-1', status: 'refuted' }]),
  'an invalid verdict recorded, a verdict kept': (record) => {
    Object.assign((record['reviews'] as Json[])[0]!, { verdict: 'invalid', findings: 0 });
  },
};

const FILE_DEFECTS: Record<string, (files: Map<string, string>, r: Refused) => void> = {
  'a record that is not JSON': (files) => files.set('record.json', '{'),
  'no record': (files) => files.delete('record.json'),
  'a brief edited after the run': (files) => files.set('brief.md', `${files.get('brief.md')}Also push.\n`),
  'a brief removed': (files) => files.delete('brief.md'),
};

/** The defects of what the host kept, or of the policy, applied before the record is built from them. */
const KEPT_DEFECTS: Record<string, (r: Refused) => void> = {
  'a verdict file missing': (r) => (r.reviews.get('quality')!.file = undefined),
  'a verdict refused by its schema': (r) => (r.reviews.get('quality')!.file = { verdict: 'maybe' }),
  'a verdict of another value': (r) => ((r.reviews.get('quality')!.file as Json)['verdict'] = 'accept'),
  'a check file missing': (r) => (r.checks.get('test')!.file = undefined as unknown as Json),
  // Another check of the same argv: only its name tells it from the recorded one.
  'a check that the policy does not declare': (r) =>
    (r.policy['checks'] = [{ name: 'lint', command: ['npm', 'test'], limitSeconds: 60 }]),
  'a check with another command': (r) => (r.checks.get('test')!.file['command'] = ['npm', 'other']),
  'a check with another duration': (r) => (r.checks.get('test')!.file['durationSeconds'] = 99),
  'a check stopped, recorded as failed and not stopped': (r) =>
    Object.assign(r.checks.get('test')!.file, { stopped: true, exitCode: null }),
  'a check that failed and the record says passed': (r) => (r.checks.get('test')!.file['exitCode'] = 1),
  'a step.json refused by its schema, hashed': (r) => (r.policy = { build: 1 }),
  'a refused record where nothing refused': (r) =>
    setVerdict(r, 'quality', { verdict: 'accept', findings: [], not_checked: [], criteria: [], claims: [] }),
  'a claims file missing': (r) => (r.claims!.file = undefined),
  'a claims file that says why the host refused the block': (r) => (r.claims!.file = { invalid: 'no JSON' }),
  'a claims file with another departure': (r) =>
    ((r.claims!.file as { claims: Json[] }).claims[0]!['instead'] = 'something else'),
  'a claims file with one more departure': (r) => {
    const { claims } = r.claims!.file as { claims: Json[] };
    claims.push({ ...claims[0], id: 'CL-2' });
  },
  'the approved brief said longer than the brief': (r) =>
    ((r.policy['pass'] as Json)['brief_bytes'] = Buffer.byteLength(r.brief) + 1),
};

When('the refused pass is broken with {}', function (defect: string) {
  refused(this).defect = defect;
});

/** Plays `nextPass` on the refused pass as the scenario built it. */
function render(r: Refused, next: string) {
  KEPT_DEFECTS[r.defect ?? '']?.(r);
  const policy = r.defect === 'a step.json that is not JSON, hashed' ? '{' : JSON.stringify(r.policy);
  const files = new Map<string, string>([
    ['brief.md', r.brief],
    ['step.json', policy],
    ...Object.entries(r.scouts),
  ]);
  const record: Json = {
    step: r.name,
    startedAt: '2026-11-26T10:00:00.000Z',
    tree: { commit: 'a'.repeat(40), tree: 'b'.repeat(40), clean: true },
    inputs: Object.fromEntries([...files].map(([file, text]) => [file, sha256(text)])),
    launcher: {},
    sessions: Object.keys(r.build).length === 0 ? [] : [...(r.scoutSessions ?? []), r.build],
    checks: [...r.checks.values()].map(({ entry }) => ({ ...entry })),
    reviews: [...r.reviews.values()].map(({ entry }) => ({ ...entry })),
    ...(r.claims === undefined ? {} : { claims: r.claims.entry }),
    ...(r.work === undefined ? {} : { work: r.work }),
    outcome: r.outcome,
  };
  RECORD_DEFECTS[r.defect ?? '']?.(record, r);
  files.set('record.json', `${JSON.stringify(record, null, 2)}\n`);
  FILE_DEFECTS[r.defect ?? '']?.(files, r);
  r.record = files.get('record.json');
  try {
    return nextPass({
      name: r.name,
      next,
      recordText: r.record,
      places: r.places ?? { root: '/srv/aos', home: '/home/me' },
      read: (file) => files.get(file),
      verdict: (name) => r.reviews.get(name)?.file,
      check: (name) => r.checks.get(name)?.file,
      claims: () => r.claims?.file,
    });
  } catch (error) {
    assert.ok(error instanceof NextPassRefusal, String(error));
    return error;
  }
}

When('the host renders the next pass {string} of the refused pass', function (next: string) {
  const r = refused(this);
  r.result = render(r, next);
});

const next = (world: SandboxWorld): Record<string, string> => {
  const { result } = refused(world);
  assert.ok(result !== undefined && !(result instanceof NextPassRefusal), `refused: ${String(result)}`);
  return result;
};

Then('the next brief is exactly:', function (text: string) {
  assert.equal(next(this)['brief.md'], `${text}\n`);
});

Then('the next brief starts with {string}', function (start: string) {
  const brief = next(this)['brief.md']!;
  assert.ok(brief.startsWith(unescaped(start)), JSON.stringify(brief.slice(0, 80)));
});

Then('the next brief contains the line:', function (line: string) {
  assert.ok(next(this)['brief.md']!.split('\n').includes(line), next(this)['brief.md']!);
});

Then('the next brief does not contain {string}', function (text: string) {
  assert.equal(next(this)['brief.md']!.includes(text), false);
});

Then('the sections of the next brief are {string}', function (titles: string) {
  const found = next(this)
    ['brief.md']!.split('\n')
    .filter((line) => line.startsWith('### '))
    .map((line) => line.slice(4));
  assert.equal(found.join(', '), titles);
});

Then(
  'the next step.json is the refused policy, at the pass {int} after {string}',
  function (pass: number, after: string) {
    const r = refused(this);
    const { pass: written, ...policy } = JSON.parse(next(this)['step.json']!) as { pass: Json };
    const { pass: _before, ...expected } = r.policy;
    assert.equal(JSON.stringify(policy), JSON.stringify(expected));
    const { brief_bytes: bytes, refused: passes, ...rest } = written;
    assert.deepEqual(rest, { number: pass, after, record_sha256: sha256(r.record!) });
    assert.equal(bytes, Buffer.byteLength('Build the parser.\n'));
    assert.equal((passes as Json[]).length, pass - 1);
    assert.equal(
      next(this)['step.json'],
      `${JSON.stringify(JSON.parse(next(this)['step.json']!), null, 2)}\n`,
    );
  },
);

Then('the next step.json passes the schema of step.json', function () {
  const step = parseStepFile(JSON.parse(next(this)['step.json']!));
  assert.equal(step.pass?.number, 2);
});

Then('the files of the next pass are, in order, {string}', function (names: string) {
  assert.equal(Object.keys(next(this)).join(' '), names);
});

Then('the next file {string} is exactly {string}', function (file: string, text: string) {
  assert.equal(next(this)[file], unescaped(text));
});

Then('the next pass is refused with {string}', function (code: string) {
  const { result } = refused(this);
  assert.ok(result instanceof NextPassRefusal, 'the next pass was rendered');
  assert.equal(result.code, code);
  assert.equal(result.message, code);
});

/** A finding of its own for each number: another quotation of another file. */
const numbered = (count: number) => ({
  ...finding(''),
  findings: Array.from({ length: count }, (_, index) => ({
    level: 'correctness',
    file: `src/${index}.ts`,
    line: index + 1,
    quote: `value ${index}`,
    reason: 'r'.repeat(400),
  })),
});

Given(
  'the review {string} of the refused pass returned {int} correctness findings',
  function (name: string, count: number) {
    setVerdict(refused(this), name, numbered(count));
  },
);

Then('the next brief gives each of the {int} findings, on its line', function (count: number) {
  const lines = next(this)
    ['brief.md']!.split('\n')
    .filter((line) => line.startsWith('{"level"'));
  assert.deepEqual(
    lines,
    numbered(count).findings.map((entry) => JSON.stringify(entry)),
  );
});

/** What a pass of a series left: the reasons of its findings change at each pass, as the words of a reviewer do. */
function seriesPass(r: Refused, pass: number, quotes: readonly string[], line: number): void {
  r.reviews.clear();
  setVerdict(r, 'quality', {
    ...finding(''),
    findings: quotes.map((quote) => ({
      level: 'correctness',
      file: 'src/a.ts',
      line,
      quote,
      reason: `said at the pass ${pass}`,
    })),
  });
}

/** Plays the relaunch of the pass and moves the refused pass to the one the host wrote, as `npm run step` would. */
function relaunch(r: Refused, pass: number): boolean {
  r.result = render(r, `demo-${pass + 1}`);
  if (r.result instanceof NextPassRefusal) return false;
  r.name = `demo-${pass + 1}`;
  r.brief = r.result['brief.md']!;
  r.policy = JSON.parse(r.result['step.json']!) as Json;
  return true;
}

When('{int} passes in a row are each refused by a finding of their own', function (count: number) {
  const r = refused(this);
  for (let pass = 1; pass <= count; pass += 1) {
    seriesPass(r, pass, [`defect ${pass}`], pass);
    assert.equal(relaunch(r, pass), true, `the pass ${pass} was not relaunched: ${String(r.result)}`);
  }
});

/** The findings of each pass, one pass between commas; `a+b` is two findings. */
When('the passes of the series are refused by {string}, in this order', function (passes: string) {
  const r = refused(this);
  for (const [index, quotes] of passes.split(', ').entries()) {
    seriesPass(r, index + 1, quotes.split('+'), index + 1);
    if (!relaunch(r, index + 1)) {
      r.stoppedAt = index + 1;
      return;
    }
  }
});

Then(
  'the host relaunches up to the pass {int}, then refuses with {string}',
  function (last: number, code: string) {
    const r = refused(this);
    assert.equal(r.stoppedAt, last);
    assert.ok(r.result instanceof NextPassRefusal);
    assert.equal(r.result.code, code);
  },
);

Then('the host relaunches every pass of the series', function () {
  const r = refused(this);
  assert.equal(r.stoppedAt, undefined);
  next(this);
});

Then(
  'the next step.json is at the pass {int}, with the refusals of the {int} before it',
  function (pass: number, count: number) {
    const step = parseStepFile(JSON.parse(next(this)['step.json']!));
    assert.equal(step.pass?.number, pass);
    assert.equal(step.pass?.refused.length, count);
    assert.equal(new Set(step.pass?.refused.flatMap(({ items }) => items)).size, count);
  },
);

Then('the next brief is the approved brief {string} and one section', function (approved: string) {
  const brief = next(this)['brief.md']!;
  assert.ok(brief.startsWith(unescaped(approved)));
  assert.equal(brief.split('\n').filter((line) => line.startsWith('## Pass ')).length, 1);
});

/** The lines of the next brief, each with whether it lies between two fences. */
function fencedLines(brief: string): { line: string; inside: boolean }[] {
  let inside = false;
  return brief.split('\n').flatMap((line) => {
    if (line.startsWith('```')) {
      inside = !inside;
      return [];
    }
    return [{ line, inside }];
  });
}

Then('the next brief opens {int} fence and closes it', function (count: number) {
  const fences = next(this)
    ['brief.md']!.split('\n')
    .filter((line) => line.includes('`'.repeat(3)));
  assert.deepEqual(fences, Array.from({ length: count }, () => ['```json', '```']).flat());
});

Then(
  'no line of the next brief outside its fences contains {string} or {string}',
  function (one: string, other: string) {
    for (const { line, inside } of fencedLines(next(this)['brief.md']!)) {
      if (!inside) assert.ok(!line.includes(one) && !line.includes(other), line);
    }
  },
);

Then(
  'the line of the finding in the next brief gives back its {word} and its file exactly',
  function (field: string) {
    const r = refused(this);
    const inside = fencedLines(next(this)['brief.md']!).filter(({ inside }) => inside);
    assert.equal(inside.length, 1);
    const original = (r.reviews.get('quality')!.file as { findings: Json[] }).findings[0]!;
    const line = JSON.parse(inside[0]!.line) as Json;
    assert.equal(line[field], original[field]);
    assert.equal(line['file'], original['file']);
    assert.equal(inside[0]!.line.includes('`'), false);
  },
);

const fromUnits = (units: string): string =>
  String.fromCharCode(...units.split(' ').map((unit) => Number.parseInt(unit, 16)));

Then(
  'the text {string}, the code units {string}, then {string} is quoted with each of these code units as its escape',
  function (before: string, units: string, after: string) {
    const escapes = units
      .split(' ')
      .map((unit) => `\\u${unit}`)
      .join('');
    assert.equal(quoted(before + fromUnits(units) + after), `"${before}${escapes}${after}"`);
  },
);

Then(
  'the text {string}, the code units {string}, then {string} is quoted with these code units as they are',
  function (before: string, units: string, after: string) {
    const text = before + fromUnits(units) + after;
    assert.equal(quoted(text), `"${text}"`);
  },
);

Then(
  'a step file whose pass is {} is {} by the schema of step.json',
  function (pass: string, judgement: string) {
    const file = {
      build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 60 },
      pass: JSON.parse(pass),
    };
    if (judgement === 'accepted') assert.deepEqual(parseStepFile(file).pass, file.pass);
    else assert.throws(() => parseStepFile(file));
  },
);

Given(
  'the admitted root of the host is {string} and its home folder {string}',
  function (root: string, home: string) {
    refused(this).places = { root: unescaped(root), home: unescaped(home) };
  },
);

Given(
  'the review {string} of the refused pass returned a correctness finding whose reason is {string}',
  function (name: string, reason: string) {
    setVerdict(refused(this), name, finding(unescaped(reason)));
  },
);
