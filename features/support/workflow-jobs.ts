import { parse } from 'yaml';
import type { Sources } from './architecture-reader.js';

// What the views of docs/diagrams/ read of a workflow: its jobs, what each one holds, and how
// often GitHub starts it (journal §447). A view never types a credential nor a schedule: a job that gains a secret, or
// a workflow whose hours change, makes the committed picture stale until it is drawn again.

export const WORKFLOWS = '.github/workflows';

/** What GitHub gives a job of its own to sign with, or to ask another service to trust it. */
export const IDENTITY = 'identity';

/** The words of what a job holds, each with what it gives the job: a view that draws one says this under its cards. */
export const HELD_MEANS = {
  subscription: "the owner's Claude plan pays for its session",
  'App key': 'it writes on GitHub as an App of the owner',
  [IDENTITY]: 'GitHub proves to others which job is running',
} as const;

/**
 * The secrets a job may hold, in the words a reader knows them by. A secret outside this list is refused by name. An
 * empty word opens nothing by itself: the flaws one job of the scan hands to the next, which travel as a secret so that
 * no log shows them, and the four names the Claude API asks of a job whose identity it trusts.
 */
const SECRETS = new Map<string, keyof typeof HELD_MEANS | ''>([
  ['CANDIDATES', ''],
  ['VERDICTS', ''],
  ['CLAUDE_CODE_OAUTH_TOKEN', 'subscription'],
  ['AOS_DELIVERY_APP_PRIVATE_KEY', 'App key'],
  ['AOS_VERDICT_APP_PRIVATE_KEY', 'App key'],
  ...['FEDERATION_RULE_ID', 'ORGANIZATION_ID', 'SERVICE_ACCOUNT_ID', 'WORKSPACE_ID'].map(
    (id) => [`ANTHROPIC_${id}`, ''] as const,
  ),
]);
/** What the readers below ask of a step and of a job; GitHub checks the rest of the file. */
interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
interface Job {
  uses?: string;
  permissions?: unknown;
  steps?: Step[];
  /** The environment its workflow gives every job. */
  shared?: unknown;
}

/**
 * A workflow as GitHub reads it: a YAML parser gives each job what an alias stands for, a secret included. Text that is
 * no YAML, or an alias of nothing, throws. https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations
 */
const read = (text: string) =>
  (parse(text) ?? {}) as { on?: unknown; permissions?: unknown; env?: unknown; jobs?: Record<string, Job> };

/**
 * Each job of a workflow, by its key, with what GitHub gives it of its workflow: the environment, and the permissions when
 * it says none of its own.
 */
export function jobsOf(text: string): Map<string, Job> {
  const { permissions, env: shared, jobs = {} } = read(text);
  return new Map(Object.entries(jobs).map(([key, job]) => [key, { permissions, ...job, shared }]));
}

/** Every text of a part of a workflow, keys included, as written: its JSON would glue the `n` of a line break to a word. */
function textsOf(part: unknown): string[] {
  if (typeof part === 'string') return [part];
  return Object.entries(Object(part)).flatMap(([key, value]) => [key, ...textsOf(value)]);
}

/** An expression, to its own end: the braces of a quoted text do not close it. */
const EXPRESSION = /\$\{\{(?:'[^']*'|[^'])*?\}\}/g;

/** A use of the secrets that does not name one: all of them at once, or a name computed or quoted. */
const UNNAMED = 'secrets';

/** What a job reads itself: a job that only calls another workflow hands its secrets over, and holds none. */
function heldNames(job: Job): string[] {
  if (job.uses !== undefined) return [];
  const identity =
    job.permissions === 'write-all' || Object(job.permissions)['id-token'] === 'write' ? [IDENTITY] : [];
  const expressions = textsOf(job).flatMap((text) => text.match(EXPRESSION) ?? []);
  const secrets = expressions.flatMap((expression) =>
    [...expression.matchAll(/(?<![\w.-])secrets\b(?:\.([\w-]+))?/gi)].map(
      (m) => m[1]?.toUpperCase() ?? UNNAMED,
    ),
  );
  return [...new Set([...secrets, ...identity])];
}

/**
 * What a job holds, in words: a secret this list knows, or the identity GitHub gives it to sign with. Undefined when it
 * reads a secret the list does not know, so that one is never drawn as nothing.
 */
export function heldBy(job: Job): string | undefined {
  const words = heldNames(job).map((name) => (name === IDENTITY ? IDENTITY : SECRETS.get(name)));
  if (words.includes(undefined)) return undefined;
  return [...new Set(words)].filter((word) => word !== '').join(' + ');
}

/** Whose files a job of the gate runs: those of the change it judges, or those of main. */
export const RUNS = ['the change', 'main'] as const;

const MAIN_COMMIT = '${{ job.workflow_sha }}';
/** What a step starts and where, when it takes no commit. A script of main reads the change, and never runs in it. */
const SCRIPT = /^(?:python3 -I|bash) (?!\S*\.\.)(?:\.\/)?([\w-]+)\/[\w/.-]+\.(?:py|sh)(?: [^;&|`<>\n]*)?$/;

/** A step that takes a commit: which one, and the folder of its own it goes to. */
const taken = ({ with: given = {} }: Step) => ({
  ref: given['ref'],
  folder: /^[\w-]+$/.exec(String(given['path']))?.[0],
});

/**
 * Whether the steps of a job that takes the change and main, each in a folder of its own, start nothing of the change
 * themselves: a step that names its folder gives it to one script of main, and starts nothing else.
 */
function givesToMain(steps: readonly Step[], change: string, main: string): boolean {
  const names = new RegExp(`(?<![\\w-])${change}(?![\\w-])`);
  return steps.every(({ uses = '', run, ...rest }) => {
    if (uses.startsWith('./') || 'working-directory' in rest) return false;
    if (run === undefined || !textsOf([run, rest]).some((text) => names.test(text))) return true;
    const command = run.trim();
    return SCRIPT.exec(command)?.[1] === main && !command.includes('$(');
  });
}

/**
 * Whose files the steps of a job start, from what it checks out: main's when it takes the commit of its own workflow file
 * alone, which the entry of the gate names on main, or when it takes no file at all; the change's when it takes the
 * commit it judges alone. A job that takes both starts main's when it only gives the change to scripts of main; what such
 * a script runs of the change in its turn is for the card to say. Undefined for what this reader cannot say.
 */
export function runsOf({ steps = [] }: Job): (typeof RUNS)[number] | undefined {
  const takes = steps.filter(({ uses }) => uses?.startsWith('actions/checkout@')).map(taken);
  if (takes.some(({ ref }) => ref !== undefined && ref !== MAIN_COMMIT)) return undefined;
  const main = takes.find(({ ref }) => ref === MAIN_COMMIT);
  const change = takes.find(({ ref }) => ref === undefined);
  if (change === undefined) return 'main';
  if (main === undefined) return 'the change';
  if (main.folder === undefined || change.folder === undefined || main.folder === change.folder)
    return undefined;
  return givesToMain(steps, change.folder, main.folder) ? 'main' : undefined;
}

/**
 * Every job with steps of a workflow and of the workflows of this repository it calls, as `<workflow path>#<job>`: a job
 * that only calls another one runs nothing itself. GitHub refuses a workflow that calls itself.
 */
export function jobsWithSteps(path: string, sources: Pick<Sources, 'readText'>): string[] {
  return [...jobsOf(sources.readText(path) ?? '')].flatMap(([name, { uses }]) =>
    uses?.startsWith('./') ? jobsWithSteps(uses.slice(2), sources) : [`${path}#${name}`],
  );
}

/** The workflow files of the tree, by their path. */
function workflows(sources: Pick<Sources, 'listFiles' | 'readText'>): [string, string][] {
  const files = sources.listFiles(WORKFLOWS).filter((path) => /\.ya?ml$/.test(path));
  return files.map((path) => [path, sources.readText(path) ?? '']);
}

/**
 * Every job of the workflows that reads the secret `name`, or that holds an identity, as `<workflow path>#<job>`. A job
 * that reads the secrets without naming one is of each: it may be that one.
 */
export function jobsHolding(name: string, sources: Pick<Sources, 'listFiles' | 'readText'>): string[] {
  const holds = (job: Job) => heldNames(job).some((held) => held === name || held === UNNAMED);
  return workflows(sources).flatMap(([path, text]) =>
    [...jobsOf(text)].filter(([, job]) => holds(job)).map(([key]) => `${path}#${key}`),
  );
}

/** Every workflow GitHub starts on a schedule, by its path. */
export const scheduled = (sources: Pick<Sources, 'listFiles' | 'readText'>): string[] =>
  workflows(sources)
    .filter(([, text]) => cronsOf(text).length > 0)
    .map(([path]) => path);

/** Every time of the schedule of a workflow. */
function cronsOf(text: string): string[] {
  const { schedule = [] } = Object(read(text).on) as { schedule?: { cron: unknown }[] };
  return schedule.map(({ cron }) => String(cron));
}

/**
 * How often the schedule of a workflow starts it, in words; undefined for a form this reader does not know. A workflow
 * with two times is one of them: a picture that said the first alone would hide the other.
 */
export function cadenceOf(text: string | undefined): string | undefined {
  const crons = cronsOf(text ?? '');
  const parts = crons[0]?.split(/\s+/) ?? [];
  const [minute, hour, day, month, weekday] = parts;
  if (crons.length !== 1 || parts.length !== 5 || day !== '*' || month !== '*') return undefined;
  if (!/^\d+$/.test(minute!)) return undefined;
  const step = /^\*\/(\d+)$/.exec(hour!);
  if (step && weekday === '*') return `every ${step[1]} hours`;
  if (!/^\d+$/.test(hour!)) return undefined;
  return weekday === '*' ? 'every day' : /^\d$/.test(weekday!) ? 'every week' : undefined;
}
