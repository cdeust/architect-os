// The composition root of `npm run loop -- decide` (docs/design/journal/336.md), run by the job `decide` of
// loop-stage.yml from the files of the default branch. It reads the event GitHub wrote, the description of the target
// this commit holds and the forge, decides, then writes the decision in the summary of the run, as a check on the head
// commit and as one JSON object on its standard output, whose `since` is the commit the stage starts from. Exit 0: a
// decision, a refusal included, published; 2: the event or the description refused, nothing read of the forge; 3: the
// forge could not be read or written.
import { isUtf8 } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import {
  canonicalIntent,
  intentProvider,
  parseIntent,
  parseIntentForm,
  type AcceptedIntent,
  type SpecRoute,
} from '@architect-os/contracts';
import { mergedBuild, type BuildTarget, type MergedBuild, type NotABuild } from './domain/build-merge.js';
import { documentPath } from './domain/chain.js';
import {
  parseDeliveryTarget,
  parseLoopTarget,
  WORKED_TARGET_FILE,
} from '@architect-os/sandbox/delivery-target';
import { decide, type LoopContext } from './domain/decide.js';
import { stepOfBranch } from './infrastructure/step-branch.js';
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

type LoopInputs = Pick<LoopDependencies, 'env' | 'readText'>;

/** The context of the decision, from the event and the description; or why there is none. */
function contextOf(deps: LoopInputs): { context: LoopContext; access: GitHubAccess } | string {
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

function readJson(deps: LoopInputs, path: string): unknown {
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
 * commit it starts from, the state of the chain, or the refusal. Each job reads its inputs at `since`.
 */
type LoopOutput = { readonly head: string } & LoopDecision;

/** Match Define's source and feature digests. Nothing from the document is written to the run. */
async function bindIntent(
  reader: ForgeReader,
  name: string,
  commit: string,
  inputs: LoopInputs,
): Promise<
  | { accepted: AcceptedIntent; provider: SpecRoute['provider'] }
  | 'LOOP_INTENT_FILE_INVALID'
  | 'LOOP_INTENT_INVALID'
> {
  const form = parseIntentForm(readJson(inputs, 'tools/plan/intent-form.json'));
  const bytes = await reader.file(commit, documentPath(name, 'intent'));
  if (!bytes) return 'LOOP_INTENT_FILE_INVALID';
  if (!isUtf8(bytes)) return 'LOOP_INTENT_INVALID';
  try {
    const text = Buffer.from(bytes).toString('utf8');
    const intent = parseIntent(form, text);
    const feature = canonicalIntent(form, intent).trim();
    return {
      accepted: {
        source_sha256: createHash('sha256').update(bytes).digest('hex'),
        feature_sha256: createHash('sha256').update(feature).digest('hex'),
      },
      provider: intentProvider(intent) ?? 'anthropic',
    };
  } catch {
    return 'LOOP_INTENT_INVALID';
  }
}

/** Job outputs are expectations only. The reader of the seven files needs these four values from the forge. */
export interface BuildDispatch {
  readonly step: string;
  readonly execution_sha: string;
  readonly base_sha: string;
  readonly accepted_intent_v1: AcceptedIntent;
  readonly provider: SpecRoute['provider'];
}

/**
 * Why a Build that was due no longer is, when what moved is a branch. The list is closed, so a job that keeps the text of
 * an exception out of its log can write this code: any other refusal can name a path or a call of the forge.
 */
export class BuildDispatchRefusal extends Error {
  constructor(readonly code: 'LOOP_HEAD_SUPERSEDED' | 'BUILD_DESTINATION_MOVED') {
    super(code);
  }
}

/**
 * Re-read the event, launcher target, current PR reviews and merge history on GitHub (§372).
 * This returns input coordinates only. Nothing here issues approval or writes a check.
 * The Build gives no commit: any output refuses it. Its delivery gives the commit it delivers, `delivered`.
 */
export async function verifyBuildDispatch(
  expected: BuildDispatch,
  inputs: LoopInputs,
  delivered?: string,
): Promise<BuildDispatch> {
  const found = contextOf(inputs);
  if (typeof found === 'string') throw Error(found);
  const reader = new GitHubForge(found.access);
  const decision = await decide(reader, found.context, delivered);
  if ('refusal' in decision) {
    const { refusal } = decision;
    throw refusal === 'LOOP_HEAD_SUPERSEDED' ? new BuildDispatchRefusal(refusal) : Error(refusal);
  }
  if (decision.stage !== 'build') throw Error('LOOP_BUILD_NOT_DUE');
  const step = found.context.name;
  const binding = await bindIntent(reader, step, decision.since, inputs);
  if (typeof binding === 'string') throw Error(binding);
  const actual = {
    step,
    execution_sha: decision.since,
    base_sha: decision.base_sha,
    accepted_intent_v1: binding.accepted,
    provider: binding.provider,
  };
  if (!isDeepStrictEqual(actual, expected)) throw Error('LOOP_BUILD_DISPATCH_MISMATCH');
  return actual;
}

export async function runLoop(deps: LoopDependencies): Promise<number> {
  if (deps.argv.length === 1 && deps.argv[0] === 'merged-build') return runMergedBuild(deps);
  if (deps.argv.length !== 1 || deps.argv[0] !== 'decide') {
    deps.stderr.write('usage: loop decide | loop merged-build\n');
    return 2;
  }
  const found = contextOf(deps);
  if (typeof found === 'string') {
    deps.stderr.write(`architect-os loop: ${found}\n`);
    return 2;
  }
  const { reader, publisher } = deps.forge(found.access);
  try {
    let decision = await decide(reader, found.context);
    let dispatch: string | undefined;
    if ('stage' in decision) {
      const binding = await bindIntent(reader, found.context.name, decision.since, deps);
      if (typeof binding === 'string') decision = { refusal: binding };
      else
        dispatch =
          `stage=${decision.stage}\nstep_name=${found.context.name}\nexecution_sha=${decision.since}\n` +
          `intent_source_sha256=${binding.accepted.source_sha256}\nintent_feature_sha256=${binding.accepted.feature_sha256}\nprovider=${binding.provider}\n` +
          (decision.stage === 'build' ? `base_sha=${decision.base_sha}\n` : '');
    }
    await publisher.publish(found.context.head, decision);
    const summary = deps.env['GITHUB_STEP_SUMMARY'];
    if (summary) deps.appendText(summary, `### The loop\n\n${lineOf(found.context.head, decision)}\n`);
    const outputs = deps.env['GITHUB_OUTPUT'];
    if (outputs && dispatch) deps.appendText(outputs, dispatch);
    const output: LoopOutput = { head: found.context.head, ...decision };
    deps.stdout.write(`${JSON.stringify(output)}\n`);
    return 0;
  } catch (error) {
    return unreadable(deps, error as Error);
  }
}

/** The refusal of a forge that could not be read: a name of the loop, never a text of the forge. */
function unreadable(deps: LoopDependencies, { message }: Error): number {
  deps.stderr.write(
    `architect-os loop: ${message.startsWith('LOOP_') ? message : 'LOOP_FORGE_UNREADABLE'}\n`,
  );
  return 3;
}

/** What the judge of a merge reads of the target at `commit`, or why this target proposes nothing to a maintainer. */
async function workedTarget(reader: ForgeReader, commit: string): Promise<BuildTarget | NotABuild> {
  const bytes = await reader.file(commit, WORKED_TARGET_FILE);
  if (bytes === undefined) return { nothing: 'NO_TARGET' };
  const readText = () => Buffer.from(bytes).toString('utf8');
  const parsed = parseDeliveryTarget(readJson({ env: {}, readText }, WORKED_TARGET_FILE));
  if (!parsed.ok) throw new Error(`LOOP_TARGET_INVALID: ${parsed.reason}`);
  const { repository, destination, workPrefix, operators, upstream } = parsed.target;
  if (upstream === undefined) return { nothing: 'NO_UPSTREAM' };
  if (operators === 'none') return { nothing: 'OPERATORS_UNDECLARED' };
  return { repository, destination, operators, stepOf: (branch) => stepOfBranch(branch, workPrefix) };
}

/**
 * `npm run loop -- merged-build` (docs/design/journal/506.md), run by the job `decide` of upstream-branch.yml on a push of
 * the default branch of a target: the outputs of the job name the merged Build, or it has none and the summary says why.
 */
async function runMergedBuild(deps: LoopDependencies): Promise<number> {
  const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_SHA: after } = deps.env;
  const { GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token, GITHUB_API_URL: api } = deps.env;
  const heads = 'refs/heads/';
  const branch = ref?.startsWith(heads) ? ref.slice(heads.length) : undefined;
  if (event !== 'push' || !branch || !after || !repository || !token || !api) {
    deps.stderr.write('architect-os loop: LOOP_ENVIRONMENT_MISSING\n');
    return 2;
  }
  const { reader } = deps.forge({ api, repository, token });
  try {
    const push = { repository, branch, after };
    announce(deps, after, await mergedBuild(reader, push, (commit) => workedTarget(reader, commit)));
    return 0;
  } catch (error) {
    return unreadable(deps, error as Error);
  }
}

function announce(deps: LoopDependencies, after: string, found: MergedBuild | NotABuild): void {
  const { GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: outputs } = deps.env;
  const line =
    'nothing' in found ? `proposes nothing: ${found.nothing}` : `the merged Build of ${found.step}`;
  if (summary) deps.appendText(summary, `### The branch for the maintainer\n\n${after}: ${line}\n`);
  if (outputs && 'step' in found) {
    const { step, before, pull } = found;
    deps.appendText(outputs, `step_name=${step}\nbefore=${before}\nafter=${after}\npull=${pull}\n`);
  }
  deps.stdout.write(`${JSON.stringify(found)}\n`);
}
