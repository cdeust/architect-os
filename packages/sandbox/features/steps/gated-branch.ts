// The work branch of a Step whose gates the host accepted (journal §333), for the scenarios of the admission: the
// repository of the scenario, its worktree on `step/<series>`, where the intent, the specification and the Plan are
// committed, each with the receipt the issuer records in the authority of the scenario's host, as `plan:spec` and
// `plan approve` do. The admission reads that branch through git, so it is a real repository: a copy of the one built
// once per process for these documents (gated-template.ts).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { PASS_IDENTITY } from '../../src/pass-commit.js';
import { commitStage, stageBody, stageSubject, STAGES, type Stage } from '../../src/stage-commit.js';
import { hostStageAuthority } from '../../src/stage-issuer.js';
import { stageReceiptPath } from '../../src/stage-receipts.js';
import { gitStageRepository } from '../../src/stage-repository.js';
import { writePlanApproval, type AdmissionHost } from '../../src/step-admission-issuer.js';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { gatedRepository, recordReceipts, type GatedRepository } from '../gated-template.js';
import type { SandboxWorld } from './helpers.js';
import { makeRepo, repoOf } from './runner.js';

/** The accepted intent of the fixtures. */
export const GATED_INTENT = '# Intent\n\nDeliver the verified commit.\n';

/** The documents of the gates: the intent is `GATED_INTENT` unless one is given. */
export type GatedDocuments = Readonly<Record<Exclude<Stage, 'intent'>, string>> & {
  readonly intent?: string;
};

/** What the worktree holds below the gates: `files` committed first, and the destination of a clone at that commit. */
export interface GatedBase {
  readonly files?: Readonly<Record<string, string>>;
  /** The clone's `refs/remotes/origin/main`, at the commit below the gates. */
  readonly destination?: boolean;
}

/**
 * The repository of the scenario (`repoOf`), made here: its worktree on `step/<series>` with the gates of `series`
 * committed on `documents`, above `base`. The receipts of the gates are not recorded yet: `gateReceipts` records them
 * in the authority of a host.
 */
export function gatedRepoOf(
  world: SandboxWorld,
  series: string,
  documents: GatedDocuments,
  base: GatedBase = {},
): GatedRepository {
  assert.equal(world.state['repo'], undefined, 'the repository of the scenario is made with its gates');
  const key = JSON.stringify([series, documents, base]);
  const gated = gatedRepository(key, 'aos-runner-', (root, authority) => {
    const { worktree } = makeRepo(root);
    if (base.files !== undefined) {
      for (const [path, text] of Object.entries(base.files)) {
        mkdirSync(dirname(join(worktree, path)), { recursive: true });
        writeFileSync(join(worktree, path), text);
      }
      commitAllInFixture(worktree, 'the files below the gates');
    }
    if (base.destination)
      gitInFixture(worktree, [
        'update-ref',
        'refs/remotes/origin/main',
        gitInFixture(worktree, ['rev-parse', 'HEAD']).trim(),
      ]);
    gitInFixture(worktree, ['switch', '-q', '-c', `step/${series}`]);
    const gate = { repository: gitStageRepository(() => worktree), receipts: authority };
    const texts: Record<Stage, string> = { intent: GATED_INTENT, ...documents };
    for (const stage of STAGES)
      commitStage(gate, { series, stage, bytes: Buffer.from(texts[stage]), seconds: 1_794_994_200 });
    return worktree;
  });
  repoOf(world, () => gated);
  return gated;
}

/** The receipts of the gates of `gated`, recorded in the authority of `host` (the production host's by default). */
export const gateReceipts = (gated: GatedRepository, host?: AdmissionHost): void =>
  recordReceipts(gated, hostStageAuthority(gated.worktree, host));

/**
 * What the operator accepted before an admission, in the authority of `host`: the receipts of the gates of `gated`,
 * then the approval of the Plan he typed, recorded where `plan approve` records it (journal, §172).
 */
export function acceptedOnBranch(
  gated: GatedRepository,
  host: AdmissionHost,
  approval: PlanApprovalDecision,
): void {
  gateReceipts(gated, host);
  writePlanApproval(approval, host);
}

/** The `spec.md` of the fixtures of the issuer: the specification accepted at its gate, which the manifest binds. */
export const ACCEPTED_SPECIFICATION =
  '# Specification: delivery\n\n- **FR-1**: Deliver the verified commit.\n';

/** The repository of the scenario with the gates of the series `delivery`: `ACCEPTED_SPECIFICATION`, then `plan`. */
export const gatedDeliveryOf = (world: SandboxWorld, plan: string): GatedRepository =>
  gatedRepoOf(world, 'delivery', { spec: ACCEPTED_SPECIFICATION, plan });

/**
 * What the hosts of planning recorded in the authority before admission: the approval of `plan approve` (journal, §172)
 * and the receipt of each gate of the work branch (journal §333).
 */
export const recordedBeforeAdmission = (name: string) =>
  name.startsWith('approval.') || name.startsWith('stage.');

/** A work branch `gatedDeliveryOf` made for the series `delivery`, the authority of its receipts and its `plan.md`. */
export interface GatedPlace {
  readonly worktree: string;
  readonly authority: string;
  readonly plan: string;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** The commits of the gates on the work branch, from the Plan back to the intent. */
function gateCommits(worktree: string): { plan: string; spec: string; intent: string } {
  const [plan, spec, intent] = gitInFixture(worktree, ['log', '--format=%H', '-3']).trim().split('\n');
  return { plan: plan!, spec: spec!, intent: intent! };
}

/** The receipt of the gate `commit` in the authority, as JSON, and its rewriting as a private file. */
function receiptAt(authority: string, commit: string) {
  const path = stageReceiptPath(authority, commit);
  return {
    path,
    read: () => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>,
    write(receipt: Record<string, unknown>) {
      rmSync(path, { force: true });
      writeFileSync(path, JSON.stringify(receipt) + '\n', { mode: 0o600 });
    },
  };
}

/** The commit a writer of the worktree makes under the identity of the host: the subject, body and file of a gate. */
function forgePlanGate({ worktree, plan }: GatedPlace): void {
  gitInFixture(worktree, ['reset', '-q', '--hard', 'HEAD~1']);
  writeFileSync(join(worktree, 'steps', 'delivery', 'plan.md'), plan);
  gitInFixture(worktree, ['add', '-A']);
  gitInFixture(worktree, [
    '-c',
    `user.name=${PASS_IDENTITY.name}`,
    '-c',
    `user.email=${PASS_IDENTITY.email}`,
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-q',
    '-m',
    stageSubject('plan', 'delivery'),
    '-m',
    stageBody('plan', hash(plan)),
  ]);
}

/** What a writer of the worktree or of the authority could change of the gates of a work branch (journal §333). */
export const gateTamperings: Readonly<Record<string, (place: GatedPlace) => void>> = {
  'a work branch without its gates': ({ worktree }) =>
    void gitInFixture(worktree, ['reset', '-q', '--hard', 'HEAD~3']),
  'a gate of the Plan without its receipt': ({ worktree, authority }) =>
    rmSync(receiptAt(authority, gateCommits(worktree).plan).path),
  'a commit of the host forging the gate of the Plan': forgePlanGate,
  'a receipt of the specification for another document': ({ worktree, authority }) => {
    const receipt = receiptAt(authority, gateCommits(worktree).spec);
    receipt.write({ ...receipt.read(), sha256: hash('another specification') });
  },
  'the receipts of the intent and of the specification swapped': ({ worktree, authority }) => {
    const { intent, spec } = gateCommits(worktree);
    const [first, second] = [receiptAt(authority, intent), receiptAt(authority, spec)];
    const [a, b] = [first.read(), second.read()];
    first.write(b);
    second.write(a);
  },
  'a receipt of the specification from another series': ({ worktree, authority }) => {
    const receipt = receiptAt(authority, gateCommits(worktree).spec);
    receipt.write({ ...receipt.read(), series: 'other' });
  },
  'a receipt of the intent naming the gate of the Plan': ({ worktree, authority }) => {
    const receipt = receiptAt(authority, gateCommits(worktree).intent);
    receipt.write({ ...receipt.read(), stage: 'plan' });
  },
  'a receipt of the Plan readable by the group': ({ worktree, authority }) =>
    chmodSync(receiptAt(authority, gateCommits(worktree).plan).path, 0o640),
  // Git itself fails on the history of the gates: the object of the commit of the intent is gone from the store.
  'the object of the commit of the intent lost': ({ worktree }) => {
    const { intent } = gateCommits(worktree);
    const store = resolve(worktree, gitInFixture(worktree, ['rev-parse', '--git-common-dir']).trim());
    rmSync(join(store, 'objects', intent.slice(0, 2), intent.slice(2)));
  },
};
