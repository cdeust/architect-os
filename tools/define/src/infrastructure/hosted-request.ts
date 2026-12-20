import { isUtf8 } from 'node:buffer';
import {
  acceptedIntent,
  canonicalIntent,
  INTENT_MAX_BYTES,
  parseIntent,
  specPlanningConfig,
  type AcceptedIntent,
  type SpecPlanningConfig,
  reviewFolder,
} from '@architect-os/contracts';
import { loadIntentForm } from '@architect-os/sandbox';
import { isStepName, sha256 } from '@architect-os/sandbox/step-record';
import { mergedIntentPath } from './planning-journal.js';

export interface DefineDecision {
  readonly step: string;
  readonly execution_sha: string;
  readonly accepted: AcceptedIntent;
}

export interface IntentReader {
  file(sha: string, path: string, limit: number): Promise<Uint8Array | undefined>;
}

export type DefineSettings = Omit<SpecPlanningConfig, 'intent_source' | 'feature_description' | 'plan_step'>;

/** Re-read the selected merge through the forge's bounded blob reader. Never execute a step checkout. */
export async function hostedRequest(
  { step, execution_sha, accepted: input }: DefineDecision,
  reader: IntentReader,
  settings: DefineSettings,
  directory: string,
) {
  if (!isStepName(step) || !/^[0-9a-f]{40}$/.test(execution_sha)) throw Error('SPEC_DECISION_INVALID');
  const accepted = acceptedIntent.parse(input);
  const bytes = await reader.file(execution_sha, `${reviewFolder(step)}/intent.md`, INTENT_MAX_BYTES);
  if (!bytes || bytes.length > INTENT_MAX_BYTES || !isUtf8(bytes)) throw Error('SPEC_INTENT_FILE_INVALID');
  const source = Buffer.from(bytes).toString('utf8');
  if (sha256(source) !== accepted.source_sha256) throw Error('SPEC_INTENT_CHANGED');
  const form = loadIntentForm();
  const feature_description = canonicalIntent(form, parseIntent(form, source)).trim();
  if (sha256(feature_description) !== accepted.feature_sha256) throw Error('SPEC_INTENT_CHANGED');
  const config = specPlanningConfig.parse({
    ...settings,
    plan_step: step,
    intent_source: { path: mergedIntentPath(directory), source_sha256: accepted.source_sha256 },
    feature_description,
  });
  return { config, accepted, source };
}
