import { hash } from 'node:crypto';
import { z } from 'zod';
import {
  acceptedIntent,
  canonicalIntent,
  occupiedFolder,
  parseIntent,
  PLAN_DOCUMENT,
  reviewFolder,
  SPEC_DOCUMENT,
  StepNameSchema,
} from '@architect-os/contracts';
import { readPlanStage, type PlanStageExpectation } from '../application/plan-stage.js';
import { loadIntentForm, loadPlanForm } from './forms.js';
import { readStepInputs } from './step-inputs.js';

/** The forge's first-parent deltas include both sides of renames. No checkout or executable input. */
export interface BuildStageReader {
  commit(sha: string): Promise<{
    readonly sha: string;
    readonly parents: readonly string[];
    readonly paths: readonly string[];
  }>;
  tree(sha: string): Promise<readonly string[]>;
  regularFiles(sha: string): Promise<readonly string[]>;
  file(sha: string, path: string): Promise<Uint8Array | undefined>;
}

/** The trusted caller supplies the approved revision, its original main base and the launcher's policy. */
export interface BuildStageExpectation extends Omit<PlanStageExpectation, 'readStepInputs' | 'spec'> {
  readonly execution_sha: string;
  readonly base_sha: string;
}

function isRevision(value: string) {
  return /^[0-9a-f]{40}$/.test(value);
}

function invalid(): never {
  throw Error('BUILD_STAGE_INVALID');
}

const pathList = z.array(z.string().nonempty());

function complete(list: readonly string[]) {
  const paths = pathList.parse(list);
  if (new Set(paths).size !== paths.length) return invalid();
  return paths;
}

async function verifyTree(
  reader: BuildStageReader,
  { execution_sha, base_sha, step }: BuildStageExpectation,
  inputs: readonly string[],
  plan: readonly string[],
) {
  const before = complete(await reader.tree(base_sha));
  if (occupiedFolder(before, reviewFolder(step)) || occupiedFolder(before, 'steps/' + step)) return invalid();
  const after = complete(await reader.tree(execution_sha));
  const ordinary = new Set(complete(await reader.regularFiles(execution_sha)));
  const added = new Set(inputs);
  const allowed = new Set([...before, ...added]);
  if (
    allowed.size !== after.length ||
    after.some((path) => !allowed.has(path)) ||
    [...added].some((path) => !ordinary.has(path))
  )
    return invalid();

  // Equal path lists alone do not prove that existing source, configuration or modes are unchanged.
  const visited = new Set<string>();
  const touched = new Set<string>();
  let at = execution_sha;
  while (at !== base_sha) {
    if (visited.has(at)) return invalid();
    visited.add(at);
    const commit = await reader.commit(at);
    const parent = commit.parents[0];
    if (commit.sha !== at || !parent || !isRevision(parent)) return invalid();
    const paths = complete(commit.paths);
    if (at === execution_sha && (paths.length !== plan.length || !plan.every((path) => paths.includes(path))))
      return invalid();
    for (const path of paths) {
      if (!added.has(path)) return invalid();
      touched.add(path);
    }
    at = parent;
  }
  if (touched.size !== added.size) return invalid();
}

/** Rebuild the private intake only. The caller must independently verify the developer's approval and merge. */
export async function readBuildStage(expected: BuildStageExpectation, reader: BuildStageReader) {
  try {
    const { step, execution_sha, base_sha } = expected;
    if (
      !StepNameSchema.safeParse(step).success ||
      !isRevision(execution_sha) ||
      !isRevision(base_sha) ||
      execution_sha === base_sha
    )
      return invalid();
    const accepted = acceptedIntent.parse(expected.accepted_intent_v1);
    const prefix = reviewFolder(step) + '/';
    const intent = prefix + 'intent.md';
    const spec = [SPEC_DOCUMENT, 'define.json', 'define-review.json'].map((name) => prefix + name);
    const plan = [PLAN_DOCUMENT, 'reviewed-plan.json', 'policy.json'].map((name) => prefix + name);
    await verifyTree(reader, expected, [intent, ...spec, ...plan], plan);

    async function read(path: string) {
      // Buffer.from refuses a document that is absent. Its bytes are compared as they are: by the digest of the intent, by
      // readSpecStage, and with the files readPlanStage builds again. Bytes that are no text never equal those of one.
      return Buffer.from((await reader.file(execution_sha, path))!);
    }
    const source = await read(intent);
    const form = loadIntentForm();
    const feature = canonicalIntent(form, parseIntent(form, source.toString('utf8'))).trim();
    if (
      hash('sha256', source) !== accepted.source_sha256 ||
      hash('sha256', feature) !== accepted.feature_sha256
    )
      return invalid();
    async function packet(paths: readonly string[]) {
      const files: Record<string, Buffer> = {};
      for (const path of paths) files[path] = await read(path);
      return files;
    }
    const scope = await packet(spec);
    const proposal = await packet(plan);
    const checked = readPlanStage({ ...expected, spec: scope, readStepInputs }, proposal, loadPlanForm());
    const inputs = {
      ...checked.prepared.files,
      [PLAN_DOCUMENT]: proposal[prefix + PLAN_DOCUMENT]!.toString('utf8'),
    };
    return { ...checked, execution_sha, base_sha, inputs };
  } catch {
    // The forge and parsers may report private bytes. Only the refusal crosses the job boundary.
    return invalid();
  }
}
