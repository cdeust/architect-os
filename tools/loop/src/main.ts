// The composition root of `npm run loop -- decide` (docs/design/journal/336.md), run by the job `decide` of
// loop-stage.yml from the files of the default branch. It reads the event GitHub wrote, the description of the target
// this commit holds and the forge, decides, then writes the decision in the summary of the run, as a check on the head
// commit and as one JSON object on its standard output, whose `since` is the commit the stage starts from. Exit 0: a
// decision, a refusal included, published; 2: the event or the description refused, nothing read of the forge; 3: the
// forge could not be read or written.
import { appendFileSync, readFileSync } from 'node:fs';
import { parseLoopTarget } from '@architect-os/sandbox/delivery-target';
import { decide, type LoopContext } from './domain/decide.js';
import { loopEvent } from './infrastructure/workflow-event.js';
import type { DecisionPublisher, ForgeReader, LoopDecision } from './domain/ports.js';
import { checkOf, GitHubForge, GitHubPublisher, type GitHubAccess } from './infrastructure/github-forge.js';

/** The description of this repository's target, committed on the default branch. */
export const TARGET_FILE = 'tools/deliver/targets/architect-os.json';

/** What the command needs from its process; every one of them is injected. */
export interface LoopDependencies {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readText: (path: string) => string;
  readonly appendText: (path: string, text: string) => void;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly forge: (access: GitHubAccess) => { reader: ForgeReader; publisher: DecisionPublisher };
}

/** The adapters of GitHub, for the job. */
export const githubForge = (access: GitHubAccess) => ({
  reader: new GitHubForge(access),
  publisher: new GitHubPublisher(access),
});

/** What the job's process gives the command: the arguments after the script, its environment, its files, its streams. */
export function loopDependencies(proc: {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}): LoopDependencies {
  return {
    argv: proc.argv.slice(2),
    env: proc.env,
    readText: (path) => readFileSync(path, 'utf8'),
    appendText: (path, text) => appendFileSync(path, text),
    stdout: proc.stdout,
    stderr: proc.stderr,
    forge: githubForge,
  };
}

/** The context of the decision, from the event and the description; or why there is none. */
function contextOf(deps: LoopDependencies): { context: LoopContext; access: GitHubAccess } | string {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_API_URL } = deps.env;
  if (!GITHUB_EVENT_PATH || !GITHUB_REPOSITORY || !GITHUB_TOKEN || !GITHUB_API_URL)
    return 'LOOP_ENVIRONMENT_MISSING';
  const event = loopEvent(readJson(deps, GITHUB_EVENT_PATH), GITHUB_REPOSITORY);
  if ('refusal' in event) return event.refusal;
  const target = parseLoopTarget(readJson(deps, TARGET_FILE));
  if (!target.ok) return `LOOP_TARGET_INVALID: ${target.reason}`;
  if (target.repository !== GITHUB_REPOSITORY) return 'LOOP_TARGET_OTHER_REPOSITORY';
  if (target.operators === 'none') return 'LOOP_OPERATORS_UNDECLARED';
  const { destination, workPrefix, operators, repository } = target;
  return {
    context: { ...event, repository, destination, workPrefix, operators },
    access: { api: GITHUB_API_URL, repository, token: GITHUB_TOKEN },
  };
}

function readJson(deps: LoopDependencies, path: string): unknown {
  try {
    return JSON.parse(deps.readText(path));
  } catch {
    // Let the event or target schema reject a missing or malformed input without disclosing its contents.
  }
}

/** The line of the decision, for the summary of the run. */
const lineOf = (head: string, decision: LoopDecision): string => `${head}: ${checkOf(decision).title}`;

/**
 * What the command writes on its standard output, one JSON object: the head it decided on, and the stage with the
 * commit it starts from, the state of the chain, or the refusal. The stage checks out `since`, never the head.
 */
type LoopOutput = { readonly head: string } & LoopDecision;

export async function runLoop(deps: LoopDependencies): Promise<number> {
  if (deps.argv.length !== 1 || deps.argv[0] !== 'decide') {
    deps.stderr.write('usage: loop decide\n');
    return 2;
  }
  const found = contextOf(deps);
  if (typeof found === 'string') {
    deps.stderr.write(`architect-os loop: ${found}\n`);
    return 2;
  }
  const { reader, publisher } = deps.forge(found.access);
  try {
    const decision = await decide(reader, found.context);
    await publisher.publish(found.context.head, decision);
    const summary = deps.env['GITHUB_STEP_SUMMARY'];
    if (summary) deps.appendText(summary, `### The loop\n\n${lineOf(found.context.head, decision)}\n`);
    const outputs = deps.env['GITHUB_OUTPUT'];
    if (outputs && 'stage' in decision)
      deps.appendText(outputs, `stage=${decision.stage}\nexecution_sha=${decision.since}\n`);
    const output: LoopOutput = { head: found.context.head, ...decision };
    deps.stdout.write(`${JSON.stringify(output)}\n`);
    return 0;
  } catch (error) {
    const message = (error as Error).message;
    deps.stderr.write(
      `architect-os loop: ${message.startsWith('LOOP_') ? message : 'LOOP_FORGE_UNREADABLE'}\n`,
    );
    return 3;
  }
}
