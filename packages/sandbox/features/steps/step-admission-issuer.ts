import { codexModels } from '@architect-os/contracts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { mock } from 'node:test';
import { PassThrough } from 'node:stream';
import {
  issueSpecimenAdmission,
  issueStepAdmission,
  preflightStepPolicy,
  productionAdmissionHost,
  proveStepSpecimens,
  writePlanApproval,
  type AdmissionHost,
  type AdmissionRequest,
  type ApprovedPlan,
  type IssuedAdmission,
} from '../../src/step-admission-issuer.js';
import type { PlanApprovalDecision } from '@architect-os/contracts';
import {
  readStepAdmission,
  parseSealedStepAdmission,
  requireSpecimenAdmission,
  requireStepAdmission,
  stepAdmissionAuthority,
  type StepAdmissionSubject,
} from '../../src/step-admission.js';
import {
  committedSpecimenSources,
  launcherFilesOf,
  specimenDependencies,
  specimensCommitted,
} from '../../src/specimen-tool.js';
import { parseStepFile } from '../../src/step-file.js';
import { nativeSpecimenBinding } from '../../src/native-specimen-evidence.js';
import { boundTargetSkills } from '../../src/git-destination-tree.js';
import { readPlanningPolicy } from '../../src/planning-target.js';
import { launcherFiles } from '../../src/step-tool.js';
import { fingerprintTree } from '../../src/tree-fingerprint.js';
import { commitAllInFixture, gitInFixture } from '../git-fixture.js';
import { heldSpecimens, provenProof, type HeldSpecimens } from './specimen-fixture.js';
import {
  Given,
  PKG,
  Then,
  When,
  caseVariant,
  foldsCase,
  launcherUnderFile,
  stored,
  type SandboxWorld,
} from './helpers.js';
import { repoOf } from './runner.js';

const [ASTRA, SOL] = codexModels;

/** The `plan.md` of the fixture: the digest its approval binds. */
const APPROVED_DOCUMENT = '# Plan: delivery\n';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

interface Issuance {
  root: string;
  repo: string;
  worktree: string;
  authority: string;
  request: AdmissionRequest & { plan: ApprovedPlan; specimens: unknown };
  host: AdmissionHost;
  /** The specimens of the launcher, held for the models of the Step. */
  held: HeldSpecimens;
  issued?: IssuedAdmission;
  /** The proof of specimens the issuer gave to read, and what reading it asked of the host beyond its reads. */
  proof?: ReturnType<typeof proveStepSpecimens>;
  asked?: string[];
  refusal?: string;
  restore: (() => void)[];
  /** A failed cleanup may leave a temporary name, never the final one. */
  temporaryMayRemain?: boolean;
}
const issuance = (world: SandboxWorld) => stored<Issuance>(world, 'issuance');

const mutable = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

Given('an approved Step folder for a clean linked worktree with measured specimens', function () {
  const { root: repoRoot, worktree } = repoOf(this);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-admit-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'intake', 'delivery');
  mkdirSync(folder, { recursive: true });
  const step = {
    build: { model: 'claude-sonnet-5-6', effort: 'medium', limitSeconds: 600 },
    scouts: [{ name: 'history', model: 'claude-sonnet-5-6', effort: 'low', limitSeconds: 300 }],
    reviews: [{ name: 'quality', model: 'claude-opus-5-6', effort: 'high', limitSeconds: 900 }],
    acceptance: ['AC-001'],
  };
  const files: Record<string, string> = {
    'brief.md': '# Approved plan inputs\n\nDeliver the verified commit.\n',
    'scout.history.md': 'Where is the CI-only stop enforced?\n',
    'step.json': JSON.stringify(step, null, 2) + '\n',
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  // The document the operator approved, outside the manifest and bound by the approval (journal, §282).
  writeFileSync(join(folder, 'plan.md'), APPROVED_DOCUMENT);
  const define = hash('reviewed Define');
  const manifest = {
    version: 1 as const,
    run_id: 'run_delivery_demo',
    step: 'delivery',
    source_sha256: {
      define,
      proposal: hash('reviewed proposal'),
      reviewed_plan: hash('reviewed Plan receipt'),
      policy: hash('policy'),
    },
    files_sha256: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hash(text)])),
  };
  const review = (drafter: string, reviewer: string) => ({
    drafter: { provider: 'openai' as const, model: drafter },
    reviewer: { provider: 'google' as const, model: reviewer },
    status: 'clear' as const,
  });
  const plan: ApprovedPlan = {
    manifest,
    approval: {
      version: 2,
      decision: 'approve',
      approval_sha256: hash(JSON.stringify(manifest)),
      document_sha256: hash(APPROVED_DOCUMENT),
    },
    define: { sha256: define, review: review('define-author', 'define-reviewer') },
    plan: {
      sha256: manifest.source_sha256.proposal,
      define_sha256: define,
      raw_receipt_sha256: manifest.source_sha256.reviewed_plan,
      review: review('plan-author', 'plan-reviewer'),
    },
  };
  const readLauncher = (file: string) => readFileSync(join(PKG, file), 'utf8');
  const authority = join(root, 'home', '.config', 'architect-os', 'step-admission');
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
      requires: {
        step: { outcome: 'passed', checks: 'none' },
        gate: 'none',
        ci: 'none',
      },
      appendOnly: [],
    }),
  );
  const held = heldSpecimens();
  this.state['issuance'] = {
    root,
    repo: join(repoRoot, 'repo'),
    worktree,
    authority,
    request: {
      plan,
      specimens: provenProof(parseStepFile(step), held.specimens()),
      folder,
      worktree,
      target,
    },
    host: {
      readLauncher,
      launcherRoot: PKG,
      // Read when the issuer asks, from the held specimens of the issuance as a change left them.
      specimens: () => (this.state['issuance'] as Issuance).held.sources,
      specimensCommitted: () => true,
      fingerprint: (path) => fingerprintTree(path),
      authority: () => authority,
      uid: () => process.getuid!(),
    },
    held,
    restore: [],
  } satisfies Issuance;
  record(this.state['issuance'] as Issuance);
});

/**
 * The approval of the Plan of the issuance, recorded in `authority` (that of the fixture by default) as `plan approve`
 * records it (journal, §172), through the one writer of the authority directory; recorded once.
 */
function record(item: Issuance, authority = item.authority): void {
  try {
    writePlanApproval(item.request.plan.approval as PlanApprovalDecision, {
      ...item.host,
      authority: () => authority,
      uid: () => process.getuid!(),
    });
  } catch (error) {
    if ((error as Error).message !== 'ADMIT_APPROVAL_EXISTS') throw error;
  }
}

type Specimen = ReturnType<typeof provenProof>[number];

/** The step file of the folder, changed by `edit`, approved again. */
function restep(item: Issuance, edit: (step: Record<string, any>) => void) {
  const path = join(item.request.folder, 'step.json');
  const step = JSON.parse(readFileSync(path, 'utf8'));
  edit(step);
  const text = JSON.stringify(step, null, 2) + '\n';
  writeFileSync(path, text);
  reapprove(item, { 'step.json': hash(text) });
  return parseStepFile(step);
}

/** The held specimens rewritten by `edit`, as JSON, and nothing else. */
function rewrite(item: Issuance, name: string, edit: (value: any) => unknown) {
  const value = JSON.parse(item.held.files.get(name)!);
  edit(value);
  item.held.files.set(name, JSON.stringify(value));
}

/** The results file of the held specimens, each record changed by `edit`. */
function rewriteRecords(item: Issuance, edit: (record: Record<string, any>) => Record<string, any>) {
  const [header, ...records] = item.held.files.get('results.jsonl')!.trimEnd().split('\n');
  item.held.files.set(
    'results.jsonl',
    [header, ...records.map((line) => JSON.stringify(edit(JSON.parse(line))))].join('\n') + '\n',
  );
}

/** The manifest with these file digests, in this order, and the approval of that manifest. */
function reapprove(item: Issuance, files: Record<string, string>, order?: readonly string[]) {
  const manifest = item.request.plan.manifest as { files_sha256: Record<string, string> };
  const merged = { ...manifest.files_sha256, ...files };
  manifest.files_sha256 = Object.fromEntries(
    (order ?? Object.keys(merged)).map((name) => [name, merged[name]!]),
  );
  Object.assign(item.request.plan.approval, {
    approval_sha256: hash(JSON.stringify(item.request.plan.manifest)),
  });
  record(item);
}

Given('the Plan was approved with grounding for {string}', function (binding: string) {
  const item = issuance(this);
  const { plan, target } = item.request;
  const { commit, tree } = fingerprintTree(item.worktree);
  const bytes = readFileSync(target, 'utf8');
  const grounding = {
    commit,
    tree,
    target_sha256: hash(bytes),
    define_grounding_sha256: hash('verified Define grounding'),
  };
  if (binding === 'another commit') grounding.commit = 'f'.repeat(commit.length);
  else if (binding === 'another tree') grounding.tree = 'f'.repeat(tree.length);
  else if (binding === 'different target bytes') writeFileSync(target, bytes + '\n');
  else assert.equal(binding, 'this worktree and target');
  Object.assign(plan, { grounding });
  Object.assign(plan.manifest.source_sha256, { policy: hash(JSON.stringify({ grounding })) });
  reapprove(item, {});
});

/** The Step plays one `lint` check; the target requires it by its declaration, changed by `change`. */
function declareTargetCheck(
  item: Issuance,
  change: Partial<{ command: string[]; limitSeconds: number }>,
  mapped = false,
) {
  const lint = { name: 'lint', command: ['npm', 'run', 'lint'], limitSeconds: 60 };
  const stepPath = join(item.request.folder, 'step.json');
  const step = JSON.parse(readFileSync(stepPath, 'utf8'));
  step.checks = [lint];
  if (mapped) step.acceptanceChecks = [{ id: 'AC-001', check: 'lint' }];
  const text = JSON.stringify(step, null, 2) + '\n';
  writeFileSync(stepPath, text);
  reapprove(item, { 'step.json': hash(text) });
  const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
  raw.requires.step.checks = [{ ...lint, ...change }];
  writeFileSync(item.request.target, JSON.stringify(raw));
}

function mappedCheck(item: Issuance, nameOnly: boolean) {
  declareTargetCheck(item, {}, true);
  if (nameOnly) {
    const target = JSON.parse(readFileSync(item.request.target, 'utf8'));
    target.requires.step.checks = ['lint'];
    writeFileSync(item.request.target, JSON.stringify(target));
  }
}
const variants: Record<string, (item: Issuance) => void> = {
  "reviews by their drafters' provider": (item) => {
    for (const { review } of [item.request.plan.define, item.request.plan.plan])
      Object.assign(review.reviewer, { provider: review.drafter.provider });
  },
  'a brief that begins with a byte order mark': (item) => {
    const text = '\uFEFF# Approved plan inputs\n\nDeliver the verified commit.\n';
    writeFileSync(join(item.request.folder, 'brief.md'), text);
    reapprove(item, { 'brief.md': hash(text) });
  },
  'file digests listed in reverse order': (item) =>
    reapprove(item, {}, ['step.json', 'scout.history.md', 'brief.md']),
  'an operator proof with its roles in another order': (item) =>
    (item.request.specimens as Specimen[]).reverse(),
  'an operator proof with its keys in another order': (item) => {
    const reorder = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reorder)
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(
              Object.keys(value)
                .reverse()
                .map((key) => [key, reorder((value as Record<string, unknown>)[key])]),
            )
          : value;
    item.request.specimens = reorder(item.request.specimens);
  },
  'a Step that invents fresh inputs': (item) => {
    const step = restep(
      item,
      (step) =>
        (step['freshInputs'] = {
          enabled: true,
          count: 2,
          model: 'claude-sonnet-5-6',
          effort: 'medium',
          limitSeconds: 600,
          runner: { command: ['npx', 'cucumber-js'], limitSeconds: 60 },
          runnerFiles: ['cucumber.mjs'],
        }),
    );
    item.request.specimens = provenProof(step, item.held.specimens());
    assert.ok((item.request.specimens as Specimen[]).some(({ role }) => role === 'fresh'));
  },
  'an owed build specimen for another model beside the held one': (item) =>
    rewrite(item, 'specimens.json', (file) => {
      const build = file.specimens.find((specimen: { id: string }) => specimen.id === 'build-anchor');
      file.specimens.push({ ...build, id: 'build-other', models: ['claude-haiku-5'] });
    }),
};

Given('the approved folder is varied by {string}', function (variant: string) {
  const item = issuance(this);
  item.request = mutable(item.request);
  variants[variant]!(item);
});

type FileCall = (...args: unknown[]) => unknown;

/** Whether `file`, a path or an open descriptor, is a file of the authority. */
function ofAuthority(item: Issuance, file: unknown): boolean {
  if (typeof file === 'string') return realpathSync(dirname(file)) === realpathSync(item.authority);
  const { dev, ino } = fs.fstatSync(file as number);
  return readdirSync(item.authority).some((name) => {
    const entry = lstatSync(join(item.authority, name));
    return entry.dev === dev && entry.ino === ino;
  });
}

/**
 * Replaces `fs[method]` for the files of the authority, until the issuance ends. The other files keep the real one: the
 * input the host gives to git is a file as well (journal, §417).
 */
function inAuthority(
  item: Issuance,
  method: 'writeSync' | 'unlinkSync' | 'linkSync',
  replace: (real: FileCall) => FileCall,
): void {
  const real = fs[method] as FileCall;
  const replacement = replace(real);
  const replaced = mock.method(fs, method, (...args: unknown[]) =>
    (ofAuthority(item, args[0]) ? replacement : real)(...args),
  );
  syncBuiltinESMExports();
  item.restore.push(() => {
    replaced.mock.restore();
    syncBuiltinESMExports();
  });
}

/** Makes `fs[method]` fail with `code` in the authority, for its first `times` calls there (all of them by default). */
function failing(
  item: Issuance,
  method: 'writeSync' | 'unlinkSync' | 'linkSync',
  code: string,
  times = Infinity,
) {
  let calls = 0;
  inAuthority(item, method, (real) => (...args) => {
    if (calls++ < times) throw Object.assign(new Error(code), { code });
    return real(...args);
  });
}

/** The build role of the Step runs this model, which the build specimen also names, beside its held one. */
function buildOn(item: Issuance, model: string) {
  const step = restep(item, (step) => (step['build']['model'] = model));
  rewrite(item, 'specimens.json', (file) => {
    const build = file.specimens.find((specimen: { id: string }) => specimen.id === 'build-anchor');
    build.models = ['claude-sonnet-5-6', model];
  });
  item.request.specimens = provenProof(step, item.held.specimens());
}

const changes: Record<string, (item: Issuance) => void> = {
  'no specimens': (item) => (item.request.specimens = undefined),
  'a forged results line': (item) =>
    rewriteRecords(item, (record) =>
      record['specimen'] === 'scout-anchor' && record['run'] === 'rHeld02'
        ? { ...record, costUsd: 0.25 }
        : record,
    ),
  'evidence with one changed byte': (item) => {
    const name = 'evidence/rHeld02.build-anchor.claude-sonnet-5-6.json';
    item.held.files.set(name, item.held.files.get(name)!.replace('"exitCode":0', '"exitCode":1'));
  },
  'an unreadable results file': (item) => item.held.files.delete('results.jsonl'),
  // A launcher checkout that lacks a file of the repository a specimen binds (the CI review's REVIEW.md): the proof
  // cannot be derived, and is refused by name rather than read from fewer specimens (journal §223).
  'a launcher without the policy a CI review specimen binds': (item) => {
    const read = item.host.readLauncher;
    Object.assign(item.host, {
      readLauncher: (file: string) => {
        if (file === '../../REVIEW.md') throw new Error('ENOENT');
        return read(file);
      },
    });
  },
  'a stale prompt hash': (item) => {
    const read = item.host.readLauncher;
    Object.assign(item.host, {
      readLauncher: (file: string) => (file === 'prompts/build.md' ? read(file) + ' ' : read(file)),
    });
  },
  'a replay line relabelled for the model of the build role': (item) => {
    buildOn(item, 'claude-opus-5-6');
    rewriteRecords(item, (record) =>
      record['specimen'] === 'build-anchor' ? { ...record, model: 'claude-opus-5-6' } : record,
    );
    for (const run of ['rHeld01', 'rHeld02', 'rHeld03']) {
      const from = `evidence/${run}.build-anchor.claude-sonnet-5-6.json`;
      item.held.files.set(`evidence/${run}.build-anchor.claude-opus-5-6.json`, item.held.files.get(from)!);
      item.held.files.delete(from);
    }
  },
  'replays held only for another model than the build role': (item) => buildOn(item, 'claude-opus-5-6'),
  'an owed build specimen for the build model beside the held one': (item) =>
    rewrite(item, 'specimens.json', (file) => {
      const build = file.specimens.find((specimen: { id: string }) => specimen.id === 'build-anchor');
      file.specimens.push({ ...build, id: 'build-other' });
    }),
  // The proof the operator declares stays the one of the held model: the derivation refuses first.
  // Beside the held one, a retired build specimen: it neither proves nor blocks the role (journal §223).
  'a retired build specimen beside the held one': (item) =>
    Object.assign(item, {
      held: heldSpecimens({}, (file) => {
        const build = file.specimens.find((specimen) => specimen['id'] === 'build-anchor')!;
        file.specimens.push({
          ...build,
          id: 'build-retired',
          retired: 'journal §223: retired in this scenario',
        });
      }),
    }),
  // Held, then retired: a specimen that measured a dropped claim proves the role no more (journal §223).
  'a held build specimen retired': (item) =>
    Object.assign(item, {
      held: heldSpecimens({}, (file) => {
        file.specimens.find((specimen) => specimen['id'] === 'build-anchor')!['retired'] =
          'journal §223: retired in this scenario';
      }),
    }),
  'a build model no specimen names': (item) =>
    void restep(item, (step) => (step['build']['model'] = 'claude-haiku-5')),
  'a review by dimension': (item) => {
    restep(item, (step) => (step['reviews'][0]['dimension'] = 'security'));
  },
  'an OpenAI build': (item) => {
    restep(
      item,
      (step) => (step['build'] = { provider: 'openai', model: SOL, effort: 'medium', limitSeconds: 600 }),
    );
  },
  'an OpenAI build whose model a held build specimen names': (item) => {
    // Held for the Codex model too: only the provider of the route tells that no Claude Code replay proves it.
    Object.assign(item, { held: heldSpecimens({ 'build-anchor': ['claude-sonnet-5-6', SOL] }) });
    restep(
      item,
      (step) => (step['build'] = { provider: 'openai', model: SOL, effort: 'medium', limitSeconds: 600 }),
    );
  },
  'uncommitted specimens': (item) => Object.assign(item.host, { specimensCommitted: () => false }),
  // Held anew with one specimen more for the build model: the launcher still proves the role, by two cases.
  'a second build specimen held for the build model': (item) =>
    Object.assign(item, {
      held: heldSpecimens({}, (file) => {
        const build = file.specimens.find((specimen) => specimen['id'] === 'build-anchor')!;
        file.specimens.push({ ...build, id: 'build-other' });
      }),
    }),
  'a held review specimen without criteria': (item) => {
    // Held anew on the hashes of the specimen without criteria.
    const regenerated = heldSpecimens({}, (file) => {
      const review = file.specimens.find((specimen) => specimen['id'] === 'review-anchor')!;
      delete review['acceptance'];
      delete review['expected']['criteria'];
    });
    Object.assign(item, { held: regenerated });
  },
  nothing: () => undefined,
  'a build specimen with a change': (item) =>
    rewrite(item, 'specimens.json', (file) => {
      file.specimens.find((specimen: { id: string }) => specimen.id === 'build-anchor').patch =
        'review-anchor/change.patch';
    }),
  'an unreadable specimens file': (item) => item.held.files.delete('specimens.json'),
  'a specimens file refused by its schema': (item) =>
    rewrite(item, 'specimens.json', (file) => (file.specimens[0].tool = 'other.json')),
  'a missing brief of the build specimen': (item) =>
    rewrite(item, 'specimens.json', (file) => {
      file.specimens.find((specimen: { id: string }) => specimen.id === 'build-anchor').brief =
        'build-anchor/absent.md';
    }),
  'a missing change of the build specimen': (item) =>
    rewrite(item, 'specimens.json', (file) => {
      file.specimens.find((specimen: { id: string }) => specimen.id === 'build-anchor').patch =
        'build-anchor/absent.patch';
    }),
  'specimens the commit does not give as files': (item) =>
    Object.assign(item.host, {
      specimens: () => {
        throw new Error('specimens: results.jsonl is not a file admission reads');
      },
    }),
  'a missing build prompt': (item) => {
    const read = item.host.readLauncher;
    Object.assign(item.host, {
      readLauncher: (file: string) => {
        if (file === 'prompts/build.md') throw new Error('missing launcher file');
        return read(file);
      },
    });
  },
  'an authority inside the launcher checkout': (item) => {
    // Refused before it is made; a mutant that let it through would leave it in the checkout, removed here.
    const inside = join(PKG, '..', '..', `.authority-${process.pid}`);
    item.restore.push(() => rmSync(inside, { recursive: true, force: true }));
    Object.assign(item.host, { authority: () => inside });
  },
  'a duplicated role in place of another': (item) => {
    const specimens = item.request.specimens as Specimen[];
    specimens[1] = mutable(specimens[0]!);
  },
  'an empty specimen list': (item) => (item.request.specimens = []),
  'a missing build specimen': (item) =>
    (item.request.specimens = (item.request.specimens as Specimen[]).filter(({ role }) => role !== 'build')),
  'an extra specimen': (item) => {
    const specimens = item.request.specimens as Specimen[];
    specimens.push({ ...mutable(specimens[0]!), role: 'scout:other' });
  },
  'a specimen for another prompt': (item) =>
    ((item.request.specimens as Specimen[])[0]!.prompt_sha256 = hash('another prompt')),
  'a specimen for another model': (item) =>
    ((item.request.specimens as Specimen[])[0]!.model.model = 'claude-haiku-5'),
  'a specimen for another provider': (item) =>
    ((item.request.specimens as Specimen[])[0]!.model.provider = 'openai'),
  'a failed replay': (item) =>
    ((item.request.specimens as Specimen[])[0]!.results[0]!.observed = { verdict: 'refuse', findings: [] }),
  'a review specimen without criteria': (item) => {
    const review = (item.request.specimens as Specimen[]).find(({ role }) => role === 'review:quality')!;
    const plain = { id: 'plain', input_sha256: hash('plain'), expected: { verdict: 'pass', findings: [] } };
    review.cases_sha256 = hash(JSON.stringify([plain]));
    review.results = [{ ...plain, observed: plain.expected }] as unknown as typeof review.results;
  },
  'a folder of another name': (item) => {
    const other = join(dirname(item.request.folder), 'other');
    fs.renameSync(item.request.folder, other);
    Object.assign(item.request, { folder: other });
  },
  'a Step name Step refuses': (item) => {
    const named = join(dirname(item.request.folder), 'Delivery-');
    fs.renameSync(item.request.folder, named);
    Object.assign(item.request, { folder: named });
    Object.assign(item.request.plan.manifest, { step: 'Delivery-' });
  },
  'a relative folder': (item) => Object.assign(item.request, { folder: 'intake/delivery' }),
  'a changed brief': (item) => writeFileSync(join(item.request.folder, 'brief.md'), 'Another task.\n'),
  'a changed plan document': (item) =>
    writeFileSync(join(item.request.folder, 'plan.md'), '# Plan: delivery\n\nAnother objective.\n'),
  'a missing plan document': (item) => rmSync(join(item.request.folder, 'plan.md')),
  'a missing brief': (item) => rmSync(join(item.request.folder, 'brief.md')),
  'a brief that is a directory': (item) => {
    rmSync(join(item.request.folder, 'brief.md'));
    mkdirSync(join(item.request.folder, 'brief.md'));
  },
  'a brief that is a named pipe': (item) => {
    rmSync(join(item.request.folder, 'brief.md'));
    execFileSync('mkfifo', [join(item.request.folder, 'brief.md')]);
  },
  'a brief that is not UTF-8': (item) => {
    // Approved as a lossy decoder would read it: only the refusal of ill-formed UTF-8 keeps it out.
    const bytes = Buffer.from([0x23, 0xff, 0x0a]);
    writeFileSync(join(item.request.folder, 'brief.md'), bytes);
    reapprove(item, { 'brief.md': hash(new TextDecoder('utf-8').decode(bytes)) });
  },
  'a missing step file': (item) => rmSync(join(item.request.folder, 'step.json')),
  'a step file refused by its schema': (item) =>
    writeFileSync(join(item.request.folder, 'step.json'), JSON.stringify({ build: {} })),
  'a missing scout question': (item) => rmSync(join(item.request.folder, 'scout.history.md')),
  'an approved file the folder lacks': (item) => {
    const manifest = item.request.plan.manifest as { files_sha256: Record<string, string> };
    manifest.files_sha256 = { ...manifest.files_sha256, 'scout.other.md': hash('other') };
  },
  'a folder file the manifest omits': (item) => {
    const manifest = item.request.plan.manifest as { files_sha256: Record<string, string> };
    const { 'scout.history.md': _omitted, ...others } = manifest.files_sha256;
    manifest.files_sha256 = others;
  },
  'the main checkout': (item) => Object.assign(item.request, { worktree: item.repo }),
  'a directory inside the worktree': (item) => {
    const inside = join(item.worktree, 'sub');
    mkdirSync(inside);
    Object.assign(item.request, { worktree: inside });
  },
  'a relative worktree': (item) => Object.assign(item.request, { worktree: '.claude/worktrees/w' }),
  'a failing fingerprint': (item) =>
    Object.assign(item.host, {
      fingerprint: () => {
        throw new Error('git failed');
      },
    }),
  'a dirty worktree': (item) => writeFileSync(join(item.worktree, 'untracked.txt'), 'dirty\n'),
  'a missing launcher file': (item) => {
    const read = item.host.readLauncher;
    Object.assign(item.host, {
      readLauncher: (file: string) => {
        if (file === 'prompts/review.md') throw new Error('missing launcher file');
        return read(file);
      },
    });
  },
  'a Plan digest other than the manifest': (item) =>
    Object.assign(item.request.plan.plan, { sha256: hash('another proposal') }),
  // The payload's own schema refuses it before any seal: the receipt is never formed.
  'a Define digest that is not a digest': (item) =>
    Object.assign(item.request.plan.define, { sha256: 'invalid' }),
  'an approval of another manifest': (item) => {
    // Recorded too: the authority holds it, and the check of the receipt against its manifest is what refuses it.
    Object.assign(item.request.plan.approval, { approval_sha256: hash('another manifest') });
    record(item);
  },
  'a Define review by one model': (item) =>
    Object.assign(item.request.plan.define.review.reviewer, { model: 'define-author' }),
  'a Plan review by one model': (item) =>
    Object.assign(item.request.plan.plan.review.reviewer, { model: 'plan-author' }),
  'a Plan bound to another Define': (item) =>
    Object.assign(item.request.plan.plan, { define_sha256: hash('another Define') }),
  'a shared authority directory': (item) => {
    mkdirSync(item.authority, { recursive: true });
    // Whatever the umask: the group and others can read and enter it.
    chmodSync(item.authority, 0o755);
  },
  'an authority inside the worktree': (item) => {
    // Never created: the place alone is refused, by the floor the reader of the approval and the writer of the receipt
    // share, before anything is created and before the directory itself is looked at (journal, §172).
    const inside = join(item.worktree, '.authority');
    Object.assign(item.host, { authority: () => inside });
  },
  // The authority named through a link outside the tree: only its real place, inside the worktree, is refused.
  'an authority reached through a link into the worktree': (item) => {
    const link = join(item.root, 'into-worktree');
    symlinkSync(item.worktree, link);
    Object.assign(item.host, { authority: () => join(link, '.authority') });
  },
  // The worktree named through a link, the authority inside its real place: only the real place of the worktree finds it.
  'a worktree named through a link, the authority inside it': (item) => {
    const link = join(item.root, 'worktree-link');
    symlinkSync(item.worktree, link);
    Object.assign(item.request, { worktree: link });
    Object.assign(item.host, { authority: () => join(item.worktree, '.authority') });
  },
  'a relative authority': (item) => Object.assign(item.host, { authority: () => 'step-admission' }),
  'no approval in the authority': (item) =>
    rmSync(join(item.authority, `approval.${item.request.plan.approval.approval_sha256}.json`)),
  'an absent authority directory': (item) => rmSync(item.authority, { recursive: true }),
  'a version 1 approval in the Plan': (item) => {
    const { decision, approval_sha256 } = item.request.plan.approval;
    Object.assign(item.request.plan, { approval: { version: 1, decision, approval_sha256 } });
  },
  'a version 1 approval in the authority': (item) => {
    const { decision, approval_sha256 } = item.request.plan.approval;
    writeFileSync(
      join(item.authority, `approval.${approval_sha256}.json`),
      JSON.stringify({ version: 1, decision, approval_sha256 }),
    );
  },
  'an approval of another document in the authority': (item) => {
    const path = join(item.authority, `approval.${item.request.plan.approval.approval_sha256}.json`);
    writeFileSync(
      path,
      JSON.stringify({
        ...JSON.parse(readFileSync(path, 'utf8')),
        document_sha256: hash('another document'),
      }),
    );
  },
  'an authority that is a file': (item) => {
    rmSync(item.authority, { recursive: true });
    writeFileSync(item.authority, '');
  },
  'an authority that is a link': (item) => {
    // The directory, its approval with it, moved elsewhere, and a link left in its place.
    const real = join(item.root, 'elsewhere');
    fs.renameSync(item.authority, real);
    symlinkSync(real, item.authority);
  },
  'an authority under a linked parent': (item) => {
    const real = join(item.root, 'elsewhere');
    fs.renameSync(dirname(item.authority), real);
    symlinkSync(real, dirname(item.authority));
  },
  'an authority of another owner': (item) =>
    Object.assign(item.host, { uid: () => (process.getuid!() + 1) % 65536 }),
  'no user identity': (item) => Object.assign(item.host, { uid: () => undefined }),
  'an authority closed to writing': (item) => {
    mkdirSync(item.authority, { recursive: true, mode: 0o700 });
    chmodSync(item.authority, 0o500);
    item.restore.push(() => chmodSync(item.authority, 0o700));
  },
  'a blank brief': (item) => writeFileSync(join(item.request.folder, 'brief.md'), '  \n'),
  'a blank scout question': (item) => writeFileSync(join(item.request.folder, 'scout.history.md'), '\n'),
  'a correctness review on the Anthropic builder': (item) => {
    const path = join(item.request.folder, 'step.json');
    const step = JSON.parse(readFileSync(path, 'utf8'));
    step.reviews[0].dimension = 'correctness';
    const text = JSON.stringify(step, null, 2) + '\n';
    writeFileSync(path, text);
    reapprove(item, { 'step.json': hash(text) });
  },
  'a launcher inside the worktree': (item) => {
    const inside = join(item.worktree, 'launcher');
    Object.assign(item.host, { launcherRoot: inside });
    mkdirSync(inside);
    // The worktree stays clean: the directory holds nothing git records.
  },
  'a launcher whose place cannot be read': (item) => {
    Object.assign(item.host, { launcherRoot: launcherUnderFile(item.root) });
  },
  'a failed write and a failed cleanup': (item) => {
    item.temporaryMayRemain = true;
    failing(item, 'writeSync', 'ENOSPC');
    failing(item, 'unlinkSync', 'EIO');
  },
  'a failed link': (item) => failing(item, 'linkSync', 'EPERM'),
  'a temporary name that outlives its link': (item) => {
    item.temporaryMayRemain = true;
    failing(item, 'unlinkSync', 'EIO', 1);
  },
  'a failed write': (item) => failing(item, 'writeSync', 'ENOSPC'),
  'a relative target path': (item) => {
    Object.assign(item.request, { target: relative(process.cwd(), item.request.target) });
  },
  'a target path that is a directory': (item) => {
    const dir = join(item.root, 'target-dir');
    mkdirSync(dir);
    Object.assign(item.request, { target: dir });
  },
  'a target file with invalid UTF-8': (item) => {
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.description = 'MARK';
    const text = JSON.stringify(raw);
    const bytes = Buffer.concat([
      Buffer.from(text.slice(0, text.indexOf('MARK')), 'utf8'),
      Buffer.from([0xff]),
      Buffer.from(text.slice(text.indexOf('MARK') + 4), 'utf8'),
    ]);
    writeFileSync(item.request.target, bytes);
  },
  'a target file with the launcher target bytes at another path': (item) => {
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.gate = { command: ['npm', 'run', 'gate'] };
    const bytes = Buffer.from(JSON.stringify(raw));
    writeFileSync(item.request.target, bytes);
    const otherPath = join(item.root, 'other-launcher-target.json');
    Object.assign(item.host, { launcherTarget: () => ({ path: otherPath, bytes }) });
  },
  'the launcher target modified on disk': (item) => {
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.gate = { command: ['npm', 'run', 'gate'] };
    const committedBytes = Buffer.from(JSON.stringify(raw));
    const diskBytes = Buffer.from(JSON.stringify({ ...raw, description: 'modified' }));
    writeFileSync(item.request.target, diskBytes);
    const targetPath = realpathSync(item.request.target);
    Object.assign(item.host, { launcherTarget: () => ({ path: targetPath, bytes: committedBytes }) });
  },
  'a target requiring two checks when the Step declares only one': (item) => {
    const stepPath = join(item.request.folder, 'step.json');
    const step = JSON.parse(readFileSync(stepPath, 'utf8'));
    step.checks = [{ name: 'lint', command: ['npm', 'run', 'lint'], limitSeconds: 60 }];
    const text = JSON.stringify(step, null, 2) + '\n';
    writeFileSync(stepPath, text);
    reapprove(item, { 'step.json': hash(text) });
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.step.checks = ['lint', 'test'];
    writeFileSync(item.request.target, JSON.stringify(raw));
  },
  'a target requiring a check declared by the Step': (item) => {
    const stepPath = join(item.request.folder, 'step.json');
    const step = JSON.parse(readFileSync(stepPath, 'utf8'));
    step.checks = [{ name: 'lint', command: ['npm', 'run', 'lint'], limitSeconds: 60 }];
    const text = JSON.stringify(step, null, 2) + '\n';
    writeFileSync(stepPath, text);
    reapprove(item, { 'step.json': hash(text) });
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.step.checks = ['lint'];
    writeFileSync(item.request.target, JSON.stringify(raw));
  },
  // The target declares the command of its check (journal §280): the Step must play that very command and limit.
  'a mapped check with its command': (item) => mappedCheck(item, false),
  'a mapped check with its name only': (item) => mappedCheck(item, true),
  'a target declaring the command and limit the Step plays': (item) => declareTargetCheck(item, {}),
  'a target declaring another command for a check of the Step': (item) =>
    declareTargetCheck(item, { command: ['npm', 'run', 'lint', '--', '--fix'] }),
  'a target declaring another limit for a check of the Step': (item) =>
    declareTargetCheck(item, { limitSeconds: 61 }),
  'a missing target file': (item) => {
    Object.assign(item.request, { target: join(item.root, 'missing-target.json') });
  },
  'a target file that is not JSON': (item) => {
    writeFileSync(item.request.target, '{not-json');
  },
  'a host target declaring a gate': (item) => {
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.gate = { command: ['npm', 'run', 'gate'] };
    writeFileSync(item.request.target, JSON.stringify(raw));
  },
  'a target file inside the worktree': (item) => {
    const inside = join(item.worktree, 'target-inside.json');
    writeFileSync(inside, readFileSync(item.request.target));
    commitAllInFixture(item.worktree, 'commit target inside worktree');
    Object.assign(item.request, { target: inside });
  },
  // The same committed file, named through the worktree in the other case: the disk alone says where it is.
  'a target file inside the worktree, named by a case variant of the worktree': (item) => {
    const inside = join(item.worktree, 'target-inside.json');
    writeFileSync(inside, readFileSync(item.request.target));
    commitAllInFixture(item.worktree, 'commit target inside worktree');
    Object.assign(item.request, { target: join(caseVariant(item.worktree), 'target-inside.json') });
  },
  'a target symlink pointing inside the worktree': (item) => {
    const inside = join(item.worktree, 'target-linked.json');
    writeFileSync(inside, readFileSync(item.request.target));
    commitAllInFixture(item.worktree, 'commit linked target inside worktree');
    const link = join(item.root, 'target-link.json');
    symlinkSync(inside, link);
    Object.assign(item.request, { target: link });
  },
  'a target requiring a check absent from the Step': (item) => {
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.step.checks = ['nonexistent-check'];
    writeFileSync(item.request.target, JSON.stringify(raw));
  },
  "the launcher's own committed target with a gate": (item) => {
    const raw = JSON.parse(readFileSync(item.request.target, 'utf8'));
    raw.requires.gate = { command: ['npm', 'run', 'gate'] };
    const bytes = Buffer.from(JSON.stringify(raw));
    writeFileSync(item.request.target, bytes);
    const targetPath = realpathSync(item.request.target);
    Object.assign(item.host, { launcherTarget: () => ({ path: targetPath, bytes }) });
  },
};

Given('the issuance is changed by {string}', function (change: string) {
  const item = issuance(this);
  item.request = mutable(item.request);
  const apply = changes[change];
  assert.ok(apply, `unknown issuance change: ${change}`);
  apply(item);
  this.cleanups.push(() => item.restore.forEach((restore) => restore()));
});

Given('the authority file system accepts at most {int} bytes per write', function (most: number) {
  const item = issuance(this);
  let calls = 0;
  item.restore.push(() => assert.ok(calls > 1, 'the receipt was written in more than one call'));
  inAuthority(item, 'writeSync', (real) => (fd, buffer, offset, length) => {
    calls++;
    return real(fd, buffer, offset, Math.min(length as number, most));
  });
  this.cleanups.push(() => item.restore.forEach((restore) => restore()));
});

/** The descriptors this process holds: an issuance that returns or refuses leaves none open. */
const descriptors = () => readdirSync('/dev/fd').length;

function issue(item: Issuance): void {
  const open = descriptors();
  try {
    item.issued = issueStepAdmission(item.request, item.host);
    item.refusal = undefined;
  } catch (error) {
    item.refusal = (error as Error).message;
  } finally {
    // A short write mock must not outlive the issuance it measures.
    while (item.restore.length > 0) item.restore.pop()!();
  }
  assert.equal(descriptors(), open, 'the issuance closed every descriptor it opened');
}

When('the host issues the Step admission receipt', function () {
  issue(issuance(this));
});

When('the host preflights the routes of the Step policy', function () {
  const item = issuance(this);
  const step = parseStepFile(JSON.parse(readFileSync(join(item.request.folder, 'step.json'), 'utf8')));
  try {
    preflightStepPolicy(step, item.host);
    this.state['preflight'] = { held: true };
  } catch (error) {
    this.state['preflight'] = { held: false, error };
  }
});

Then('the preflight holds', function () {
  assert.deepEqual(this.state['preflight'], { held: true });
});

Then('the preflight is refused as an admission refusal named {string}', function (code: string) {
  const { error } = stored<{ error: Error }>(this, 'preflight');
  assert.deepEqual(
    { name: error.constructor.name, message: error.message },
    { name: 'AdmissionRefusal', message: code },
  );
});

When('the host reads the specimen proof of the Step', function () {
  const item = issuance(this);
  const asked: string[] = [];
  // The host as a change left it, its authority directory and user identity recording that they were asked.
  const host: AdmissionHost = {
    ...item.host,
    authority: () => {
      asked.push('authority');
      return item.host.authority();
    },
    uid: () => {
      asked.push('uid');
      return item.host.uid();
    },
  };
  this.state['authorityBefore'] = authorityBytes(item);
  const open = descriptors();
  try {
    item.proof = proveStepSpecimens(item.request, host);
    item.refusal = undefined;
  } catch (error) {
    item.proof = undefined;
    item.refusal = (error as Error).message;
  } finally {
    while (item.restore.length > 0) item.restore.pop()!();
  }
  assert.equal(descriptors(), open, 'reading the proof closed every descriptor it opened');
  item.asked = asked;
});

/** The proof of specimens the held replays of the issuance give for its Step folder, computed by the fixture. */
function heldProof(item: Issuance) {
  const step = parseStepFile(JSON.parse(readFileSync(join(item.request.folder, 'step.json'), 'utf8')));
  return { step, proof: provenProof(step, item.held.specimens()) };
}

Then(
  'the proof read is the one the held replays of the launcher give, role by role, in the form of the receipt',
  function () {
    const item = issuance(this);
    assert.equal(item.refusal, undefined);
    const { step, proof } = heldProof(item);
    assert.deepEqual(item.proof, proof);
    // The very text a receipt carries: the roles in the order of the Step, each key in the order of the receipt.
    assert.equal(JSON.stringify(item.proof), JSON.stringify(proof));
    assert.deepEqual(
      item.proof!.map(({ role }) => role),
      [
        'build',
        ...step.scouts.map(({ name }) => 'scout:' + name),
        ...step.reviews.map(({ name }) => 'review:' + name),
        ...(step.freshInputs?.enabled ? ['fresh'] : []),
      ],
    );
  },
);

/** Every string a JSON value holds, keys aside. */
function strings(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === 'string') into.add(value);
  else if (value !== null && typeof value === 'object')
    for (const item of Object.values(value)) strings(item, into);
  else assert.fail(`a value that is not a string: ${String(value)}`);
  return into;
}

Then(
  'the proof read holds only hashes, verdicts, the roles and models of the Step, and identifiers the specimens file of the launcher states',
  function () {
    const item = issuance(this);
    const { step } = heldProof(item);
    // What the launcher commits in its specimens file; a number or a boolean there is no string of the proof.
    const stated = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value === 'string') stated.add(value);
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(collect);
    };
    collect(JSON.parse(item.held.files.get('specimens.json')!));
    const own = new Set([
      'anthropic',
      'pass',
      'refuse',
      'build',
      step.build.model,
      ...step.scouts.flatMap(({ name, model }) => ['scout:' + name, model]),
      ...step.reviews.flatMap(({ name, model }) => ['review:' + name, model]),
    ]);
    const foreign = [...strings(item.proof)].filter(
      (text) => !/^[a-f0-9]{64}$/.test(text) && !own.has(text) && !stated.has(text),
    );
    assert.deepEqual(foreign, []);
    // No path of this host, of the Step folder, of the worktree or of the launcher.
    const text = JSON.stringify(item.proof);
    for (const path of [item.root, item.worktree, item.repo, PKG, tmpdir(), os.homedir()])
      assert.ok(!text.includes(path), `the proof names ${path}`);
  },
);

/** The receipts an authority directory holds: every name but the approval `plan approve` recorded (journal, §172). */
const receiptsIn = (authority: string) =>
  readdirSync(authority).filter((name) => !name.startsWith('approval.'));

/** What the authority directory of the fixture holds, by name and bytes: the approval alone, before any receipt. */
function authorityBytes(item: Issuance): Record<string, string> {
  if (!existsSync(item.authority) || !lstatSync(item.authority).isDirectory()) return {};
  return Object.fromEntries(
    readdirSync(item.authority).map((name) => [name, hash(readFileSync(join(item.authority, name), 'utf8'))]),
  );
}

Then('reading the proof read the approval in the authority directory and created nothing there', function () {
  const item = issuance(this);
  // The approval, read under the identity of the user (journal, §172); nothing else asked.
  assert.deepEqual(item.asked, ['authority', 'uid']);
  const held = Object.keys(authorityBytes(item));
  assert.ok(held.includes(`approval.${item.request.plan.approval.approval_sha256}.json`), held.join(', '));
  assert.ok(
    held.every((name) => name.startsWith('approval.')),
    held.join(', '),
  );
  assert.deepEqual(authorityBytes(item), this.state['authorityBefore']);
});

When('the operator declares the proof read, saved as JSON and read back', function () {
  const item = issuance(this);
  assert.equal(item.refusal, undefined);
  // What a redirection of the printed proof to a file keeps, and what the entry reads back from it.
  item.request = { ...mutable(item.request), specimens: JSON.parse(JSON.stringify(item.proof) + '\n') };
});

Then(
  'the proof is refused with {string}, no proof is given and nothing is created in the authority directory',
  function (code: string) {
    const item = issuance(this);
    assert.deepEqual({ refusal: item.refusal, proof: item.proof }, { refusal: code, proof: undefined });
    assert.deepEqual(authorityBytes(item), this.state['authorityBefore']);
    // Nothing is made in the tree the act judges, whatever name the authority was given there.
    assert.equal(existsSync(join(item.worktree, '.authority')), false);
  },
);

When('the host issues the Step admission receipt again', function () {
  const item = issuance(this);
  this.state['firstIssued'] = item.issued;
  this.state['firstBytes'] = readFileSync(item.issued!.path);
  issue(item);
});

Then(
  'the receipt is a private file named for its Step and approved digest in a private authority directory',
  function () {
    const item = issuance(this);
    assert.equal(item.refusal, undefined);
    const { path, approved_sha256 } = item.issued!;
    assert.equal(path, join(item.authority, `delivery-${approved_sha256}.json`));
    assert.match(approved_sha256, /^[a-f0-9]{64}$/);
    const file = lstatSync(path);
    assert.ok(file.isFile());
    assert.equal(file.mode & 0o777, 0o600);
    assert.equal(file.nlink, 1);
    assert.equal(lstatSync(item.authority).mode & 0o777, 0o700);
    assert.deepEqual(receiptsIn(item.authority), [`delivery-${approved_sha256}.json`]);
    assert.ok(readFileSync(path, 'utf8').endsWith('}\n'));
  },
);

/** The subject Step builds for this folder, worktree and launcher. */
function subjectOf(item: Issuance): StepAdmissionSubject {
  const read = (name: string) => readFileSync(join(item.request.folder, name), 'utf8');
  const step = parseStepFile(JSON.parse(read('step.json')));
  return {
    name: 'delivery',
    worktree: item.worktree,
    tree: fingerprintTree(item.worktree),
    inputs: {
      'brief.md': read('brief.md'),
      'step.json': read('step.json'),
      'scout.history.md': read('scout.history.md'),
      'plan.md': read('plan.md'),
    },
    step,
    launcher: launcherFiles((file) => readFileSync(join(PKG, file), 'utf8'), step),
  };
}

Then('the Step authority reads the issued receipt and admits the exact subject', function () {
  const item = issuance(this);
  assert.equal(item.refusal, undefined);
  const receipt = readStepAdmission(item.issued!.path, item.worktree, item.authority);
  assert.equal(requireStepAdmission(receipt, subjectOf(item)), item.issued!.approved_sha256);
  // With every optional binding the issuer verified, too.
  const { plan } = item.request;
  assert.equal(
    requireStepAdmission(receipt, {
      ...subjectOf(item),
      approval_sha256: plan.approval.approval_sha256,
      define_sha256: plan.define.sha256,
      proposal_sha256: plan.plan.sha256,
      reviewed_plan_sha256: plan.plan.raw_receipt_sha256,
      define_review: plan.define.review,
      plan_review: plan.plan.review,
    }),
    item.issued!.approved_sha256,
  );
});

Then('Step refuses the issued receipt for a subject with {string}', function (change: string) {
  const item = issuance(this);
  const receipt = readStepAdmission(item.issued!.path, item.worktree, item.authority);
  const subject = subjectOf(item);
  const changed: Record<string, () => StepAdmissionSubject> = {
    'another brief': () => ({ ...subject, inputs: { ...subject.inputs, 'brief.md': 'Another task.\n' } }),
    'another tree': () => ({ ...subject, tree: { ...subject.tree, tree: 'f'.repeat(40) } }),
    'another launcher': () => ({
      ...subject,
      launcher: { ...subject.launcher, 'prompts/build.md': 'Another prompt.\n' },
    }),
    'another worktree': () => ({ ...subject, worktree: join(item.root, 'other') }),
    'another question': () => ({
      ...subject,
      inputs: { ...subject.inputs, 'scout.history.md': 'Another question?\n' },
    }),
  };
  assert.throws(() => requireStepAdmission(receipt, changed[change]!()), /^Error: STEP_ADMISSION_/);
});

Then(
  'the second issuance is refused with {string} and the first receipt is unchanged',
  function (code: string) {
    const item = issuance(this);
    assert.equal(item.refusal, code);
    const first = stored<IssuedAdmission>(this, 'firstIssued');
    assert.deepEqual(readFileSync(first.path), stored<Buffer>(this, 'firstBytes'));
    const name = (this.state['firstName'] as string | undefined) ?? `delivery-${first.approved_sha256}.json`;
    assert.deepEqual(receiptsIn(item.authority), [name]);
  },
);

Then(
  'the issuer refuses with {string} where the file system folds case and with {string} where it keeps it, and writes no receipt',
  function (folded: string, kept: string) {
    const item = issuance(this);
    assert.equal(item.refusal, foldsCase(dirname(item.worktree)) ? folded : kept);
    const authority = item.host.authority();
    const receipts = existsSync(authority)
      ? readdirSync(authority).filter((name) => !name.startsWith('approval.'))
      : [];
    assert.deepEqual(receipts, []);
  },
);

Then('the issuer refuses with {string} and writes no receipt', function (code: string) {
  const item = issuance(this);
  assert.equal(item.refusal, code);
  // Nothing is made in the tree the act judges, whatever name the authority was given there.
  assert.equal(existsSync(join(item.worktree, '.authority')), false);
  const authority = item.host.authority();
  // A relative authority is not resolved against the working directory, not even created there.
  if (!isAbsolute(authority)) assert.equal(existsSync(authority), false);
  else if (existsSync(authority) && lstatSync(authority).isDirectory()) {
    // The approval `plan approve` recorded is no receipt (journal, §172).
    const names = readdirSync(authority).filter((name) => !name.startsWith('approval.'));
    // Never a final name; a temporary one only when its removal failed.
    assert.deepEqual(
      names.filter((name) => !name.startsWith('.')),
      [],
    );
    if (!item.temporaryMayRemain) assert.deepEqual(names, []);
    else assert.ok(names.every((name) => /^\.delivery-[a-f0-9]{64}\.json\.[0-9a-f-]{36}\.tmp$/.test(name)));
  }
});

Then('the issuer rechecks the local host settings each time it selects a backend', function () {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'admit-local-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const settings = join(root, 'state', 'openai');
  mkdirSync(settings, { recursive: true, mode: 0o700 });
  const previous = process.env.ARCHITECT_OS_RUNTIME_ROOT;
  try {
    process.env.ARCHITECT_OS_RUNTIME_ROOT = root;
    const select = productionAdmissionHost().nativeBackend!;
    const mac = process.platform === 'darwin' && process.arch === 'arm64';
    const linux = process.platform === 'linux' && process.arch === 'x64';
    if (!mac && !linux) return assert.throws(select, /ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED/);
    if (!process.getuid?.()) return assert.throws(select, /ADMIT_LOCAL_DOCKER_REQUIRED/);
    if (mac) {
      assert.throws(select, /ADMIT_LOCAL_DOCKER_IMAGE_REQUIRED/);
      const digest = 'a'.repeat(64);
      const receipt = {
        source: 'b'.repeat(40),
        imageId: 'sha256:' + digest,
        kitSha256: digest,
        archiveSha256: digest,
      };
      writeFileSync(join(settings, 'mac-image.json'), JSON.stringify(receipt), { mode: 0o600 });
    }
    assert.equal(select(), 'docker');
    writeFileSync(join(settings, 'backend.json'), '{"backend":"responses"}', { mode: 0o600 });
    assert.throws(select, /ADMIT_LOCAL_DOCKER_REQUIRED/);
  } finally {
    if (previous === undefined) delete process.env.ARCHITECT_OS_RUNTIME_ROOT;
    else process.env.ARCHITECT_OS_RUNTIME_ROOT = previous;
  }
});

Then(
  'the production admission host reads the launcher of this package and the Step authority directory',
  function () {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'aos-admit-home-')));
    this.cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const user = os.userInfo();
    const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: home }));
    syncBuiltinESMExports();
    try {
      const host = productionAdmissionHost();
      assert.equal(host.authority(), stepAdmissionAuthority());
      assert.equal(host.authority(), join(home, '.config', 'architect-os', 'step-admission'));
      assert.equal(host.readLauncher('code.json'), readFileSync(join(PKG, 'code.json'), 'utf8'));
      assert.equal(host.launcherRoot, PKG);
      // A launcher checkout of its own: its specimens are read from its commit, and its disk matches that commit.
      const checkout = join(home, 'checkout');
      const sandbox = join(checkout, 'packages', 'sandbox');
      mkdirSync(join(sandbox, 'specimens'), { recursive: true });
      writeFileSync(join(sandbox, 'specimens', 'specimens.json'), 'committed specimens');
      gitInFixture(checkout, ['init', '-q']);
      commitAllInFixture(checkout, 'a launcher');
      writeFileSync(join(sandbox, 'specimens', 'specimens.json'), 'specimens on disk');
      const committed = productionAdmissionHost(sandbox);
      assert.equal(committed.specimens().readSpecimens(), 'committed specimens');
      assert.equal(committed.specimensCommitted(), false);
      gitInFixture(checkout, ['checkout', '--', '.']);
      assert.equal(committed.specimensCommitted(), true);
      // Another launcher root is read whole: its tools, its specimens, outside any repository.
      const other = join(home, 'launcher');
      mkdirSync(join(other, 'specimens'), { recursive: true });
      writeFileSync(join(other, 'code.json'), 'tool');
      writeFileSync(join(other, 'specimens', 'specimens.json'), 'specimens');
      const elsewhere = productionAdmissionHost(other);
      assert.deepEqual([elsewhere.launcherRoot, elsewhere.readLauncher('code.json')], [other, 'tool']);
      // Its specimens are read from a commit only: outside a repository there is none.
      assert.throws(() => elsewhere.specimens());
      assert.equal(elsewhere.specimensCommitted(), false);
      assert.equal(host.uid(), process.getuid!());
      // A host without an effective user identity has none to give.
      const getuid = process.getuid;
      Object.assign(process, { getuid: undefined });
      try {
        assert.equal(host.uid(), undefined);
      } finally {
        Object.assign(process, { getuid });
      }
      const { worktree } = repoOf(this);
      assert.deepEqual(host.fingerprint(worktree), fingerprintTree(worktree));
    } finally {
      info.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

Then('the receipt carries the proof derived from the held replays of the launcher', function () {
  const item = issuance(this);
  const receipt = JSON.parse(readFileSync(item.issued!.path, 'utf8'));
  const step = parseStepFile(JSON.parse(readFileSync(join(item.request.folder, 'step.json'), 'utf8')));
  assert.deepEqual(receipt.payload.specimens, provenProof(step, item.held.specimens()));
  // Exactly as derived: the roles in the order of the Step, each key in the order of the receipt.
  assert.equal(JSON.stringify(receipt.payload.specimens), JSON.stringify(item.request.specimens));
});

// ---------------------------------------------------------------------------------------------------------------
// Whether the specimens of a launcher checkout are the committed ones.

const SPECIMENS = join('packages', 'sandbox', 'specimens');

Given('a launcher checkout whose specimens are committed', function () {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-launcher-checkout-')));
  this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, SPECIMENS, 'evidence'), { recursive: true });
  writeFileSync(join(root, SPECIMENS, 'results.jsonl'), '{"description":"held"}\n');
  writeFileSync(join(root, SPECIMENS, 'evidence', 'r0000001.build-anchor.m.json'), '{}');
  writeFileSync(join(root, '.gitignore'), '*.ignored\n');
  writeFileSync(join(root, 'README.md'), 'launcher\n');
  gitInFixture(root, ['init', '-q']);
  commitAllInFixture(root, 'specimens');
  this.state['launcherCheckout'] = root;
});

/** A repository of its own under the specimens of the checkout, committed there as a submodule. */
function submoduleUnderSpecimens(root: string): string {
  const inner = join(root, SPECIMENS, 'sub');
  mkdirSync(inner);
  writeFileSync(join(inner, 'results.jsonl'), '{"description":"inner"}\n');
  gitInFixture(inner, ['init', '-q']);
  commitAllInFixture(inner, 'inner');
  commitAllInFixture(root, 'a submodule under the specimens');
  return inner;
}

When('the launcher checkout has {string}', function (state: string) {
  const root = stored<string>(this, 'launcherCheckout');
  const results = join(root, SPECIMENS, 'results.jsonl');
  const states: Record<string, () => void> = {
    'nothing else': () => undefined,
    'a changed results line': () => writeFileSync(results, '{"description":"forged"}\n'),
    'an untracked evidence file': () =>
      writeFileSync(join(root, SPECIMENS, 'evidence', 'r0000002.build-anchor.m.json'), '{}'),
    'an ignored evidence file': () =>
      writeFileSync(join(root, SPECIMENS, 'evidence', 'r0000002.build-anchor.m.json.ignored'), '{}'),
    'a staged results line': () => {
      writeFileSync(results, '{"description":"staged"}\n');
      gitInFixture(root, ['add', '-A']);
    },
    'a changed file outside the specimens': () => writeFileSync(join(root, 'README.md'), 'changed\n'),
    'a changed launcher file beside the specimens': () =>
      writeFileSync(join(root, 'packages', 'sandbox', 'code.json'), '{}'),
    'no repository': () => rmSync(join(root, '.git'), { recursive: true, force: true }),
    'a results line hidden by assume-unchanged': () => {
      gitInFixture(root, ['update-index', '--assume-unchanged', join(SPECIMENS, 'results.jsonl')]);
      writeFileSync(results, '{"description":"forged"}\n');
    },
    'a results line hidden by skip-worktree': () => {
      gitInFixture(root, ['update-index', '--skip-worktree', join(SPECIMENS, 'results.jsonl')]);
      writeFileSync(results, '{"description":"forged"}\n');
    },
    'a results file committed as a link outside': () => {
      const outside = join(root, '..', `${basename(root)}-outside.jsonl`);
      writeFileSync(outside, '{"description":"forged"}\n');
      this.cleanups.push(() => rmSync(outside, { force: true }));
      rmSync(results);
      symlinkSync(`../../../../${basename(outside)}`, results);
      commitAllInFixture(root, 'results as a link');
    },
    // The commit is read under the specimens alone: a link the package commits beside them is not an entry of theirs.
    'a link committed beside the specimens': () => {
      symlinkSync('specimens/results.jsonl', join(root, 'packages', 'sandbox', 'results-link.jsonl'));
      commitAllInFixture(root, 'a link beside the specimens');
    },
    'a specimens folder committed as a link to an excluded folder': () => {
      mkdirSync(join(root, 'outside'));
      writeFileSync(join(root, 'outside', 'results.jsonl'), '{"description":"forged"}\n');
      writeFileSync(join(root, '.git', 'info', 'exclude'), 'outside/\n');
      rmSync(join(root, SPECIMENS), { recursive: true });
      symlinkSync('../../outside', join(root, SPECIMENS));
      commitAllInFixture(root, 'specimens as a link');
    },
    'a submodule under the specimens': () => void submoduleUnderSpecimens(root),
    'an untracked repository under the specimens': () => {
      const inner = join(root, SPECIMENS, 'nested');
      mkdirSync(inner);
      writeFileSync(join(inner, 'results.jsonl'), '{"description":"nested"}\n');
      gitInFixture(inner, ['init', '-q']);
    },
    // git stays out of a recorded submodule (`--ignore-submodules=all`): the commit read refuses it instead.
    'a changed submodule under the specimens': () => {
      const inner = submoduleUnderSpecimens(root);
      writeFileSync(join(inner, 'results.jsonl'), '{"description":"forged"}\n');
    },
    'a results file of 4 MiB': () => {
      writeFileSync(results, 'a'.repeat(4_194_304));
      commitAllInFixture(root, 'a results file at the bound');
    },
    'a results file of 4 MiB and one byte': () => {
      writeFileSync(results, 'a'.repeat(4_194_305));
      commitAllInFixture(root, 'a results file past the bound');
    },
    'a results file that is not UTF-8': () => {
      writeFileSync(results, Buffer.from([0x7b, 0xff, 0x7d, 0x0a]));
      commitAllInFixture(root, 'a results file that is not UTF-8');
    },
    'an executable results file': () => {
      chmodSync(results, 0o755);
      commitAllInFixture(root, 'an executable results file');
    },
    // A date the index has not recorded, on the bytes it has: a status that may write refreshes the index.
    'a results file touched, its bytes kept': () => {
      const later = new Date('2030-01-01T00:00:00Z');
      utimesSync(results, later, later);
    },
  };
  states[state]!();
  const index = join(root, '.git', 'index');
  if (existsSync(index)) this.state['launcherIndex'] = readFileSync(index);
});

Then('the question left the index of the launcher checkout byte for byte', function () {
  const root = stored<string>(this, 'launcherCheckout');
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), stored<Buffer>(this, 'launcherIndex'));
});

Then('admission reads {string} as its committed results', function (expected: string) {
  const root = stored<string>(this, 'launcherCheckout');
  const sandbox = join(root, 'packages', 'sandbox');
  if (expected !== 'the committed text') {
    assert.throws(
      () => committedSpecimenSources(sandbox),
      (error: Error) => {
        // A refusal of an entry names its path; one of git or of the decoder is no such refusal.
        if (expected === 'nothing') return !/ is not a file admission reads$/.test(error.message);
        assert.equal(error.message, `specimens: ${expected} is not a file admission reads`);
        return true;
      },
    );
    return;
  }
  assert.equal(expected, 'the committed text');
  const committed = execFileSync('/usr/bin/git', ['show', `HEAD:${SPECIMENS}/results.jsonl`], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    env: { PATH: process.env['PATH'] ?? '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  assert.equal(committedSpecimenSources(sandbox).readResults(), committed);
});

Then(
  'admission reads the committed evidence, nothing for an absent one, and refuses an absent input',
  function () {
    const sandbox = join(stored<string>(this, 'launcherCheckout'), 'packages', 'sandbox');
    const sources = committedSpecimenSources(sandbox);
    assert.equal(sources.readEvidence('r0000001.build-anchor.m.json'), '{}');
    assert.equal(sources.readEvidence('r0000002.build-anchor.m.json'), undefined);
    assert.throws(() => sources.readInput('build-anchor/brief.md'), {
      message: 'specimens: build-anchor/brief.md is not committed',
    });
    assert.throws(() => sources.readSpecimens(), { message: 'specimens: specimens.json is not committed' });
    // The pin is the one of the lock installed beside the launcher, as the command reads it.
    writeFileSync(
      join(sandbox, '..', '..', 'package-lock.json'),
      JSON.stringify({
        packages: {
          'node_modules/@anthropic-ai/claude-agent-sdk': { version: '1.0.0', integrity: 'sha512-x' },
        },
      }),
    );
    assert.equal(sources.claudeCodePin(), '@anthropic-ai/claude-agent-sdk@1.0.0 sha512-x');
  },
);

Then('its specimens are committed: {string}', function (committed: string) {
  const root = stored<string>(this, 'launcherCheckout');
  assert.equal(specimensCommitted(join(root, 'packages', 'sandbox')), committed === 'yes');
});

// ---------------------------------------------------------------------------------------------------------------
// The narrow receipt of the build specimen.

function issueSpecimen(item: Issuance, id: string): void {
  try {
    item.issued = issueSpecimenAdmission(id, item.host);
    item.refusal = undefined;
  } catch (error) {
    item.refusal = (error as Error).message;
  } finally {
    while (item.restore.length > 0) item.restore.pop()!();
  }
}

When('the host issues the specimen admission receipt for {string}', function (id: string) {
  issueSpecimen(issuance(this), id);
});

When('the host issues the specimen admission receipt for {string} again', function (id: string) {
  const item = issuance(this);
  this.state['firstIssued'] = item.issued;
  this.state['firstBytes'] = readFileSync(item.issued!.path);
  this.state['firstName'] = `specimen.${id}-${item.issued!.approved_sha256}.json`;
  issueSpecimen(item, id);
});

Then(
  'the specimen receipt is a private file named for {string} and its approved digest',
  function (id: string) {
    const item = issuance(this);
    assert.equal(item.refusal, undefined);
    const { path, approved_sha256 } = item.issued!;
    assert.equal(path, join(item.authority, `specimen.${id}-${approved_sha256}.json`));
    const file = lstatSync(path);
    assert.ok(file.isFile());
    assert.equal(file.mode & 0o777, 0o600);
    assert.equal(file.nlink, 1);
    assert.equal(lstatSync(item.authority).mode & 0o777, 0o700);
    assert.deepEqual(receiptsIn(item.authority), [`specimen.${id}-${approved_sha256}.json`]);
    const receipt = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(Object.keys(receipt), ['version', 'kind', 'approved_sha256', 'payload']);
    assert.deepEqual([receipt.version, receipt.kind], [1, 'specimen']);
    assert.equal(approved_sha256, hash(JSON.stringify(receipt.payload)));
    assert.ok(readFileSync(path, 'utf8').endsWith('}\n'));
  },
);

/** What the replay of a specimen gives `requireSpecimenAdmission`: its inputs and its launcher bytes. */
function specimenSubject(item: Issuance, id: string) {
  const specimen = item.held.specimens().find((candidate) => candidate.id === id)!;
  return {
    specimen: id,
    base: specimen.base,
    brief: item.held.sources.readInput(specimen.brief),
    patch: specimen.patch === undefined ? undefined : item.held.sources.readInput(specimen.patch),
    launcher: launcherFilesOf(specimen, (file) => readFileSync(join(PKG, file), 'utf8')),
  };
}

Then('the replay of {string} accepts the issued specimen receipt', function (id: string) {
  const item = issuance(this);
  assert.equal(item.refusal, undefined);
  const receipt = readStepAdmission(item.issued!.path, join(PKG, '..', '..'), item.authority);
  assert.equal(requireSpecimenAdmission(receipt, specimenSubject(item, id)), item.issued!.approved_sha256);
  // Another specimen, or the same without its change, is refused.
  assert.throws(
    () => requireSpecimenAdmission(receipt, { ...specimenSubject(item, id), specimen: 'other-anchor' }),
    { message: 'SPECIMEN_ADMISSION_MISMATCH' },
  );
});

Then(
  'the issuer selects the private backend only for native roles and seals the native build assets',
  function () {
    const item = issuance(this);
    const step = parseStepFile(JSON.parse(readFileSync(join(item.request.folder, 'step.json'), 'utf8')));
    preflightStepPolicy(step, {
      ...item.host,
      nativeBackend: () => assert.fail('Claude-only policy read the native backend'),
    });
    const id = 'build-anchor';
    const native = { provider: 'openai', model: ASTRA, backend: 'docker' } as const;
    for (const nativeBackend of [undefined, () => 'responses' as const]) {
      assert.throws(() => issueSpecimenAdmission(id, { ...item.host, nativeBackend }, native), {
        message: 'ADMIT_SPECIMENS_NOT_HELD',
      });
    }
    const host = { ...item.host, nativeBackend: () => 'docker' as const };
    const issued = issueSpecimenAdmission(id, host, native);
    const receipt = readStepAdmission(issued.path, join(PKG, '..', '..'), item.authority);
    const subject = specimenSubject(item, id);
    const specimen = item.held.specimens().find((s) => s.id === id)!;
    const { launcher } = nativeSpecimenBinding(
      specimen,
      subject,
      item.host.readLauncher,
      native.model,
      native.backend,
    );
    assert.equal(requireSpecimenAdmission(receipt, { ...subject, launcher, native }), issued.approved_sha256);
    assert.throws(() => requireSpecimenAdmission(receipt, { ...subject, native }), {
      message: 'SPECIMEN_ADMISSION_MISMATCH',
    });
  },
);

Then('only the hosted issuer seals a Responses build replay for the exact driver', function () {
  const item = issuance(this);
  const id = 'build-anchor';
  const native = { provider: 'openai', model: ASTRA, backend: 'responses' } as const;
  for (const nativeBackend of [undefined, () => 'docker' as const]) {
    assert.throws(() => issueSpecimenAdmission(id, { ...item.host, nativeBackend }, native), {
      message: 'ADMIT_SPECIMENS_NOT_HELD',
    });
  }
  const host = { ...item.host, nativeBackend: () => 'responses' as const };
  const issued = issueSpecimenAdmission(id, host, native);
  const receipt = readStepAdmission(issued.path, join(PKG, '..', '..'), item.authority);
  const subject = specimenSubject(item, id);
  const specimen = item.held.specimens().find((s) => s.id === id)!;
  const { launcher } = nativeSpecimenBinding(
    specimen,
    subject,
    host.readLauncher,
    native.model,
    native.backend,
  );
  assert.equal(requireSpecimenAdmission(receipt, { ...subject, launcher, native }), issued.approved_sha256);
  launcher['repository/scripts/openai-agent.mjs'] += '\n';
  assert.throws(() => requireSpecimenAdmission(receipt, { ...subject, launcher, native }), {
    message: 'SPECIMEN_ADMISSION_MISMATCH',
  });
});

Then('Step refuses the issued specimen receipt with {string}', function (code: string) {
  const item = issuance(this);
  const receipt = readStepAdmission(item.issued!.path, item.worktree, item.authority);
  assert.throws(() => requireStepAdmission(receipt, subjectOf(item)), { message: code });
});

Given('the authority of the issuance is the one of a scenario home', function () {
  const item = issuance(this);
  // Made by the approval the fixture recorded, when its authority is under it.
  const home = join(item.root, 'home');
  mkdirSync(home, { recursive: true });
  const user = os.userInfo();
  const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: home }));
  syncBuiltinESMExports();
  this.cleanups.push(() => {
    info.mock.restore();
    syncBuiltinESMExports();
  });
  Object.assign(item, { authority: stepAdmissionAuthority() });
  Object.assign(item.host, { authority: stepAdmissionAuthority });
});

Then(
  'the replay dependencies of this launcher admit {string} with the issued receipt as their specimen evidence',
  function (id: string) {
    const item = issuance(this);
    assert.equal(item.refusal, undefined);
    const deps = specimenDependencies({
      env: { ARCHITECT_OS_SPECIMEN_EVIDENCE: item.issued!.path },
      argv: [process.execPath, 'specimens'],
      execPath: process.execPath,
      cwd: () => PKG,
      stdin: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
    });
    assert.equal(deps.admitSpecimen(specimenSubject(item, id)), item.issued!.approved_sha256);
  },
);

Then(
  'the production admission host launcherTarget for {string} is {string}',
  function (state: string, expected: string) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-launcher-target-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, 'checkout');
    const launcherRoot = join(repo, 'packages', 'sandbox');
    const targetRel = join('tools', 'deliver', 'targets', 'architect-os.json');
    const targetPath = join(repo, targetRel);
    mkdirSync(launcherRoot, { recursive: true });
    mkdirSync(dirname(targetPath), { recursive: true });
    gitInFixture(repo, ['init', '-b', 'main']);
    const bytes = Buffer.from('{"repository":"cdeust/architect-os"}\n', 'utf8');
    if (state === 'untracked on disk') {
      writeFileSync(join(repo, 'README.md'), 'init\n');
      commitAllInFixture(repo, 'initial');
      writeFileSync(targetPath, bytes);
    } else if (state === 'missing on disk') {
      writeFileSync(join(repo, 'README.md'), 'init\n');
      commitAllInFixture(repo, 'initial');
    } else {
      writeFileSync(targetPath, bytes);
      commitAllInFixture(repo, 'commit target');
      if (state === 'modified on disk') {
        writeFileSync(targetPath, Buffer.from('{"repository":"other/repo"}\n', 'utf8'));
      } else if (state === 'replaced by a symlink') {
        const external = join(root, 'external.json');
        writeFileSync(external, bytes);
        rmSync(targetPath);
        symlinkSync(external, targetPath);
      }
    }
    const found = productionAdmissionHost(launcherRoot).launcherTarget?.();
    if (expected === 'present') {
      assert.ok(found !== undefined);
      assert.equal(found.path, realpathSync(targetPath));
      assert.ok(found.bytes.equals(bytes));
    } else {
      assert.equal(found, undefined);
    }
  },
);

const dateSkill = 'Use ISO 8601 for rendered dates.\r\n';
const datePath = '.claude/skills/dates-iso/SKILL.md';
function destination(item: Issuance, text: string) {
  const skill = join(item.repo, datePath);
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, text);
  commitAllInFixture(item.repo, 'Rendered date policy');
  const commit = gitInFixture(item.repo, ['rev-parse', 'HEAD']).trim();
  gitInFixture(item.repo, ['update-ref', 'refs/remotes/origin/main', commit]);
  return commit;
}
Given('the admission uses the {string} target policy', function (change: string) {
  const item = issuance(this);
  const { target, plan } = item.request;
  const raw = { ...JSON.parse(readFileSync(target, 'utf8')), skills: ['dates-iso'] };
  writeFileSync(target, JSON.stringify(raw));
  const commit = destination(item, dateSkill);
  const received = readPlanningPolicy(target, item.worktree);
  const target_sha256 = hash(JSON.stringify(raw));
  const proof = { target_sha256, commit, skills: [{ name: 'dates-iso', sha256: hash(dateSkill) }] };
  assert.deepEqual(received, {
    proof,
    snapshot: { target_sha256, commit, skills: [{ name: 'dates-iso', text: dateSkill }] },
  });
  if (change === 'legacy') return;
  const { files_sha256, ...manifest } = plan.manifest;
  Object.assign(plan, { manifest: { ...manifest, policy_skills: proof, files_sha256 } });
  reapprove(item, {});
  if (change === 'new revision') destination(item, 'Include UTC.\n');
  if (change === 'reformatted target') writeFileSync(target, JSON.stringify(raw, null, 2));
  if (change === 'undeclared') writeFileSync(target, JSON.stringify({ ...raw, skills: 'none' }));
});

Then('the Step checks the admitted policy again before presenting the Build data', function () {
  const item = issuance(this);
  const raw = readFileSync(item.issued!.path, 'utf8');
  assert.ok(!raw.includes(dateSkill.trim()));
  const { target, manifest } = JSON.parse(raw).payload;
  const { policy_skills } = manifest;
  const read = () => boundTargetSkills(() => item.worktree, target, policy_skills);
  assert.deepEqual(read(), {
    commit: policy_skills.commit,
    skills: [{ name: 'dates-iso', text: dateSkill }],
  });
  destination(item, 'Include UTC.\n');
  assert.throws(read, { message: 'STEP_TARGET_SKILL_CHANGED' });
});
