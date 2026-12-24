import type { Sources } from './architecture-reader.js';

// What the views of docs/diagrams/ read of a workflow, without a YAML parser: its jobs, what each one holds, and how
// often GitHub starts it (journal §447). A view never types a credential nor a schedule: a job that gains a secret, or
// a workflow whose hours change, makes the committed picture stale until it is drawn again.

export const WORKFLOWS = '.github/workflows';

/**
 * The secrets a job may hold, in the words a reader knows them by. A secret outside this list is refused by name. An
 * empty word opens nothing by itself: the flaws one job of the scan hands to the next, which travel as a secret so that
 * no log shows them, and the four names the Claude API asks of a job whose identity it trusts.
 */
const SECRETS = new Map([
  ['CANDIDATES', ''],
  ['VERDICTS', ''],
  ['CLAUDE_CODE_OAUTH_TOKEN', 'subscription'],
  ['AOS_DELIVERY_APP_PRIVATE_KEY', 'App key'],
  ['AOS_VERDICT_APP_PRIVATE_KEY', 'App key'],
  ...['FEDERATION_RULE_ID', 'ORGANIZATION_ID', 'SERVICE_ACCOUNT_ID', 'WORKSPACE_ID'].map(
    (id) => [`ANTHROPIC_${id}`, ''] as const,
  ),
]);
/** What GitHub gives a job of its own to sign with, or to ask another service to trust it. */
export const IDENTITY = 'identity';

/**
 * The text of each job of a workflow, by its key: the keys two spaces in under `jobs:`. A job that says no permission of
 * its own ends with those of its workflow, which GitHub gives it.
 */
export function jobsOf(text: string): Map<string, string> {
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

/** What a job reads itself: a job that only calls another workflow hands its secrets over, and holds none. */
function heldNames(job: string): string[] {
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

/** The workflow files of the tree, by their path. */
function workflows(sources: Pick<Sources, 'listFiles' | 'readText'>): [string, string][] {
  const files = sources.listFiles(WORKFLOWS).filter((path) => path.endsWith('.yml'));
  return files.map((path) => [path, sources.readText(path) ?? '']);
}

/** Every job of the workflows that reads the secret `name`, or that holds an identity, as `<workflow path>#<job>`. */
export function jobsHolding(name: string, sources: Pick<Sources, 'listFiles' | 'readText'>): string[] {
  return workflows(sources).flatMap(([path, text]) =>
    [...jobsOf(text)].filter(([, job]) => heldNames(job).includes(name)).map(([key]) => `${path}#${key}`),
  );
}

/** Every workflow GitHub starts on a schedule, by its path. */
export const scheduled = (sources: Pick<Sources, 'listFiles' | 'readText'>): string[] =>
  workflows(sources)
    .filter(([, text]) => cronOf(text) !== undefined)
    .map(([path]) => path);

const cronOf = (text: string): string | undefined => /^\s*- cron: '([^']+)'/m.exec(text)?.[1];

/** How often the schedule of a workflow starts it, in words; undefined for a form this reader does not know. */
export function cadenceOf(text: string | undefined): string | undefined {
  const [, hour, day, month, weekday] = cronOf(text ?? '')?.split(' ') ?? [];
  if (hour === undefined || day !== '*' || month !== '*') return undefined;
  const step = /^\*\/(\d+)$/.exec(hour);
  if (step && weekday === '*') return `every ${step[1]} hours`;
  if (!/^\d+$/.test(hour)) return undefined;
  return weekday === '*' ? 'every day' : /^\d$/.test(weekday ?? '') ? 'every week' : undefined;
}
