import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { parseIntentForm, parsePlanForm, type IntentForm, type PlanForm } from '@architect-os/contracts';
import { insideCheckout } from '@architect-os/sandbox';
import { checkPrivateDirectory } from '@architect-os/sandbox/state-journal';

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

/** A refusal of the intent file the host can name; any other failure to read it is `INTENT_FILE_REFUSED`. */
export class IntentFileRefusal extends Error {}

/**
 * The text of an intent file the operator names. Its directory is the operator's private one, as for the request and
 * the policy the delivery writes beside it (`feature-request.ts`): owned by this account, mode 0700 exactly, reached
 * without a link, outside every checkout; otherwise `INTENT_DIRECTORY_NOT_PRIVATE` or `INTENT_INSIDE_CHECKOUT`. A draft
 * the skill wrote anywhere else is refused by the host, not only advised against by the skill (journal, §191). The file
 * is a regular file reached without following a final link, at most `INTENT_MAX_BYTES`, strict UTF-8. Throws otherwise.
 */
export function readIntentFile(path: string): string {
  const directory = dirname(path);
  // A directory that does not exist is no refusal of its mode: the file cannot be read either.
  const device = lstatSync(directory, { bigint: true }).dev;
  try {
    checkPrivateDirectory(directory, device);
  } catch {
    throw new IntentFileRefusal('INTENT_DIRECTORY_NOT_PRIVATE');
  }
  if (insideCheckout(directory)) throw new IntentFileRefusal('INTENT_INSIDE_CHECKOUT');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error();
    // Counted on the bytes read, not on the size announced before: the file may grow between the two.
    const bytes = readFileSync(fd);
    if (bytes.length > INTENT_MAX_BYTES) throw new Error();
    return strict(bytes);
  } finally {
    closeSync(fd);
  }
}
