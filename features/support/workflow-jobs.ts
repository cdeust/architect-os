import type { Sources } from './architecture-reader.js';

// What the views of docs/diagrams/ read of a workflow, without a YAML parser: its jobs, what each one holds, and how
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
/** An alias left in the text: this reader cannot say what it stands for. */
const ALIAS = /(?:^\s*-|[:,[{])\s*\*[A-Za-z_][\w-]*\s*(?:[,\]}#].*)?$/m;

/**
 * The text of a workflow with each alias of a block, `key: *name`, replaced by the lines its anchor, `key: &name`,
 * heads at the same depth: GitHub gives a job what an alias stands for, a secret included. An alias of another form, or
 * whose anchor is not written once, stays, and the job that holds it is refused rather than read without it.
 */
function followed(text: string): string {
  const blocks = text.replace(/^( *)([\w-]+): \*([\w-]+) *$/gm, (line, indent: string, key, name) => {
    const anchors = [...text.matchAll(new RegExp(`&${name}(?![\\w-])`, 'g'))];
    const block = new RegExp(`^${indent}[\\w-]+: &${name} *\\n((?:(?:${indent} .*)?\\n)+)`, 'm').exec(
      text,
    )?.[1];
    return block === undefined || anchors.length !== 1 ? line : `${indent}${key}:\n${block.trimEnd()}`;
  });
  return blocks.replace(/^( *[\w-]+:) &[\w-]+ *$/gm, '$1');
}

/**
 * The text of each job of a workflow, by its key: the keys two spaces in under `jobs:`. A job that says no permission of
 * its own ends with those of its workflow, which GitHub gives it.
 */
export function jobsOf(workflow: string): Map<string, string> {
  const text = followed(workflow);
  const jobs = new Map<string, string>();
  const shared = /^permissions:\n(?: {2}.*\n)*/m.exec(text)?.[0].replace(/^(?=.)/gm, '    ') ?? '';
  let key: string | undefined;
  let inJobs = false;
  for (const line of text.split('\n')) {
    if (/^jobs:\s*$/.test(line)) inJobs = true;
    else if (/^[^\s#]/.test(line)) inJobs = false;
    if (!inJobs) continue;
    const head = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(line);
    if (head) jobs.set((key = head[1]!), '');
    else if (key !== undefined && !/^\s*#/.test(line)) jobs.set(key, `${jobs.get(key)!}${line}\n`);
  }
  for (const [name, job] of jobs) if (!/^ {4}permissions:/m.test(job)) jobs.set(name, job + shared);
  return jobs;
}

/** What a job that keeps an alias may hold: any secret, and none this reader has a word for. */
const UNREAD = 'alias';

/** What a job reads itself: a job that only calls another workflow hands its secrets over, and holds none. */
function heldNames(job: string): string[] {
  if (ALIAS.test(job)) return [UNREAD];
  if (/^ {4}uses:/m.test(job)) return [];
  const identity = /^ {6}id-token: write\b/m.test(job) ? [IDENTITY] : [];
  return [...new Set([...job.matchAll(/\bsecrets\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]!)), ...identity];
}

/**
 * What a job holds, in words: a secret this list knows, or the identity GitHub gives it to sign with. Undefined when it
 * reads a secret the list does not know, so that one is never drawn as nothing.
 */
export function heldBy(job: string): string | undefined {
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
const taken = (step: string) => ({
  ref: /^\s+ref: (.*)$/m.exec(step)?.[1],
  folder: /^\s+path: ([\w-]+)$/m.exec(step)?.[1],
});

/**
 * Whether the steps of a job that takes the change and main, each in a folder of its own, start nothing of the change
 * themselves: a step that names its folder gives it to one script of main, and starts nothing else.
 */
function givesToMain(steps: readonly string[], change: string, main: string): boolean {
  const names = new RegExp(`(?<![\\w-])${change}(?![\\w-])`);
  return steps.every((step) => {
    if (/^\s*uses: \.\/|\n\s+uses: \.\/|\bworking-directory:/.test(step)) return false;
    const command = /(?:^|\n\s+)run: ([\s\S]*)$/.exec(step)?.[1]?.trim();
    if (command === undefined || !names.test(command)) return true;
    return SCRIPT.exec(command)?.[1] === main && !command.includes('$(');
  });
}

/**
 * Whose files the steps of a job start, from what it checks out: main's when it takes the commit of its own workflow file
 * alone, which the entry of the gate names on main, or when it takes no file at all; the change's when it takes the
 * commit it judges alone. A job that takes both starts main's when it only gives the change to scripts of main; what such
 * a script runs of the change in its turn is for the card to say. Undefined for what this reader cannot say.
 */
export function runsOf(job: string): (typeof RUNS)[number] | undefined {
  const steps = job.split(/^ {6}- /m).slice(1);
  const takes = steps.filter((step) => /\buses: actions\/checkout@/.test(step)).map(taken);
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
  return [...jobsOf(sources.readText(path) ?? '')].flatMap(([name, job]) => {
    const called = /^ {4}uses: \.\/(\S+)/m.exec(job)?.[1];
    return called === undefined ? [`${path}#${name}`] : jobsWithSteps(called, sources);
  });
}

/** The workflow files of the tree, by their path. */
function workflows(sources: Pick<Sources, 'listFiles' | 'readText'>): [string, string][] {
  const files = sources.listFiles(WORKFLOWS).filter((path) => /\.ya?ml$/.test(path));
  return files.map((path) => [path, sources.readText(path) ?? '']);
}

/**
 * Every job of the workflows that reads the secret `name`, or that holds an identity, as `<workflow path>#<job>`. A job
 * that keeps an alias is one: what it stands for may be that secret.
 */
export function jobsHolding(name: string, sources: Pick<Sources, 'listFiles' | 'readText'>): string[] {
  const holds = (job: string) => heldNames(job).some((held) => held === name || held === UNREAD);
  return workflows(sources).flatMap(([path, text]) =>
    [...jobsOf(text)].filter(([, job]) => holds(job)).map(([key]) => `${path}#${key}`),
  );
}

/** Every workflow GitHub starts on a schedule, by its path. */
export const scheduled = (sources: Pick<Sources, 'listFiles' | 'readText'>): string[] =>
  workflows(sources)
    .filter(([, text]) => cronsOf(text).length > 0)
    .map(([path]) => path);

/**
 * Every time of the schedule of a workflow, with or without quotes: what its `on:` block writes, never a command of a job
 * that holds the same word. A schedule written on one line, or by an alias, gives a time no cadence below can say.
 */
function cronsOf(text: string): string[] {
  const on = /^(['"]?)on\1:(?:.*\n)(?:(?:[ #].*)?\n)*/m.exec(`${text}\n`)?.[0] ?? '';
  const live = on.replace(/(^|\s)#.*$/gm, '');
  return [...live.matchAll(/\bcron['"]?\s*:\s*(.*)$/gm)].map((m) =>
    m[1]!.trim().replace(/^(['"])(.*)\1$/, '$2'),
  );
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
