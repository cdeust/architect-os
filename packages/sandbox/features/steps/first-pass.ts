// The admission of a first pass by the production issuer, on a repository of a scenario, for the scenarios of the next
// pass. Those of the hosted Build take its host alone: their Plan goes through the admission of production.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as issuer from '../../src/step-admission-issuer.js';
import { parseStepFile } from '../../src/step-file.js';
import { fingerprintTree } from '../../src/tree-fingerprint.js';
import { heldSpecimens, provenProof } from './specimen-fixture.js';
import type { QualifiedEvidence } from './qualification-fixture.js';

const PKG = resolve(import.meta.dirname, '..', '..');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** What the issuer and Step share of a first pass: its intake folder, its sealed receipt and the host that issued it. */
export interface FirstPass {
  root: string;
  runtimeRoot: string;
  worktree: string;
  authority: string;
  host: issuer.AdmissionHost;
  env: NodeJS.ProcessEnv;
  folder: string;
  files: Record<string, string>;
  receipt: issuer.IssuedAdmission;
}

/** The description of a target that asks nothing beyond the Step, written under `root`. */
function plainTarget(root: string): string {
  const target = join(root, 'target.json');
  writeFileSync(
    target,
    JSON.stringify({
      description: 'Fixture delivery target.',
      repository: 'cdeust/architect-os',
      remote: 'origin',
      destination: 'main',
      workPrefix: 'deliver/',
      pullRequestTitle: 'Deliver the step ${name}',
      trialPrefix: 'sentinel/gate-1a-',
      requires: { step: { outcome: 'passed', checks: ['unit'] }, gate: 'none', ci: 'none' },
      appendOnly: [],
    }),
  );
  return target;
}

/**
 * The host of the production issuer: the launcher of this repository, held specimens in place of the committed replays,
 * and an authority under `root`, never the one of the account.
 */
export function issuingHost(
  root: string,
  own: Partial<issuer.AdmissionHost> = {},
  held = heldSpecimens(),
): issuer.AdmissionHost {
  return {
    readLauncher: (file) => readFileSync(join(PKG, file), 'utf8'),
    launcherRoot: PKG,
    specimens: () => held.sources,
    specimensCommitted: () => true,
    fingerprint: (wt) => fingerprintTree(wt),
    authority: () => join(root, 'home', '.config', 'architect-os', 'step-admission'),
    uid: () => process.getuid?.(),
    ...own,
  };
}

/**
 * The first pass `name`, admitted by the production issuer on `worktree`; its intake and the home of its host are under
 * `root`. Its target is a plain one. Its files are named in the order
 * `runStep` records their digests (`inputs` of src/step-tool.ts): the brief, the step file, then each scout. The
 * repository must hold `refs/remotes/origin/main`, the destination: the Step reads the review policy in that commit
 * (src/git-destination-tree.ts).
 */
export function issueFirstPass(
  root: string,
  worktree: string,
  name: string,
  step: Record<string, unknown>,
  responses?: QualifiedEvidence,
): FirstPass {
  const target = plainTarget(root);
  const runtimeRoot = process.env.ARCHITECT_OS_RUNTIME_ROOT!;
  assert.ok(runtimeRoot, 'test must run under ./aos');
  const env: NodeJS.ProcessEnv = process.env;

  const folder = join(root, 'intake', name);
  mkdirSync(folder, { recursive: true });
  const files: Record<string, string> = {
    'brief.md': '# Approved plan inputs\n\nDeliver the verified commit.\n',
    'step.json': `${JSON.stringify(step, null, 2)}\n`,
    ...(responses ? {} : { 'scout.history.md': 'Where is the CI-only stop enforced?\n' }),
    // The specification, a file of the bundle the manifest binds (journal, §282).
    'spec.md': '# Specification: delivery\n',
  };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
  // The document the operator approved, beside the bundle as `plan materialize` writes it, out of the manifest whose
  // digest it shows (journal, §282).
  const document = '# Operator Plan\n';
  writeFileSync(join(folder, 'plan.md'), document);

  const define = hash('reviewed Define');
  const manifest = {
    version: 1 as const,
    run_id: 'run_delivery_demo',
    step: name,
    source_sha256: {
      define,
      proposal: hash('reviewed proposal'),
      reviewed_plan: hash('reviewed Plan receipt'),
      policy: hash('policy'),
    },
    files_sha256: Object.fromEntries(Object.entries(files).map(([file, text]) => [file, hash(text)])),
  };
  const review = (drafter: string, reviewer: string) => ({
    drafter: { provider: 'openai' as const, model: drafter },
    reviewer: { provider: 'google' as const, model: reviewer },
    status: 'clear' as const,
  });
  const approval_sha256 = hash(JSON.stringify(manifest));
  const approval = {
    version: 2 as const,
    decision: 'approve' as const,
    approval_sha256,
    document_sha256: hash(document),
  };
  const plan: issuer.ApprovedPlan = {
    manifest,
    approval,
    define: { sha256: define, review: review('define-author', 'define-reviewer') },
    plan: {
      sha256: manifest.source_sha256.proposal,
      define_sha256: define,
      raw_receipt_sha256: manifest.source_sha256.reviewed_plan,
      review: review('plan-author', 'plan-reviewer'),
    },
  };
  const held = heldSpecimens();
  for (const [file, text] of responses?.files ?? []) held.files.set('evidence/' + file, text);
  const host = issuingHost(
    root,
    responses && { nativeBackend: () => 'responses', qualification: responses.qualification },
    held,
  );

  // The approval the operator typed, recorded where `plan approve` records it (journal, §172).
  issuer.writePlanApproval(approval, host);
  const issued = issuer.issueStepAdmission(
    {
      plan,
      specimens: responses
        ? issuer.proveStepSpecimens({ plan, folder, worktree, target }, host)
        : provenProof(parseStepFile(step), held.specimens()),
      folder,
      worktree,
      target,
    },
    host,
  );
  // What the folder holds, as Step reads it: the bundle and the approved document beside it.
  return {
    root,
    runtimeRoot,
    worktree,
    authority: host.authority(),
    host,
    env,
    folder,
    files: { ...files, 'plan.md': document },
    receipt: issued,
  };
}
