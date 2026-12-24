// The composition root of the programs of the merge chain (docs/design/journal/407.md): the one place that builds
// objects. `cli.ts` hands it the process. The workflow runs `cli.ts` with plain Node from the checkout of the trusted
// commit, before any install: nothing on this path imports more than Node's built-ins and the modules of this tool
// (`#workflow-programs/*`, package.json `imports`).
import { appendFileSync, readFileSync } from 'node:fs';
import { type Environment, needed, repositoryOf } from '#workflow-programs/application/environment.js';
import { MERGE_WAITING, merge } from '#workflow-programs/application/merge.js';
import { RESOLVE_WAITING, resolve } from '#workflow-programs/application/resolve.js';
import { VERDICT_WAITING, post } from '#workflow-programs/application/verdict.js';
import { get, isRecord, show } from '#workflow-programs/domain/json.js';
import type { AttestationVerifier, Decide, Forge } from '#workflow-programs/domain/ports.js';
import { RECEIPT_POLICY, type ReceiptPolicy } from '#workflow-programs/domain/receipt.js';
import { ShapeError, demand, isWait, said } from '#workflow-programs/domain/refusal.js';
import { decisionsOf } from '#workflow-programs/infrastructure/decision-table.js';
import { GhAttestation } from '#workflow-programs/infrastructure/gh-attestation.js';
import { type Fetch, RestForge } from '#workflow-programs/infrastructure/rest-forge.js';

export interface ProgramDependencies {
  readonly environment: Environment;
  /** The client of GitHub with one token. */
  readonly forge: (token: string) => Forge;
  readonly verifier: AttestationVerifier;
  /** The decisions that `rattle/gate_admission` proves. */
  readonly decide: Decide;
  /** The text of a file of the runner: the event. */
  readonly read: (path: string) => string;
  /** Appends to a file of the runner: the outputs of the step. */
  readonly append: (path: string, text: string) => void;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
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

/** Runs a program: 0 when it acted or waits (a wait writes no output), 1 when it fails, its words on stderr. */
async function program(
  dependencies: ProgramDependencies,
  prefix: string,
  waiting: readonly string[],
  title: string,
  body: () => Promise<number>,
): Promise<number> {
  try {
    return await body();
  } catch (error) {
    if (isWait(error, waiting)) {
      dependencies.stdout(`::notice title=${title}::${said(error)}`);
      return 0;
    }
    dependencies.stderr(`${prefix}: ${said(error)}`);
    return 1;
  }
}

/** The job `resolve`: the decision on the pull request of the run that woke it; what holds the merge is a notice. */
export function runResolve(dependencies: ProgramDependencies): Promise<number> {
  return program(dependencies, 'post-merge', RESOLVE_WAITING, 'Merge not made', async () => {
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
    });
    write(dependencies, decision);
    dependencies.stdout(
      decision['decision'] === 'block' || decision['merge'] === 'false'
        ? `::notice title=Merge not made::${String(decision['reason'])}`
        : `PR #${String(decision['pr_number'])}: ${String(decision['reason'])}; head ${String(decision['head_sha'])}`,
    );
    return 0;
  });
}

/** The job `verdict`: the check run of the decision, posted with the token of the App. */
export function runVerdict(dependencies: ProgramDependencies): Promise<number> {
  return program(dependencies, 'verdict', VERDICT_WAITING, 'Check not posted', async () => {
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
    dependencies.stderr(`verdict: the failure is posted, but its read failed: ${said(unread)}`);
    return 1;
  });
}

/** The job `merge`: the merge, its head pinned, an already merged pull request passed on, or a decision to take again. */
export function runMerge(dependencies: ProgramDependencies): Promise<number> {
  return program(dependencies, 'merge', MERGE_WAITING, 'Merge not made', async () => {
    const forge = client(dependencies, 'GH_TOKEN');
    const result = await merge(dependencies.environment, forge, dependencies.decide);
    write(dependencies, result);
    dependencies.stdout(
      result['again'] === 'true'
        ? `::notice title=Merge not made::${String(result['reason'])}`
        : `PR #${String(result['pr_number'])}: ${String(result['reason'])}; SHA ${String(result['tested_sha'])}`,
    );
    return 0;
  });
}

const PROGRAMS: ReadonlyMap<unknown, (dependencies: ProgramDependencies) => Promise<number>> = new Map([
  ['resolve', runResolve],
  ['verdict', runVerdict],
  ['merge', runMerge],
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
    dependencies.stderr('workflow-programs: USAGE resolve | verdict | merge');
    return Promise.resolve(2);
  }
  return run(dependencies);
}

/** The command that starts gh on the runner: the one on the PATH of the hosted image. */
export const GH_COMMAND: readonly [string] = ['gh'];

/** One bound of a verification of a receipt: one read of the attestations of the repository and one check. */
const RECEIPT_TIMEOUT_MS = 60_000;

/** The table that the proved program printed, of the commit these programs come from. */
const DECISIONS = new URL('../../../rattle/tables/gate_admission.tsv', import.meta.url);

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
  return {
    operands: process.argv.slice(2),
    environment: process.env,
    forge: (token) => new RestForge(token, fetcher),
    verifier: new GhAttestation(gh, process.env['GITHUB_REPOSITORY'] ?? '', RECEIPT_TIMEOUT_MS),
    decide: decisionsOf(() => readFileSync(DECISIONS, 'utf8')),
    read: (path) => readFileSync(path, 'utf8'),
    append: (path, text) => appendFileSync(path, text),
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
  };
}
