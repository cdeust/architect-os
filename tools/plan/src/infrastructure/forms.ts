import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { parseIntentForm, parsePlanForm, type IntentForm, type PlanForm } from '@architect-os/contracts';

// The two forms of journal §191, read from the launcher's own checkout like `models.json`: a broken file throws, and
// the caller refuses by name.

const planRoot = () => dirname(findPackageJSON(import.meta.url)!);
/** Strict UTF-8: a byte order mark is kept, so JSON.parse refuses it; an ill-formed byte throws. */
const strict = (bytes: Buffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

export const defaultIntentFormPath = () => join(planRoot(), 'intent-form.json');
export const defaultPlanFormPath = () => join(planRoot(), 'plan-form.json');
/** The copy of the intent template the plugin ships, written whole from the intent form (`npm run intent:template`). */
export const pluginIntentTemplatePath = () =>
  join(planRoot(), '..', '..', 'plugins', 'architect-os', 'templates', 'intent.md');

export function loadIntentForm(path: string = defaultIntentFormPath()): IntentForm {
  return parseIntentForm(JSON.parse(strict(readFileSync(path))));
}

export function loadPlanForm(path: string = defaultPlanFormPath()): PlanForm {
  return parsePlanForm(JSON.parse(strict(readFileSync(path))));
}

/** An intent is a short document; a larger file is not one. */
export const INTENT_MAX_BYTES = 64 * 1024;

/**
 * The text of an intent file the operator names: a regular file reached without following a final link, at most
 * `INTENT_MAX_BYTES`, strict UTF-8. Throws otherwise.
 */
export function readIntentFile(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error('INTENT_FILE_REFUSED');
    // Counted on the bytes read, not on the size announced before: the file may grow between the two.
    const bytes = readFileSync(fd);
    if (bytes.length > INTENT_MAX_BYTES) throw new Error('INTENT_FILE_REFUSED');
    return strict(bytes);
  } finally {
    closeSync(fd);
  }
}
