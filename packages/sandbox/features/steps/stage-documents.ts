import assert from 'node:assert/strict';
import { InMemoryStageReceipts, InMemoryStageRepository } from '../../src/in-memory-stage-repository.js';
import { commitStage, STAGES, type Stage } from '../../src/stage-commit.js';
import { repositoryGates, stagedPublication } from '../../src/stage-documents.js';
import type { StepsFolder } from '../../src/steps-folder.js';
import { Given, Then, When, stored, type SandboxWorld } from './helpers.js';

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
  world.state['staging'] = { repository, receipts, folders: new Map() } satisfies Staging;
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

Given('the repository of the gates fails when it is read', function () {
  staging(this).failing = true;
});

When(
  'the pass {string} of the branch {string} is staged with {string} and {string}',
  function (name: string, branch: string, spec: string, plan: string) {
    const s = staging(this);
    const steps: StepsFolder = {
      prepare: () => assert.fail('the staging prepares nothing'),
      exists: () => assert.fail('the staging reads the folder by its names'),
      held: (folder) => s.folders.get(folder),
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
      s.kept = stagedPublication(steps, gates, pass, (message) => {
        s.refusal = message;
        throw new Error('refused');
      });
    } catch (error) {
      if (s.refusal === undefined) s.failure = (error as Error).message;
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
