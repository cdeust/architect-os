import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parse } from 'yaml';

// The jobs of a workflow of GitHub Actions, played on this machine for features/repository/gate-chain.feature: the
// commands of its steps are run as they are written, each with the values the steps and the jobs before it wrote. What
// only a hosted machine has (its packages, its settings, its services) is not played.

type Values = Record<string, unknown>;

export interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Record<string, string>;
  readonly with?: Record<string, string>;
}

export interface Job {
  readonly name?: string;
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly uses?: string;
  readonly with?: Record<string, string>;
  readonly env?: Record<string, string>;
  readonly outputs?: Record<string, string>;
  readonly strategy?: { readonly matrix: Record<string, string> };
  readonly steps?: readonly Step[];
}

export interface Workflow {
  readonly jobs: Record<string, Job>;
}

export const workflowIn = (tree: string, path: string): Workflow =>
  parse(readFileSync(join(tree, path), 'utf8')) as Workflow;

const TOKEN = /\s*(?:('(?:[^']|'')*')|([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)|(==|&&|\|\||[()]))/y;

/**
 * The value of one expression of a workflow. GitHub reads a name nothing gave as an empty text; here it is refused, so
 * that a value no step wrote is never handed on.
 */
export function evaluate(text: string, given: Values): unknown {
  const tokens: { literal?: string; name?: string; sign?: string }[] = [];
  TOKEN.lastIndex = 0;
  for (const source = text.trimEnd(); TOKEN.lastIndex < source.length;) {
    const at = TOKEN.lastIndex;
    const [, literal, name, sign] = TOKEN.exec(source) ?? assert.fail(`${text}: not read from ${at}`);
    tokens.push({ literal, name, sign });
  }
  const taken = (sign: string) => tokens[0]?.sign === sign && tokens.shift() !== undefined;
  const either = (): unknown => {
    let value = both();
    while (taken('||')) value = [value, both()].find(Boolean) ?? false;
    return value;
  };
  const both = (): unknown => {
    let value = same();
    while (taken('&&')) {
      const other = same();
      value = value && other;
    }
    return value;
  };
  const same = (): unknown => {
    const value = one();
    return taken('==') ? value === one() : value;
  };
  const one = (): unknown => {
    if (taken('(')) {
      const value = either();
      assert.ok(taken(')'), text);
      return value;
    }
    const { literal, name } = tokens.shift() ?? assert.fail(`${text}: it ends too soon`);
    if (literal !== undefined) return literal.slice(1, -1).replaceAll("''", "'");
    assert.ok(name !== undefined, text);
    if (!taken('(')) return valueOf(name, given);
    // The conditions of a run whose every job succeeds, and the reading of a list.
    if ((name === 'always' || name === 'success') && taken(')')) return true;
    assert.equal(name, 'fromJSON', `${text}: a function this player does not know`);
    const value = JSON.parse(String(either())) as unknown;
    assert.ok(taken(')'), text);
    return value;
  };
  const value = either();
  assert.equal(tokens.length, 0, `${text}: it holds more than one value`);
  return value;
}

function valueOf(name: string, given: Values): unknown {
  let value: unknown = given;
  for (const key of name.split('.')) {
    const held = typeof value === 'object' && value !== null && Object.hasOwn(value, key);
    assert.ok(held, `${name}: nothing gave it a value`);
    value = (value as Values)[key];
  }
  return value;
}

const EXPRESSION = /\$\{\{(.*?)\}\}/gs;

/** A text of a workflow with the value of each of its expressions. */
export const filled = (text: unknown, given: Values): string =>
  String(text).replace(EXPRESSION, (_, expression: string) => String(evaluate(expression, given)));

const filledIn = (texts: Record<string, unknown> | undefined, given: Values): Record<string, string> =>
  Object.fromEntries(Object.entries(texts ?? {}).map(([name, text]) => [name, filled(text, given)]));

const holds = (condition: string | undefined, given: Values): boolean =>
  condition === undefined || Boolean(evaluate(condition.replace(/^\$\{\{(.*)\}\}$/s, '$1'), given));

/** An artifact of the run: the directory that holds what it was given. */
export interface Artifact {
  readonly id: number;
  readonly name: string;
  readonly files: string;
}

/** The artifacts of a run, kept and given back as the two actions of GitHub do. */
export class Artifacts {
  readonly #kept: Artifact[] = [];
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  get all(): readonly Artifact[] {
    return this.#kept;
  }

  /** actions/upload-artifact: one path gives what it is or holds, several what they share the directory of. */
  upload({ name, path }: Record<string, string>): number {
    const paths = path!.trim().split('\n');
    const id = 1000 + this.#kept.length;
    const files = join(this.#directory, String(id));
    mkdirSync(files, { recursive: true });
    for (const one of paths.map((line) => line.trim())) {
      assert.ok(existsSync(one), `${name}: there is nothing at ${one}`);
      if (lstatSync(one).isDirectory()) cpSync(one, files, { recursive: true });
      else cpSync(one, join(files, basename(one)));
    }
    assert.ok(new Set(paths.map((one) => dirname(one.trim()))).size === 1, `${name}: paths of one directory`);
    this.#kept.push({ id, name: name!, files });
    return id;
  }

  /** actions/download-artifact, by number: one alone, or those it merges, in `path`; each other in one of its name. */
  download(asked: Record<string, string>): void {
    const ids = asked['artifact-ids']!.split(',').map(Number);
    for (const id of ids) {
      const artifact = this.#kept.find((one) => one.id === id) ?? assert.fail(`no artifact ${id}`);
      const alone = ids.length === 1 || asked['merge-multiple'] === 'true';
      cpSync(artifact.files, alone ? asked['path']! : join(asked['path']!, artifact.name), {
        recursive: true,
      });
    }
  }
}

/** The jobs `job` waits for. */
export const needsOf = ({ needs = [] }: Job): readonly string[] =>
  typeof needs === 'string' ? [needs] : needs;

/** What the player of a workflow is given of the machine and of the run. */
export interface Machine {
  /** What GitHub says of the run: the contexts `github`, `job` and `runner`. */
  readonly contexts: Values;
  /** A directory of its own for one job, where its checkout and its temporary files go. */
  room(job: string): { readonly checkout: string; readonly temporary: string };
  /** What actions/checkout leaves in `checkout`. */
  checkout(checkout: string): void;
  /** Called before each command: true when this machine did in its place what only a hosted one can do. */
  instead(command: string, checkout: string): boolean;
  /** The variables GitHub gives every command. */
  readonly environment: NodeJS.ProcessEnv;
  readonly artifacts: Artifacts;
  /** A job that ended, by the name GitHub gives it. */
  ended(name: string): void;
}

/** A value that one step or one job gave another: where it was read, under what name, how it was written, what it was. */
export interface Crossing {
  readonly place: string;
  readonly reader: string;
  readonly written: string;
  readonly value: string;
}

export class WorkflowPlayer {
  readonly crossings: Crossing[] = [];
  output = '';
  readonly #machine: Machine;
  readonly #tree: string;

  constructor(tree: string, machine: Machine) {
    this.#tree = tree;
    this.#machine = machine;
  }

  /** Plays the jobs of `path` but those of `known`, whose results are given, and gives the result of each. */
  play(path: string, caller: string, known: Values, leave: readonly string[], inputs?: Values): Values {
    const { jobs } = workflowIn(this.#tree, path);
    const ended: Record<string, Values> = { ...(known as Record<string, Values>) };
    const waiting = Object.keys(jobs).filter((name) => !(name in known) && !leave.includes(name));
    while (waiting.length > 0) {
      const next = waiting.findIndex((name) => needsOf(jobs[name]!).every((needed) => needed in ended));
      assert.ok(next >= 0, `${path}: nothing gives what ${waiting.join(', ')} wait for`);
      const [name] = waiting.splice(next, 1) as [string];
      const needs = Object.fromEntries(needsOf(jobs[name]!).map((needed) => [needed, ended[needed]!]));
      ended[name] = this.#job(name, jobs[name]!, caller, { ...(inputs && { inputs }), needs });
    }
    return ended;
  }

  /** Every job of the matrix of one job, or the job itself. */
  #job(key: string, job: Job, caller: string, given: Values): Values {
    const contexts = { ...this.#machine.contexts, ...given };
    assert.ok(holds(job.if, contexts), `${key}: its condition does not hold`);
    const [[axis, text] = ['', '[null]']] = Object.entries(job.strategy?.matrix ?? {});
    const values = axis === '' ? [null] : (this.#read(key, axis, text, contexts) as unknown[]);
    assert.ok(Array.isArray(values) && values.length > 0, `${key}: GitHub refuses a matrix without a job`);
    let outputs: Values = {};
    for (const value of values) {
      const own = { ...contexts, matrix: { [axis]: value }, strategy: { 'job-total': values.length } };
      const name = caller + filled(job.name, own);
      if (job.uses === undefined) {
        outputs = this.#steps(key, name, job, own);
        this.#machine.ended(name);
      } else {
        for (const [input, written] of Object.entries(job.with ?? {})) this.#read(name, input, written, own);
        this.play(job.uses.replace(/^\.\//, ''), `${name} / `, {}, [], filledIn(job.with, own));
      }
    }
    return { result: 'success', outputs };
  }

  #steps(key: string, name: string, job: Job, given: Values): Values {
    const machine = this.#machine;
    const { checkout, temporary } = machine.room(name);
    const files = { GITHUB_ENV: join(temporary, 'env'), GITHUB_OUTPUT: join(temporary, 'output') };
    const steps: Record<string, Values> = {};
    const contexts: Values = { ...given, steps };
    const own = filledIn(job.env, contexts);
    for (const [reader, text] of Object.entries(job.env ?? {})) this.#read(name, reader, text, contexts);
    writeFileSync(files.GITHUB_ENV, '');
    for (const step of job.steps ?? []) {
      if (!holds(step.if, contexts)) continue;
      const place = `${name}: ${step.name}`;
      const given = { ...step.env, ...step.with };
      for (const [reader, text] of Object.entries(given)) this.#read(place, reader, text, contexts);
      writeFileSync(files.GITHUB_OUTPUT, '');
      const asked = filledIn(step.with, contexts);
      if (step.uses !== undefined) this.#action(step.uses, asked, checkout, files.GITHUB_OUTPUT);
      else if (!machine.instead(step.run!, checkout)) {
        const env = {
          ...machine.environment,
          ...files,
          GITHUB_JOB: key,
          GITHUB_WORKSPACE: checkout,
          RUNNER_TEMP: temporary,
          ...own,
          ...written(files.GITHUB_ENV),
          ...filledIn(step.env, contexts),
        };
        const run = spawnSync('bash', ['-e', '-c', filled(step.run, contexts)], {
          cwd: checkout,
          env,
          encoding: 'utf8',
        });
        this.output += run.stdout;
        assert.equal(run.status, 0, `${place}\n${run.stdout}${run.stderr}`);
      }
      if (step.id !== undefined)
        steps[step.id] = { outcome: 'success', outputs: written(files.GITHUB_OUTPUT) };
    }
    for (const [output, text] of Object.entries(job.outputs ?? {})) this.#read(name, output, text, contexts);
    return filledIn(job.outputs, contexts);
  }

  #action(uses: string, asked: Record<string, string>, checkout: string, output: string): void {
    const action = uses.replace(/@.*$/, '');
    if (action === 'actions/checkout') this.#machine.checkout(checkout);
    else if (action === 'actions/upload-artifact')
      writeFileSync(output, `artifact-id=${this.#machine.artifacts.upload(asked)}\n`);
    else if (action === 'actions/download-artifact') this.#machine.artifacts.download(asked);
    else assert.equal(action, 'actions/setup-node', 'an action this player does not know');
  }

  /** The value a reader is given, recorded when an expression wrote it. */
  #read(place: string, reader: string, text: unknown, contexts: Values): unknown {
    const [first] = [...String(text).matchAll(EXPRESSION)];
    const value = filled(text, contexts);
    if (first === undefined) return value;
    this.crossings.push({ place, reader, written: String(text), value });
    return first[0] === text ? evaluate(first[1]!, contexts) : value;
  }
}

/** The lines `name=value` of a file a step wrote for GitHub. */
function written(file: string): Record<string, string> {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  return Object.fromEntries(
    lines.map((line) => {
      const [, name, value] = /^([\w-]+)=(.*)$/.exec(line) ?? assert.fail(`not a line of an output: ${line}`);
      return [name!, value!];
    }),
  );
}
