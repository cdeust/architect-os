import assert from 'node:assert/strict';
import { needsOf, type Job, type Step, type Workflow } from './workflow-player.js';

// The values that the steps and the jobs of the gate give each other (features/repository/gate-wires.feature). Each has
// a kind, told by the command that writes it, and each variable has the kind that its reader takes. GitHub carries any
// text from the one to the other: a count where a list is read is found here, not on a red gate.

/** What a kind looks like. A list, its members and their count are three kinds: `listed`, `one of` and `count of`. */
const LIST = String.raw`\[1(?:,\d+)*\]`;
const NUMBER = String.raw`[1-9]\d*`;
const COMMIT = '[0-9a-f]{40}';
const RESULT = '(?:success|failure|cancelled|skipped)';

function formOf(kind: string): string {
  if (kind.startsWith('listed ')) return LIST;
  if (/^(?:one of|count of|artifact of) /.test(kind)) return NUMBER;
  if (kind.startsWith('result of ')) return RESULT;
  if (kind.endsWith(' directory')) return '/.+';
  const forms: Record<string, string> = {
    'judged commit': COMMIT,
    'commit of the judge': COMMIT,
    'head of the pull request': COMMIT,
    // Empty but for a dispatch, which names the commit to judge.
    'dispatched commit': `(?:${COMMIT})?`,
    'base of the pull request': '.+',
    'chosen artifacts': `${NUMBER}(?:,${NUMBER})*`,
    'job context': '[0-9a-f]{64}',
    'digest of the manifest': '[0-9a-f]{64}',
    surface: String.raw`\{.*\}`,
    attempt: NUMBER,
    run: NUMBER,
    minutes: NUMBER,
    token: '.+',
    admission: '(?:admitted|refused)',
    yes: '(?:true|false)',
  };
  return forms[kind] ?? assert.fail(`${kind}: a kind without a form`);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The texts a shape allows: `lanes/<one of lanes>` gives `lanes/3`. */
export const textsOf = (shape: string): RegExp =>
  new RegExp(
    `^${shape.split(/<([^<>]+)>/).reduce((all, part, index) => all + (index % 2 ? formOf(part) : escaped(part)), '')}$`,
    's',
  );

/** What the steps before a command decide of the lists it announces. */
const ANNOUNCED = [
  [/hosted\.ts plan$/, ['suite', 'first', 'lanes']],
  [/hosted\.ts units$/, ['units']],
] as const;

/** What the proof names, before it runs any program (rattle/record.py). */
const NAMED = {
  commit: 'judged commit',
  judge: 'commit of the judge',
  surface: 'surface',
  record: 'digest of the manifest',
  run: 'run',
  attempt: 'attempt',
};

/** The outputs a step writes, each with its kind. */
function writtenBy(step: Step, before: readonly Step[], job: string): Record<string, string> {
  const command = step.run?.trim() ?? '';
  if (step.uses?.startsWith('actions/upload-artifact@')) return { 'artifact-id': `artifact of ${job}` };
  if (/gate-job\.mjs capture$/.test(command)) return { context_sha: 'job context' };
  if (/report-files\.mjs publish$/.test(command)) return { reports: 'report directory' };
  if (/fetch-ci-artifacts\.sh /.test(command)) return { ids: 'chosen artifacts', path: 'download directory' };
  if (/admit\.py$/.test(command)) return { answer: 'admission' };
  if (/prove\.sh name /.test(command)) return NAMED;
  if (!/report-files\.mjs announce$/.test(command)) return {};
  const lists = ANNOUNCED.filter(([planned]) => before.some(({ run }) => planned.test(run?.trim() ?? '')));
  return Object.fromEntries(lists.flatMap(([, names]) => names.map((name) => [name, `listed ${name}`])));
}

const kindsOf = (outputs: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(outputs).map(([name, kind]) => [name, `<${kind}>`]));

/** What GitHub itself says of a run. */
const GITHUB: Record<string, string> = {
  'github.token': 'token',
  'github.run_id': 'run',
  'github.run_attempt': 'attempt',
  'github.event.inputs.sha': 'dispatched commit',
  'github.event.pull_request.head.sha': 'head of the pull request',
  'github.event.pull_request.base.ref': 'base of the pull request',
  'job.workflow_sha': 'commit of the judge',
  'runner.temp': 'temporary directory',
};

type Shapes = Readonly<Record<string, string>>;

/** Where a text stands: what can give it a value. */
interface Scope {
  readonly place: string;
  readonly inputs: Shapes;
  /** The outputs of the jobs it waits for. */
  readonly needs: Readonly<Record<string, Shapes>>;
  /** The outputs of the steps before it, by their identifiers. */
  readonly steps: Readonly<Record<string, Shapes>>;
  readonly matrix: Shapes;
}

const own = (shapes: Shapes | undefined, name: string, said: string): string =>
  shapes !== undefined && Object.hasOwn(shapes, name)
    ? (shapes[name] as string)
    : assert.fail(`${said}: nothing writes it`);

/** The shape of one name of an expression: a kind between brackets, or the text itself when a caller wrote one. */
function named(name: string, scope: Scope): string {
  const said = `${scope.place}: ${name}`;
  const [context, first = '', part, output = ''] = name.split('.');
  if (Object.hasOwn(GITHUB, name)) return `<${GITHUB[name]}>`;
  if (context === 'inputs') return own(scope.inputs, first, said);
  if (context === 'matrix') return own(scope.matrix, first, said).replace(/^<listed /, '<one of ');
  if (name === 'strategy.job-total')
    return (Object.values(scope.matrix)[0] ?? assert.fail(`${said}: there is no matrix`)).replace(
      /^<listed /,
      '<count of ',
    );
  const given =
    context === 'needs' ? scope.needs[first] : context === 'steps' ? scope.steps[first] : undefined;
  assert.ok(given !== undefined, `${said}: nothing gives it before this place`);
  if (part === 'result' || part === 'outcome') return `<result of ${first}>`;
  assert.equal(part, 'outputs', said);
  return own(given, output, said);
}

/** The shape of an expression that chooses between values of one kind, or compares one with a text it can be. */
function chosen(expression: string, scope: Scope): string {
  const shapes = new Set<string>();
  for (const alternative of expression.split('||')) {
    const terms = alternative.split('&&').map((term) => term.trim().replace(/^\(|\)$/g, ''));
    const compared = terms.map((term) => /^([\w.-]+) == '([^']*)'$/.exec(term));
    for (const [, name, text] of compared.filter((term) => term !== null))
      assert.match(text!, textsOf(named(name!, scope)), `${scope.place}: ${name} is never '${text}'`);
    const last = terms.at(-1)!;
    if (last === "''") continue;
    shapes.add(compared.at(-1) ? '<yes>' : named(last, scope));
  }
  assert.equal(shapes.size, 1, `${scope.place}: ${expression}: values of more than one kind`);
  return [...shapes][0]!;
}

const shapeOf = (text: unknown, scope: Scope): string =>
  String(text).replace(/\$\{\{(.*?)\}\}/gs, (_, expression: string) => chosen(expression.trim(), scope));

/** A condition that compares no value of the run says nothing of the wires: `always()`, or the event of the run. */
function decided(condition: string | undefined, scope: Scope): void {
  const compared = /^\$\{\{(.*)\}\}$/s.exec(condition ?? '')?.[1]?.replace(/^ always\(\) && /, '');
  if (compared?.includes('==')) chosen(compared, scope);
}

const shapesOf = (texts: Record<string, unknown> | undefined, scope: Scope): Shapes =>
  Object.fromEntries(Object.entries(texts ?? {}).map(([name, text]) => [name, shapeOf(text, scope)]));

/** One value given to a reader: where, under what name, its shape, and the text that reads it there. */
export interface Wire {
  readonly place: string;
  readonly reader: string;
  readonly shape: string;
  /** What reads it: the command of a step, or the name of an action. */
  readonly by: string;
}

/** The workflows a workflow calls, by the path it calls them at. */
export type Workflows = (path: string) => Workflow & {
  readonly on: { readonly workflow_call: { readonly outputs?: Record<string, { readonly value: string }> } };
};

const crosses = (text: unknown) => String(text).includes('${{');

/** Every value the jobs of `path` are given by an expression, and the outputs of the workflow. */
export function wiresOf(
  read: Workflows,
  path: string,
  caller = '',
  inputs: Shapes = {},
): { wires: Wire[]; outputs: Shapes } {
  const wires: Wire[] = [];
  const { jobs, on } = read(path);
  const ended: Record<string, Shapes> = {};
  const add = (place: string, by: string, texts: Record<string, unknown> | undefined, scope: Scope) => {
    for (const [reader, text] of Object.entries(texts ?? {}))
      if (crosses(text)) wires.push({ place, reader, by, shape: shapeOf(text, { ...scope, place }) });
  };
  const waiting = Object.entries(jobs);
  while (waiting.length > 0) {
    const next = waiting.findIndex(([, job]) => needsOf(job).every((needed) => needed in ended));
    assert.ok(next >= 0, `${path}: ${waiting.map(([name]) => name).join(', ')} wait for each other`);
    const [[key, job]] = waiting.splice(next, 1) as [[string, Job]];
    const needs = Object.fromEntries(needsOf(job).map((needed) => [needed, ended[needed]!]));
    const bare: Scope = { place: `${caller}${key}`, inputs, needs, steps: {}, matrix: {} };
    const matrix = Object.fromEntries(
      Object.entries(job.strategy?.matrix ?? {}).map(([axis, text]) => {
        const list = /^\$\{\{ fromJSON\((.*)\) \}\}$/.exec(text)?.[1];
        const shape = shapeOf(list === undefined ? text : `\${{ ${list} }}`, bare);
        assert.match(shape, /^<listed \w+>$/, `${bare.place}: the matrix ${axis} is given ${shape}`);
        return [axis, shape];
      }),
    );
    const scope = { ...bare, matrix };
    decided(job.if, scope);
    const name = caller + shapeOf(job.name, scope);
    if (job.uses !== undefined) {
      add(name, job.uses, job.with, scope);
      ended[key] = wiresOfCalled(read, job, name, shapesOf(job.with, { ...scope, place: name }), wires);
      continue;
    }
    add(name, 'the job', job.env, scope);
    const steps: Record<string, Shapes> = {};
    job.steps!.forEach((step, index) => {
      const place = `${name}: ${step.name}`;
      const here = { ...scope, steps: { ...steps }, place };
      decided(step.if, here);
      add(place, step.run ?? step.uses!, { ...step.env, ...step.with }, here);
      if (step.id !== undefined) steps[step.id] = kindsOf(writtenBy(step, job.steps!.slice(0, index), key));
    });
    ended[key] = shapesOf(Object.fromEntries(Object.entries(job.outputs ?? {})), {
      ...scope,
      steps,
      place: `${name}: its outputs`,
    });
  }
  const given = Object.entries(on.workflow_call.outputs ?? {});
  const asJobs = ({ value }: { value: string }) => value.replace(/\bjobs\./, 'needs.');
  const outputs = Object.fromEntries(given.map(([output, value]) => [output, asJobs(value)]));
  const last: Scope = { place: `${path}: its outputs`, inputs, needs: ended, steps: {}, matrix: {} };
  return { wires, outputs: shapesOf(outputs, last) };
}

function wiresOfCalled(read: Workflows, job: Job, name: string, inputs: Shapes, wires: Wire[]): Shapes {
  const called = wiresOf(read, job.uses!.replace(/^\.\//, ''), `${name} / `, inputs);
  wires.push(...called.wires);
  return called.outputs;
}

/** What a variable of a step or an input of an action takes, and what reads it when the command does not name it. */
interface Reader {
  readonly takes: RegExp;
  /** The file that reads it, and the words it reads it by. */
  readonly read?: readonly [file: string, words: string];
}

const takes = (shape: string, file?: string, words?: string): Reader => ({
  takes: new RegExp(`^(?:${shape})$`),
  ...(file !== undefined && { read: [file, words ?? ''] }),
});

const PLAN = '<artifact of gate-linux-plan>';
const EVIDENCE = `${PLAN},<artifact of gate-linux-evidence>`;
const GIVEN = `${PLAN}|${EVIDENCE}|${EVIDENCE},<artifact of gate-linux-units>`;
const NUMBERED = 'cucumber-<one of suite>|first-<one of first>|lane-<one of lanes>|unit-<one of units>';
const LEFT = 'first-run|lanes/<one of lanes>|units/<one of units>';
const REPORTS = '<report directory>';
const ADMISSION = '.github/claude/admit.py';
const RECORD = 'rattle/record.py';

/** The readers of the values of the gate. A list is read whole, by a program that refuses any other text. */
export const READERS: Readonly<Record<string, Reader>> = {
  AOS_GATE_JOB: takes(NUMBERED, 'tools/runtime/gate-job.mjs'),
  AOS_GATE_CONTEXT_SHA: takes('<job context>', 'tools/runtime/gate-job.mjs'),
  AOS_CUCUMBER_SHARDS: takes('<listed suite>', 'tools/test-gate/src/infrastructure/gate.ts'),
  AOS_SHARD: takes('<one of suite>'),
  AOS_SHARDS: takes('<count of suite>'),
  AOS_ANNOUNCED_SUITE: takes('<listed suite>'),
  AOS_ANNOUNCED_FIRST: takes('<listed first>'),
  AOS_ANNOUNCED_LANES: takes('<listed lanes>'),
  AOS_ANNOUNCED_UNITS: takes('<listed units>'),
  AOS_WORK: takes('first|lane|unit'),
  AOS_NUMBER: takes('<one of (?:first|lanes|units)>'),
  AOS_LEFT: takes(LEFT),
  DISPATCHED_SHA: takes('<dispatched commit>'),
  // The program `gh` reads it.
  GH_TOKEN: takes('<token>', 'tools/test-gate/fetch-ci-artifacts.sh', 'gh api'),
  ADMISSION: takes('<admission>'),
  SUITE_RESULT: takes('<result of gate-linux-cucumber>', ADMISSION, '_RESULT'),
  PLAN_RESULT: takes('<result of gate-linux-plan>', ADMISSION, '_RESULT'),
  LANES_RESULT: takes('<result of gate-linux-unit>', ADMISSION, '_RESULT'),
  PROOF_RESULT: takes('<result of gate-linux-proof>', ADMISSION, '_RESULT'),
  LINUX_RESULT: takes('<result of gate-linux>'),
  MACOS_RESULT: takes('<result of gate-macos>'),
  PROVED_COMMIT: takes('<judged commit>', ADMISSION),
  PROVED_SURFACE: takes('<surface>'),
  PROOF_JUDGE: takes('<commit of the judge>'),
  PROOF_RECORD: takes('<digest of the manifest>'),
  PROOF_RUN: takes('<run>', RECORD),
  PROOF_ATTEMPT: takes('<attempt>', RECORD),
  RECORD: takes('<digest of the manifest>', RECORD),
  COMMIT: takes('<judged commit>', RECORD),
  JUDGE: takes('<commit of the judge>', RECORD),
  PULL_REQUEST_HEAD: takes('<head of the pull request>'),
  PULL_REQUEST_BASE: takes('<base of the pull request>'),
};

const NAMES = `gate-(?:plan|evidence|units)-linux-<attempt>`;
const DIVIDED = `gate-(?:cucumber|first|lane|unit)-linux-<attempt>-<one of (?:suite|first|lanes|units)>`;
const FILES = `${REPORTS}/(?:[\\w.-]+|(?:${LEFT})/)?`;

/** What the actions and the workflow of a part take, under the names of their inputs. */
export const INPUTS: Readonly<Record<string, Readonly<Record<string, Reader>>>> = {
  'actions/upload-artifact': { name: takes(`${NAMES}|${DIVIDED}`), path: takes(`${FILES}(?:\n${FILES}\n)?`) },
  'actions/download-artifact': {
    'artifact-ids': takes(`<chosen artifacts>|${GIVEN}`),
    path: takes(`<download directory>|${REPORTS}`),
  },
  'actions/checkout': { ref: takes('<commit of the judge>') },
  'actions/attest': {
    'subject-path': takes('<temporary directory>/.*'),
    'predicate-path': takes('<temporary directory>/.*'),
  },
  './.github/workflows/gate-lane.yml': {
    number: takes('<one of (?:first|lanes|units)>'),
    given: takes(GIVEN),
    left: takes(LEFT),
  },
};

/** What is wrong with the values that the jobs of `path` give each other: none when each reader takes what it is given. */
export function misgiven(read: Workflows, text: (path: string) => string, path: string): string[] {
  return wiresOf(read, path).wires.flatMap(({ place, reader, shape, by }) => {
    const input = INPUTS[by.replace(/@.*$/, '')]?.[reader];
    const known = input ?? READERS[reader];
    if (known === undefined) return [`${place}: ${reader} has no reader`];
    if (!known.takes.test(shape)) return [`${place}: ${reader} is given ${shape}`];
    const [file, words] = known.read ?? [];
    const seen = by.includes(reader) || (file !== undefined && text(file).includes(words || reader));
    return seen || input !== undefined ? [] : [`${place}: nothing reads ${reader}`];
  });
}
