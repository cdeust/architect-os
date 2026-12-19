export {
  defaultIntentFormPath,
  defaultPlanFormPath,
  loadIntentForm,
  loadPlanForm,
  readIntentFile,
  IntentFileRefusal,
  INTENT_MAX_BYTES,
} from '@architect-os/sandbox';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';

// The two forms of journal §191 are read by the sandbox package, from the launcher's own checkout like `models.json`
// (`intent-source.ts`), so the planning host (`tools/define`) reads the Plan form the same way: a broken file throws,
// and the caller refuses by name.

/** The copy of the intent template the plugin ships, written whole from the intent form (`npm run intent:template`). */
export const pluginIntentTemplatePath = () =>
  join(
    dirname(findPackageJSON(import.meta.url)!),
    '..',
    '..',
    'plugins',
    'architect-os',
    'templates',
    'intent.md',
  );
