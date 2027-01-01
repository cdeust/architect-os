/** Only the owner-dispatched qualification workflow can supply evidence for the hosted route.
 * The archive name commits to the manifest. GitHub independently reports its run, id and ZIP digest.
 */
import { z } from 'zod';
import { sha256 } from './step-record.js';
import { EVIDENCE_MAX_BYTES, type SpecimenSources } from './specimen-tool.js';

// Keep in lockstep with the explicit workflow order and the two committed specimen thresholds.
export const qualificationSlots = [
  'build-anchor:1',
  'build-anchor:2',
  'build-anchor:3',
  'review-anchor:1',
  'review-anchor:2',
  'review-anchor:3',
] as const;
export const cohortSchema = () =>
  z.strictObject({
    run_id: z.int().positive(),
    run_attempt: z.literal(1),
    launcher_sha: z.string().regex(/^[0-9a-f]{40}$/),
  });
export type Cohort = z.infer<ReturnType<typeof cohortSchema>>;
export const sameCohort = (a: Cohort, b: Cohort) =>
  a.run_id === b.run_id && a.run_attempt === b.run_attempt && a.launcher_sha === b.launcher_sha;

const manifestSchema = () =>
  z.strictObject({
    version: z.literal(1),
    cohort: cohortSchema(),
    slots: z.record(z.enum(qualificationSlots), z.string().regex(/^[a-f0-9]{64}$/)),
  });
type Manifest = z.infer<ReturnType<typeof manifestSchema>>;
export const manifestName = (client: string, run: number) => 'native-openai-' + client + '-' + run + '.json';
export const sourceName = (client: string) => 'native-openai-' + client + '.source.jsonl';
export function qualificationManifest(cohort: Cohort, slots: Record<string, string>) {
  return JSON.stringify(manifestSchema().parse({ version: 1, cohort, slots })) + '\n';
}

// Public metadata only. Never send a credential, follow a redirect or use a URL supplied by an artifact.
// https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run
// https://docs.github.com/en/rest/actions/artifacts#get-an-artifact
const repository = 'cdeust/architect-os';
function refuse(): never {
  throw Error('ADMIT_SPECIMENS_NOT_HELD');
}

// Owner imports append one complete line per dispatch. Only the last line selects a run.
// Never scan backwards for a still-live archive or accept a repeated selection.
function selectedSource(source: string) {
  const schema = z.strictObject({
    run_id: z.int().positive(),
    id: z.int().positive(),
    digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  });
  const lines = source.split('\n');
  if (lines.pop() !== '') refuse();
  const seen = new Set<number>();
  let selected: z.infer<typeof schema> | undefined;
  for (const line of lines) {
    const pin = schema.parse(JSON.parse(line));
    if (JSON.stringify(pin) !== line || seen.has(pin.run_id)) refuse();
    seen.add(pin.run_id);
    selected = pin;
  }
  return selected ?? refuse();
}

async function metadata(path: string, transport: typeof fetch, signal: AbortSignal) {
  const response = await transport('https://api.github.com/repos/' + repository + '/actions/' + path, {
    headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    redirect: 'error',
    cache: 'no-store',
    signal,
  });
  const body = response.body ?? refuse();
  if (response.status !== 200) {
    await body.cancel();
    return refuse();
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    bytes += chunk.length;
    if (bytes > EVIDENCE_MAX_BYTES) refuse();
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

type Sources = Pick<SpecimenSources, 'readEvidence'>;

/** The private snapshot survives only inside one trusted launcher. Every admission reads the
 * committed bytes again and checks them against that snapshot, including after a refused pass.
 */
export class VerifiedQualification {
  private constructor(
    private readonly manifest: Manifest,
    private readonly text: string,
    private readonly source: string,
    readonly digest: string,
  ) {}

  static async fromGitHub(sources: Sources, client: string, transport: typeof fetch = fetch) {
    try {
      const source = sources.readEvidence(sourceName(client)) ?? refuse();
      const pin = selectedSource(source);
      const text = sources.readEvidence(manifestName(client, pin.run_id)) ?? refuse();
      const manifest = manifestSchema().parse(JSON.parse(text));
      const { cohort, slots } = manifest;
      if (cohort.run_id !== pin.run_id || qualificationManifest(cohort, slots) !== text) refuse();
      // The launcher's existing operation limit (scripts/hosted-grounding.mjs) covers both reads.
      const signal = AbortSignal.timeout(60_000);
      const run = await metadata('runs/' + cohort.run_id, transport, signal);
      if (
        run.id !== cohort.run_id ||
        run.run_attempt !== cohort.run_attempt ||
        run.status !== 'completed' ||
        run.conclusion !== 'success' ||
        run.event !== 'workflow_dispatch' ||
        run.path !== '.github/workflows/openai-qualification.yml' ||
        !Number.isSafeInteger(run.repository.id) ||
        run.repository.id < 1 ||
        run.head_repository.id !== run.repository.id ||
        run.repository.full_name !== repository ||
        run.head_repository.full_name !== repository ||
        run.head_branch !== 'main' ||
        run.head_sha !== cohort.launcher_sha ||
        run.actor.login !== 'cdeust' ||
        run.triggering_actor.login !== 'cdeust'
      )
        refuse();
      const artifact = await metadata('artifacts/' + pin.id, transport, signal);
      const name = ['openai-specimens', cohort.run_id, cohort.run_attempt, sha256(text)].join('-');
      if (
        artifact.id !== pin.id ||
        artifact.digest !== pin.digest ||
        artifact.name !== name ||
        artifact.expired !== false ||
        artifact.workflow_run.id !== cohort.run_id ||
        artifact.workflow_run.repository_id !== run.repository.id ||
        artifact.workflow_run.head_repository_id !== run.repository.id ||
        artifact.workflow_run.head_branch !== 'main' ||
        artifact.workflow_run.head_sha !== cohort.launcher_sha
      )
        refuse();
      return new VerifiedQualification(manifest, text, source, sha256(JSON.stringify([sha256(text), pin])));
    } catch {
      refuse();
    }
  }

  get runId() {
    return this.manifest.cohort.run_id;
  }

  holds(sources: Sources, client: string, cohort: Cohort, slot: string, raw: string): boolean {
    return (
      this.text === sources.readEvidence(manifestName(client, this.runId)) &&
      this.source === sources.readEvidence(sourceName(client)) &&
      sameCohort(this.manifest.cohort, cohort) &&
      this.manifest.slots[slot as keyof Manifest['slots']] === sha256(raw)
    );
  }
}
