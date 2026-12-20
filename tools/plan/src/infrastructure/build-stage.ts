import { isUtf8 } from 'node:buffer';
import { hash } from 'node:crypto';
import {
  acceptedIntent,
  canonicalIntent,
  folded,
  foldedPath,
  INTENT_MAX_BYTES,
  parseIntent,
  PLAN_DOCUMENT,
  SPEC_DOCUMENT,
  STEP_ARTIFACT_MAX_BYTES,
  StepNameSchema,
} from '@architect-os/contracts';
import { readPlanStage, type PlanStageExpectation } from '../application/plan-stage.js';
import { loadIntentForm, loadPlanForm } from './forms.js';
import { readStepInputs } from './step-inputs.js';

type Listing = readonly string[] | 'truncated';

/** The forge's first-parent deltas include both sides of renames. No checkout or executable input. */
export interface BuildStageReader {
  commit(
    sha: string,
  ): Promise<{ readonly sha: string; readonly parents: readonly string[]; readonly paths: Listing }>;
  tree(sha: string): Promise<Listing>;
  regularFiles(sha: string): Promise<Listing>;
  file(sha: string, path: string, limit: number): Promise<Uint8Array | undefined>;
}

/** The trusted caller supplies the approved revision, its original main base and the launcher's policy. */
export interface BuildStageExpectation extends Omit<PlanStageExpectation, 'readStepInputs' | 'spec'> {
  readonly execution_sha: string;
  readonly base_sha: string;
}

const revision = /^[0-9a-f]{40}$/;
function invalid(): never {
  throw Error('BUILD_STAGE_INVALID');
}

function complete(list: Listing) {
  if (list === 'truncated' || new Set(list).size !== list.length) return invalid();
  return list;
}

// Compare each name and its parent folders once per path. A file and a folder cannot share a folded name.
function verifyReports(reports: readonly string[], root: string) {
  const names = new Map<string, string>();
  for (const path of reports) {
    for (let part = path; part !== root; part = part.slice(0, part.lastIndexOf('/'))) {
      const key = folded(part);
      const name = part === path ? part : part + '/';
      const previous = names.get(key);
      if (previous !== undefined && previous !== name) return invalid();
      names.set(key, name);
    }
  }
}

async function verifyTree(
  reader: BuildStageReader,
  { execution_sha, base_sha, step }: BuildStageExpectation,
  inputs: readonly string[],
  plan: readonly string[],
) {
  const dir = 'steps/' + step;
  const before = complete(await reader.tree(base_sha));
  if (
    before.some((path) => path === 'steps' || path === dir || path.startsWith(dir + '/')) ||
    foldedPath(before, [dir])
  )
    return invalid();
  const after = complete(await reader.tree(execution_sha));
  const ordinary = new Set(complete(await reader.regularFiles(execution_sha)));
  const reportRoot = dir + '/reports';
  const reports = after.filter((path) => path.startsWith(reportRoot + '/'));
  verifyReports(reports, reportRoot);
  const added = new Set([...inputs, ...reports]);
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
    if (commit.sha !== at || !parent || !revision.test(parent)) return invalid();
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
      !revision.test(execution_sha) ||
      !revision.test(base_sha) ||
      execution_sha === base_sha
    )
      return invalid();
    const accepted = acceptedIntent.parse(expected.accepted_intent_v1);
    const prefix = 'steps/' + step + '/';
    const intent = prefix + 'intent.md';
    const spec = [SPEC_DOCUMENT, 'define.json', 'define-review.json'].map((name) => prefix + name);
    const plan = [PLAN_DOCUMENT, 'reviewed-plan.json', 'policy.json'].map((name) => prefix + name);
    await verifyTree(reader, expected, [intent, ...spec, ...plan], plan);

    async function read(path: string, limit: number) {
      const bytes = await reader.file(execution_sha, path, limit);
      if (!bytes || bytes.length > limit || !isUtf8(bytes)) return invalid();
      return Buffer.from(bytes);
    }
    const source = (await read(intent, INTENT_MAX_BYTES)).toString('utf8');
    const form = loadIntentForm();
    const feature = canonicalIntent(form, parseIntent(form, source)).trim();
    if (
      hash('sha256', source) !== accepted.source_sha256 ||
      hash('sha256', feature) !== accepted.feature_sha256
    )
      return invalid();
    async function packet(paths: readonly string[]) {
      const files: Record<string, Buffer> = {};
      for (const path of paths) files[path] = await read(path, STEP_ARTIFACT_MAX_BYTES);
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
