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
  env?: Record<string, unknown>;
}
interface Job {
  uses?: string;
  permissions?: unknown;
  steps?: Step[];
  /** How its steps start, when it or its workflow changes it. */
  defaults?: unknown;
  container?: unknown;
  env?: Record<string, unknown>;
  /** The environment its workflow gives every job. */
  shared?: Record<string, unknown>;
}

/** What the readers below ask of the file. */
interface Workflow {
  on?: unknown;
  permissions?: unknown;
  defaults?: unknown;
  env?: Record<string, unknown>;
  jobs?: Record<string, Job>;
}

/**
 * A workflow as GitHub reads it: a YAML parser gives each job what an alias stands for, a secret included. Text that is
 * no YAML, or an alias of nothing, throws. https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations
 */
const read = (text: string) => (parse(text) ?? {}) as Workflow;

/**
 * Each job of a workflow, by its key, with what GitHub gives it of its workflow: the environment, and the permissions and
 * the defaults when it says none of its own.
 */
export function jobsOf(text: string): Map<string, Job> {
  const { permissions, defaults, env: shared, jobs = {} } = read(text);
  return new Map(Object.entries(jobs).map(([key, job]) => [key, { permissions, defaults, ...job, shared }]));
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
/** A command that starts one script of main, in the folder `judge`, and may give it the change to read. */
const SCRIPT = /^(?:python3 -I|bash) judge\/(?!\S*\.\.)[\w/.-]+\.(?:py|sh)(?: (?:[^;&|`<>\n$]|\$(?!\())*)?$/;
/** The check of the commit main is taken at, before it is: it starts no file. */
const COMMIT_CHECK = `printf '%s' "$JUDGE" | grep -Eqx '[0-9a-f]{40}'`;

/** What such a job may say of a step, of a checkout and of an environment. Any other word may start a file: BASH_ENV does. */
const STEP = ['name', 'id', 'if', 'run', 'env', 'uses', 'with'];
const CHECKOUT = ['ref', 'path', 'persist-credentials'];
const GIVEN = ['GH_TOKEN', 'JUDGE', 'RECORD', 'COMMIT', 'PROOF_RUN', 'PROOF_ATTEMPT'];

const saysOnly = (part: object | undefined, words: readonly string[]) =>
  Object.keys(part ?? {}).every((word) => words.includes(word));

const isCheckout = ({ uses = '' }: Step) => /^actions\/checkout@/i.test(uses);

/**
 * Whether a job that takes the change in the folder `judged` and main in `judge` starts nothing but scripts of main.
 * Every part of it has a form known here, those of the jobs that do so today: what starts a file of the change can be
 * written in more ways than a list of them would hold.
 */
function givesToMain({ steps = [], defaults, container, env, shared }: Job, takes: readonly Step[]): boolean {
  const folders = takes.map(({ with: given }) => given?.['path']);
  return (
    folders.join() === 'judged,judge' &&
    takes.every(({ with: given }) => saysOnly(given, CHECKOUT)) &&
    defaults === undefined &&
    container === undefined &&
    [env, shared, ...steps.map((step) => step.env)].every((given) => saysOnly(given, GIVEN)) &&
    steps.every((step) => {
      const { uses, run = '' } = step;
      if (!saysOnly(step, STEP)) return false;
      if (uses !== undefined) return isCheckout(step) || uses.startsWith('actions/attest@');
      return run === COMMIT_CHECK || SCRIPT.test(run);
    })
  );
}

/**
 * Whose files the steps of a job start, from what it checks out: main's when it takes the commit of its own workflow file
 * alone, which the entry of the gate names on main, or when it takes no file at all; the change's when it takes the
 * commit it judges alone. A job that takes both starts main's when it only gives the change to scripts of main; what such
 * a script runs of the change in its turn is for the card to say. Undefined for what this reader cannot say.
 */
export function runsOf(job: Job): (typeof RUNS)[number] | undefined {
  const takes = (job.steps ?? []).filter(isCheckout);
  const refs = takes.map(({ with: given }) => given?.['ref']);
  if (refs.every((ref) => ref === MAIN_COMMIT)) return 'main';
  if (refs.every((ref) => ref === undefined)) return 'the change';
  return refs[0] === undefined && refs[1] === MAIN_COMMIT && givesToMain(job, takes) ? 'main' : undefined;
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
