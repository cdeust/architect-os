import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { parsePlanForm, type PlanForm } from '@architect-os/contracts';
export {
  defaultIntentFormPath,
  loadIntentForm,
  readIntentFile,
  IntentFileRefusal,
  INTENT_MAX_BYTES,
} from '@architect-os/sandbox';

// The two forms of journal §191, read from the launcher's own checkout like `models.json`: a broken file throws, and
// the caller refuses by name.

const planRoot = () => dirname(findPackageJSON(import.meta.url)!);
/** Strict UTF-8: a byte order mark is kept, so JSON.parse refuses it; an ill-formed byte throws. */
const strict = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

export const defaultPlanFormPath = () => join(planRoot(), 'plan-form.json');
/** The copy of the intent template the plugin ships, written whole from the intent form (`npm run intent:template`). */
export const pluginIntentTemplatePath = () =>
  join(planRoot(), '..', '..', 'plugins', 'architect-os', 'templates', 'intent.md');

export function loadPlanForm(path: string = defaultPlanFormPath()): PlanForm {
  return parsePlanForm(JSON.parse(strict(readFileSync(path))));
}
