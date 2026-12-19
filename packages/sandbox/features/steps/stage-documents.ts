import assert from 'node:assert/strict';
import { InMemoryStageReceipts, InMemoryStageRepository } from '../../src/in-memory-stage-repository.js';
import { commitStage, STAGES, type Stage } from '../../src/stage-commit.js';
import { repositoryGates, stagedPublication } from '../../src/stage-documents.js';
import { NotAFolder, type StepsFolder } from '../../src/steps-folder.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

/** The refusal of the caller of the staging. */
class Refused extends Error {}

const DOCUMENTS: Record<string, string> = {
  'the spec.md': '# Specification: demo\n\n- **FR-1**: Keep the order.\n',
  'another spec.md': '# Specification: demo\n\n- **FR-1**: Sort.\n',
  'the plan.md': '# Plan: demo\n\n- Plan fingerprint (SHA-256): `' + 'a'.repeat(64) + '`\n',
  'another plan.md': '# Plan: demo\n\n- Plan fingerprint (SHA-256): `' + 'b'.repeat(64) + '`\n',
};

interface Staging {
  repository: InMemoryStageRepository;
  receipts: InMemoryStageReceipts;
  folders: Map<string, readonly string[]>;
  /** The names under steps/ that are a file, not a folder. */
  files: Set<string>;
  unreadable?: Error;
  failing?: boolean;
  kept?: ReadonlySet<string>;
  refusal?: string;
  failure?: string;
}

const staging = (world: SandboxWorld) => stored<Staging>(world, 'staging');

function commitGates(
  world: SandboxWorld,
  series: string,
  gates: readonly Stage[],
  texts: Record<Stage, string>,
) {
  const repository = new InMemoryStageRepository(`step/${series}`, { 'README.md': 'target\n' });
  const receipts = new InMemoryStageReceipts();
  for (const stage of gates)
    commitStage(
      { repository, receipts },
      { series, stage, bytes: Buffer.from(texts[stage]), seconds: 1_794_994_200 },
    );
  world.state['staging'] = { repository, receipts, folders: new Map(), files: new Set() } satisfies Staging;
}

Given(
  'the gates of the series {string} committed with {string} and {string}',
  function (series: string, spec: string, plan: string) {
    commitGates(this, series, STAGES, {
      intent: 'Keep the order.\n',
      spec: DOCUMENTS[spec]!,
      plan: DOCUMENTS[plan]!,
    });
  },
);

Given('the gates {string} of the series {string} committed', function (gates: string, series: string) {
  const stages = gates === 'none' ? [] : (gates.split(', ') as Stage[]);
  commitGates(this, series, stages, {
    intent: 'Keep the order.\n',
    spec: DOCUMENTS['the spec.md']!,
    plan: DOCUMENTS['the plan.md']!,
  });
});

Given('the folder {string} holding {string}', function (folder: string, files: string) {
  if (folder === 'none') return;
  staging(this).folders.set(folder.slice('steps/'.length), files === '' ? [] : files.split(', '));
});

Given('a file in place of the folder {string}', function (folder: string) {
  staging(this).files.add(folder.slice('steps/'.length));
});

Given('the folder steps\\/ fails when it is read', function () {
  staging(this).unreadable = new Error('steps/ is unreadable');
});

Given('the repository of the gates fails when it is read', function () {
  staging(this).failing = true;
});

When(
  'the pass {string} of the branch {string} is staged with {string} and {string}',
  function (name: string, branch: string, spec: string, plan: string) {
    const s = staging(this);
    const steps: StepsFolder = {
      prepare: () => assert.fail('the staging prepares nothing'),
      held: (folder) => {
        if (s.unreadable !== undefined) throw s.unreadable;
        if (s.files.has(folder)) throw new NotAFolder(`steps/${folder} n'est pas un dossier ordinaire`);
        return s.folders.get(folder);
      },
      publish: () => assert.fail('the staging publishes nothing'),
    };
    const inputs: Record<string, string> = { 'brief.md': 'Build.\n' };
    if (spec !== 'none') inputs['spec.md'] = DOCUMENTS[spec]!;
    if (plan !== 'none') inputs['plan.md'] = DOCUMENTS[plan]!;
    const gates = repositoryGates(() => {
      if (s.failing) throw new Error('the repository is unreadable');
      return { repository: s.repository, receipts: s.receipts };
    });
    const pass = { name, branch, commit: s.repository.head().commit, inputs };
    try {
      s.kept = stagedPublication(steps, gates, pass, Refused);
    } catch (error) {
      if (error instanceof Refused) s.refusal = error.message;
      else s.failure = (error as Error).message;
    }
  },
);

Then('the pass is staged, its publication leaving out {string}', function (kept: string) {
  const s = staging(this);
  assert.equal(s.refusal, undefined);
  assert.equal(s.failure, undefined);
  assert.deepEqual([...(s.kept ?? [])], kept === '' ? [] : kept.split(', '));
});

Then('the staging of the pass is refused with {string}', function (refusal: string) {
  const s = staging(this);
  assert.equal(s.refusal, refusal);
  assert.equal(s.kept, undefined);
});

Then('the staging fails with {string}', function (message: string) {
  const s = staging(this);
  assert.equal(s.refusal, undefined);
  assert.equal(s.failure, message);
});
