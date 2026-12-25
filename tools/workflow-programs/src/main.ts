// The composition root of the programs of the merge chain (docs/design/journal/407.md): the one place that builds
// objects. `cli.ts` hands it the process. The workflow runs `cli.ts` with plain Node from the checkout of the trusted
// commit, before any install: nothing on this path imports more than Node's built-ins and the modules of this tool
// (`#workflow-programs/*`, package.json `imports`).
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import {
  type Environment,
  isRerun,
  mergedOf,
  needed,
  repositoryOf,
  testedOf,
} from '#workflow-programs/application/environment.js';
import { again } from '#workflow-programs/application/again.js';
import { closeIssues } from '#workflow-programs/application/close-issues.js';
import { MERGE_WAITING, merge } from '#workflow-programs/application/merge.js';
import { type AfterMerge, testMerges } from '#workflow-programs/application/push-gate.js';
import { RESOLVE_WAITING, resolve } from '#workflow-programs/application/resolve.js';
import { VERDICT_WAITING, post } from '#workflow-programs/application/verdict.js';
import { SILENCE } from '#workflow-programs/domain/answer.js';
import { get, isRecord, show } from '#workflow-programs/domain/json.js';
import type { AttestationVerifier, Decide, Forge } from '#workflow-programs/domain/ports.js';
import { RECEIPT_POLICY, type ReceiptPolicy } from '#workflow-programs/domain/receipt.js';
import { LostAnswer, ShapeError, demand, isWait, said } from '#workflow-programs/domain/refusal.js';
import { decisionsOf } from '#workflow-programs/infrastructure/decision-table.js';
import { GhAttestation } from '#workflow-programs/infrastructure/gh-attestation.js';
import { type Fetch, RestForge } from '#workflow-programs/infrastructure/rest-forge.js';

export interface ProgramDependencies {
  readonly environment: Environment;
  /** The client of GitHub with one token. */
  readonly forge: (token: string) => Forge;
  readonly verifier: AttestationVerifier;
  /** The decisions that `rattle/gate_admission` and `rattle/merge_again` prove. */
  readonly decide: Decide;
  /** The text of a file of the runner: the event. */
  readonly read: (path: string) => string;
  /** Appends to a file of the runner: the outputs of the step. */
  readonly append: (path: string, text: string) => void;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
  /** The time, in milliseconds. */
  readonly clock: () => number;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly policy?: ReceiptPolicy;
}

/** A client of GitHub for a token the job must give. */
function client(dependencies: ProgramDependencies, name: string): Forge {
  const token = dependencies.environment[name] ?? '';
  demand(token !== '', `${name} is required`);
  return dependencies.forge(token);
}

function write(dependencies: ProgramDependencies, outputs: Readonly<Record<string, string>>): void {
  const text = Object.entries(outputs)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
  dependencies.append(needed(dependencies.environment, 'GITHUB_OUTPUT'), text);
}

/** The event the runner wrote; what is not JSON fails, its text never printed. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ShapeError('the event is not JSON');
  }
}

/**
 * Says why a program failed. A refusal is written as an output too: a job that stops without it is lost, and `again`
 * starts a new run (docs/design/journal/445.md).
 */
function failed(dependencies: ProgramDependencies, words: string, error: unknown): number {
  if (!(error instanceof LostAnswer) && dependencies.environment['GITHUB_OUTPUT'] !== undefined)
    write(dependencies, { settled: 'true' });
  dependencies.stderr(`${words}: ${said(error)}`);
  return 1;
}

/** The refusals of a program that are a wait: how their words start, and the title of the notice that says one. */
interface Waits {
  readonly words: readonly string[];
  readonly title: string;
}

/** Runs a program: 0 when it acted or waits (a wait writes no output), 1 when it fails, its words on stderr. */
async function program(
  dependencies: ProgramDependencies,
  prefix: string,
  waits: Waits | undefined,
  body: () => Promise<number>,
): Promise<number> {
  try {
    return await body();
  } catch (error) {
    if (waits !== undefined && isWait(error, waits.words)) {
      dependencies.stdout(`::notice title=${waits.title}::${said(error)}`);
      return 0;
    }
    return failed(dependencies, prefix, error);
  }
}

/** Pull requests as a line of the log names them. */
const named = (numbers: string | undefined): string => `PR ${String(numbers).replaceAll(/\d+/g, '#$&')}`;

/** The job `resolve`: the decision on the commit of the run that woke it; what holds the merge is a notice. */
export function runResolve(dependencies: ProgramDependencies): Promise<number> {
  return program(
    dependencies,
    'post-merge',
    { words: RESOLVE_WAITING, title: 'Merge not made' },
    async () => {
      const { environment } = dependencies;
      const event = parsed(dependencies.read(needed(environment, 'GITHUB_EVENT_PATH')));
      const repository = repositoryOf(environment);
      const forge = client(dependencies, 'GH_TOKEN');
      const decision = await resolve(event, {
        forge,
        verifier: dependencies.verifier,
        decide: dependencies.decide,
        log: dependencies.stdout,
        policy: dependencies.policy ?? RECEIPT_POLICY,
        repository,
        rerun: isRerun(environment),
        handOn: (outputs, words) => {
          write(dependencies, outputs);
          dependencies.stdout(`${named(outputs['merged_numbers'])}: ${words}`);
        },
      });
      if (decision === undefined) return 0;
      write(dependencies, decision);
      dependencies.stdout(
        decision['decision'] === 'block' || decision['merge'] === 'false'
          ? `::notice title=Merge not made::${String(decision['reason'])}`
          : `${named(decision['pr_numbers'])}: ${String(decision['reason'])}; head ${String(decision['head_sha'])}`,
      );
      return 0;
    },
  );
}

/** The job `verdict`: the check run of the decision, posted with the token of the App. */
export function runVerdict(dependencies: ProgramDependencies): Promise<number> {
  return program(dependencies, 'verdict', { words: VERDICT_WAITING, title: 'Check not posted' }, async () => {
    const reader = client(dependencies, 'GH_TOKEN');
    const writer = client(dependencies, 'CHECKS_TOKEN');
    const { posted, unread } = await post(dependencies.environment, reader, writer);
    demand(isRecord(posted), 'GitHub returned no check run');
    write(dependencies, { posted: 'true' });
    dependencies.stdout(
      `posted check run ${show(get(posted, 'id'))} by app ${show(get(get(posted, 'app', {}), 'id'))}: ` +
        show(get(posted, 'conclusion')),
    );
    if (unread === undefined) return 0;
    // The failure stands on the head; the run is red so that the read that failed is seen.
    return failed(dependencies, 'verdict: the failure is posted, but its read failed', unread);
  });
}

/** The job `merge`: the merge of the first pull request that nothing holds, its head pinned, or a decision to take again. */
export function runMerge(dependencies: ProgramDependencies): Promise<number> {
  return program(dependencies, 'merge', { words: MERGE_WAITING, title: 'Merge not made' }, async () => {
    const forge = client(dependencies, 'GH_TOKEN');
    const { environment, verifier, decide, stdout } = dependencies;
    const repository = repositoryOf(environment);
    const result = await merge(environment, { forge, repository, verifier, decide, log: stdout });
    write(dependencies, result);
    dependencies.stdout(
      result['tested_sha'] === undefined
        ? `::notice title=Merge not made::${String(result['reason'])}`
        : `${named(result['pr_number'])}: ${String(result['reason'])}; SHA ${result['tested_sha']}`,
    );
    return 0;
  });
}

/** A job after the merge, which writes no output but that it refuses. */
const afterMerge = (
  dependencies: ProgramDependencies,
  prefix: string,
  act: (environment: Environment, context: AfterMerge) => Promise<void>,
): Promise<number> =>
  program(dependencies, prefix, undefined, async () => {
    const { environment, stdout: log, decide } = dependencies;
    const forge = client(dependencies, 'GH_TOKEN');
    await act(environment, { forge, repository: repositoryOf(environment), log, decide });
    return 0;
  });

/** The job `test`: the gate of a push on each commit that the chain merged. */
export const runTest = (dependencies: ProgramDependencies): Promise<number> =>
  afterMerge(dependencies, 'test', (environment, context) => testMerges(testedOf(environment), context));

/** The job `close-issues`: the issues of each pull request that the chain merged. */
export const runClose = (dependencies: ProgramDependencies): Promise<number> =>
  afterMerge(dependencies, 'close-issues', (environment, context) =>
    closeIssues(mergedOf(environment), context),
  );

/** The job `decide-again`: a new run of the chain when this one lost an answer, or asks for one. */
export function runAgain(dependencies: ProgramDependencies): Promise<number> {
  return program(dependencies, 'decide-again', undefined, async () => {
    const { environment, clock, wait, decide } = dependencies;
    const event = parsed(dependencies.read(needed(environment, 'GITHUB_EVENT_PATH')));
    const started = again(event, parsed(needed(environment, 'NEEDS')), {
      forge: client(dependencies, 'GH_TOKEN'),
      repository: repositoryOf(environment),
      rerun: isRerun(environment),
      clock,
      wait,
      decide,
    });
    const said = await started.catch((error: unknown) => {
      // The word for which job-retry.yml runs this job again: of a refusal, a person reads why.
      if (error instanceof LostAnswer) dependencies.stdout(SILENCE);
      throw error;
    });
    dependencies.stdout(`::notice title=Decide again::${said}`);
    return 0;
  });
}

const PROGRAMS: ReadonlyMap<unknown, (dependencies: ProgramDependencies) => Promise<number>> = new Map([
  ['resolve', runResolve],
  ['verdict', runVerdict],
  ['merge', runMerge],
  ['test', runTest],
  ['close', runClose],
  ['again', runAgain],
]);

/** What the entry needs besides: the operands of its command. */
export interface EntryDependencies extends ProgramDependencies {
  readonly operands: readonly string[];
}

/** The program the step names, as its one operand; any other operand list is refused with 2, before any read. */
export function runProgram(dependencies: EntryDependencies): Promise<number> {
  const [name, ...others] = dependencies.operands;
  const run = others.length === 0 ? PROGRAMS.get(name) : undefined;
  if (run === undefined) {
    dependencies.stderr('workflow-programs: USAGE resolve | verdict | merge | test | close | again');
    return Promise.resolve(2);
  }
  return run(dependencies);
}

/** The command that starts gh on the runner: the one on the PATH of the hosted image. */
export const GH_COMMAND: readonly [string] = ['gh'];

/** The bound of one start of gh: the read of the keys that sign, or one check. */
const RECEIPT_TIMEOUT_MS = 60_000;

/** The tables that the proved programs printed, of the commit these programs come from. No two hold a same decision. */
const TABLES = ['gate_admission', 'github_wait', 'merge_again'].map(
  (name) => new URL(`../../../rattle/tables/${name}.tsv`, import.meta.url),
);

/** The real adapters, over the process of the step; `gh` starts gh, and `fetcher` is Node's fetch on the runner. */
export function programDependencies(
  process: {
    readonly argv: readonly string[];
    readonly env: Environment;
    readonly stdout: { write(text: string): unknown };
    readonly stderr: { write(text: string): unknown };
  },
  gh: readonly [string, ...string[]] = GH_COMMAND,
  fetcher: Fetch = fetch,
): EntryDependencies {
  const decide = decisionsOf(() => TABLES.map((table) => String(readFileSync(table))).join(''));
  const forge = (token: string): Forge => new RestForge(token, fetcher, decide);
  const { GH_TOKEN = '', GITHUB_REPOSITORY = '' } = process.env;
  return {
    operands: process.argv.slice(2),
    environment: process.env,
    forge,
    verifier: new GhAttestation(gh, GITHUB_REPOSITORY, RECEIPT_TIMEOUT_MS, forge(GH_TOKEN)),
    decide,
    clock: Date.now,
    wait: (ms) => setTimeout(ms),
    read: (path) => readFileSync(path, 'utf8'),
    append: (path, text) => appendFileSync(path, text),
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
  };
}
