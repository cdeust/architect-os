import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
// The two forms of journal §191 are read by the sandbox package, which Step shares with Plan (journal, §287).
export {
  defaultIntentFormPath,
  defaultPlanFormPath,
  loadIntentForm,
  loadPlanForm,
  readIntentFile,
  IntentFileRefusal,
  INTENT_MAX_BYTES,
} from '@architect-os/sandbox';

const planRoot = () => dirname(findPackageJSON(import.meta.url)!);

/** The copy of the intent template the plugin ships, written whole from the intent form (`npm run intent:template`). */
export const pluginIntentTemplatePath = () =>
  join(planRoot(), '..', '..', 'plugins', 'architect-os', 'templates', 'intent.md');
