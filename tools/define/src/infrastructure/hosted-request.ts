import { isUtf8 } from 'node:buffer';
import {
  acceptedIntent,
  canonicalIntent,
  intentProvider,
  INTENT_MAX_BYTES,
  parseIntent,
  specPlanningConfig,
  type AcceptedIntent,
  type DefineGrounding,
  type SpecPlanningConfig,
  type SpecRoute,
  reviewFolder,
} from '@architect-os/contracts';
import { loadIntentForm } from '@architect-os/sandbox';
import { provedIn } from '@architect-os/sandbox/proved-decisions';
import { isStepName, sha256 } from '@architect-os/sandbox/step-record';
import { mergedIntentPath } from './planning-journal.js';

export interface DefineDecision {
  readonly step: string;
  readonly execution_sha: string;
  readonly accepted: AcceptedIntent;
  /** An expected provider from the trusted dispatch; rederived from the exact approved bytes. */
  readonly provider?: SpecRoute['provider'];
  /** Trusted reservation, independent of the reviewed files. Only Define receives the packet. */
  readonly define_grounding_sha256?: string;
  readonly grounding?: DefineGrounding;
}

export interface IntentReader {
  file(sha: string, path: string, limit: number): Promise<Uint8Array | undefined>;
}

export type DefineSettings = Omit<SpecPlanningConfig, 'intent_source' | 'feature_description' | 'plan_step'>;

/** Re-read the selected merge through the forge's bounded blob reader. Never execute a step checkout. */
export async function readAcceptedIntent(
  { step, execution_sha, accepted: input, provider: expected }: DefineDecision,
  reader: IntentReader,
) {
  if (!isStepName(step) || !/^[0-9a-f]{40}$/.test(execution_sha)) throw Error('SPEC_DECISION_INVALID');
  const accepted = acceptedIntent.parse(input);
  const bytes = await reader.file(execution_sha, `${reviewFolder(step)}/intent.md`, INTENT_MAX_BYTES);
  if (!bytes || bytes.length > INTENT_MAX_BYTES || !isUtf8(bytes)) throw Error('SPEC_INTENT_FILE_INVALID');
  const source = Buffer.from(bytes).toString('utf8');
  if (sha256(source) !== accepted.source_sha256) throw Error('SPEC_INTENT_CHANGED');
  const form = loadIntentForm();
  const intent = parseIntent(form, source);
  const provider = intentProvider(intent) ?? 'anthropic';
  const decide = provedIn('planning_route');
  if (
    decide('selection', {
      configured: true,
      billingMatches: true,
      routeMatches: expected === undefined || expected === provider,
    }) !== 'selected'
  )
    throw Error('SPEC_INTENT_PROVIDER_MISMATCH');
  const feature_description = canonicalIntent(form, intent).trim();
  if (sha256(feature_description) !== accepted.feature_sha256) throw Error('SPEC_INTENT_CHANGED');
  return { source, accepted, feature_description, provider };
}

export async function hostedRequest(
  decision: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  directory: string,
) {
  const { step } = decision;
  const { source, accepted, feature_description, provider } = await readAcceptedIntent(decision, reader);
  const routeMatches = [settings.drafter, settings.reviewer, settings.panel_reviewer].every(
    (role) => role === undefined || role.route.provider === provider,
  );
  if (
    provedIn('planning_route')('selection', { configured: true, billingMatches: true, routeMatches }) !==
    'selected'
  )
    throw Error('SPEC_INTENT_PROVIDER_MISMATCH');
  const config = specPlanningConfig.parse({
    ...settings,
    plan_step: step,
    intent_source: { path: mergedIntentPath(directory), source_sha256: accepted.source_sha256 },
    feature_description,
  });
  return { config, accepted, source };
}
