import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

// The two descriptive files of the craftsmanship gate (docs/design/journal/296.md), as features/repository/
// craftsmanship.feature reads them: the pin of the copied checker, tools/test-gate/craftsmanship/pin.json, and the
// configuration the checker sources, .craftsmanship.conf. Each reader returns the refusals of a text, none when the text
// is the one the gate accepts.

/** The directory of the copy, from the root of the repository. */
export const COPY = 'tools/test-gate/craftsmanship';

/** The files of the copy, by their path under COPY: the checker, the libraries it reads, and the licence notice. */
export const PINNED = [
  'craftsmanship-checker.sh',
  'lib/craftsmanship-detectors.sh',
  'lib/craftsmanship-code.awk',
  'lib/craftsmanship-params.awk',
  'lib/diff-scope.sh',
  'LICENSE',
];

const PIN_KEYS = ['description', 'source', 'commit', 'license', 'files'];
const SOURCE = 'https://github.com/cdeust/zetetic-team-subagents';

/** The refusals of a pin, and of the copy it pins: `read` gives the bytes of a file under COPY, null when absent. */
export function pinRefusals(text: string, read: (path: string) => Buffer | null): string[] {
  let pin: unknown;
  try {
    pin = JSON.parse(text);
  } catch {
    return ['pin.json is not JSON'];
  }
  if (typeof pin !== 'object' || pin === null || !isDeepStrictEqual(Object.keys(pin), PIN_KEYS))
    return [`pin.json does not hold exactly the keys ${PIN_KEYS.join(', ')}`];
  const { description, source, commit, license, files } = pin as Record<string, unknown>;
  const refusals: string[] = [];
  if (typeof description !== 'string' || description === '') refusals.push('pin.json has no description');
  if (source !== SOURCE) refusals.push(`pin.json does not name the source ${SOURCE}`);
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit))
    refusals.push('pin.json does not name the commit of the source by its 40 hexadecimal digits');
  if (license !== 'MIT') refusals.push('pin.json does not name the licence MIT');
  return [...refusals, ...fileRefusals(files, read)];
}

function fileRefusals(files: unknown, read: (path: string) => Buffer | null): string[] {
  if (typeof files !== 'object' || files === null || !isDeepStrictEqual(Object.keys(files), PINNED))
    return [`pin.json does not pin exactly the files ${PINNED.join(', ')}`];
  return PINNED.flatMap((path) => {
    const entry = (files as Record<string, unknown>)[path] as Record<string, unknown> | null;
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !isDeepStrictEqual(Object.keys(entry), ['from', 'sha256'])
    )
      return [`the pin of ${path} does not hold exactly from and sha256`];
    if (typeof entry['from'] !== 'string' || entry['from'] === '')
      return [`the pin of ${path} has no source path`];
    if (typeof entry['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(entry['sha256']))
      return [`the pin of ${path} has no SHA-256 of 64 lowercase hexadecimal digits`];
    const bytes = read(path);
    if (bytes === null) return [`${COPY}/${path} is absent`];
    const digest = createHash('sha256').update(bytes).digest('hex');
    return digest === entry['sha256'] ? [] : [`${COPY}/${path} does not have the SHA-256 its pin records`];
  });
}

/**
 * What .craftsmanship.conf sets: the profile, the thresholds of §4, the flex band, the five rules that block and the
 * warning the checker gives by default to nesting counted by braces, each the default of the pinned checker; then the
 * two lists of extensions the checker skips, each its default with the kinds of file of this repository that are no
 * code added (EXTENDED).
 */
export const SETTINGS: Readonly<Record<string, string>> = {
  CRAFTSMANSHIP_PROFILE: 'standard',
  FILE_MAX: '500',
  TEST_FILE_MAX: '2000',
  FUNC_MAX: '50',
  CLASS_MAX: '300',
  PARAM_MAX: '4',
  NEST_MAX: '3',
  SIZE_FLEX_BAND: '1.2',
  SEV_FILE_TOO_LONG: 'block',
  SEV_FUNCTION_TOO_LONG: 'block',
  SEV_CLASS_TOO_LONG: 'block',
  SEV_PARAM_COUNT: 'block',
  SEV_NESTING_TOO_DEEP: 'block',
  SEV_NESTING_BRACE: 'advise',
  CRAFT_SKIP_EXT: String.raw`'\.(lock|svg|png|jpg|jpeg|gif|webp|pdf|min\.js|min\.css|txt|html|patch)$'`,
  CRAFT_SKIP_EXT_DATA: String.raw`'\.(json|yaml|yml|toml|csv|sql|tsv|xml|jsonl|ndjson)$'`,
};

/** The lists of extensions the configuration extends: each keeps the default of the checker, first and unchanged. */
export const EXTENDED = ['CRAFT_SKIP_EXT', 'CRAFT_SKIP_EXT_DATA'];

/**
 * The refusals of the lists of EXTENDED, given the text of the pinned checker: the value of the configuration is the
 * default the checker assigns, `'\.(a|b)$'`, with extensions added before its `)$'`, never one taken out or reordered.
 */
export function extendedRefusals(checker: string): string[] {
  return EXTENDED.flatMap((name) => {
    const assigned = new RegExp(`^${name}=('.*')$`, 'm').exec(checker)?.[1];
    if (assigned === undefined) return [`the checker assigns no ${name}`];
    const prefix = assigned.slice(0, -")$'".length);
    const value = SETTINGS[name] as string;
    return value.startsWith(`${prefix}|`) && value.endsWith(")$'")
      ? []
      : [`${name} does not keep the default of the checker, ${assigned}, first`];
  });
}

/**
 * The refusals of a configuration: a line is a comment, blank, or `NAME=value` with a plain value or one in single
 * quotes, which bash does not expand; each name is one of SETTINGS, with its value, once; none is missing. No exclusion
 * of a path and no other setting is admitted.
 */
export function configurationRefusals(text: string): string[] {
  const seen = new Map<string, number>();
  const refusals: string[] = [];
  text.split('\n').forEach((line, index) => {
    if (line === '' || line.startsWith('#')) return;
    const assignment = /^([A-Z_]+)=([a-z0-9.]+|'[^']*')$/.exec(line);
    if (assignment === null) return refusals.push(`line ${index + 1} is not an assignment of a plain value`);
    const [, name, value] = assignment as unknown as [string, string, string];
    seen.set(name, (seen.get(name) ?? 0) + 1);
    const expected = SETTINGS[name];
    if (expected === undefined) refusals.push(`${name} is not a setting of this repository`);
    else if (value !== expected) refusals.push(`${name} is ${value}, not ${expected}`);
  });
  for (const name of Object.keys(SETTINGS)) {
    const count = seen.get(name) ?? 0;
    if (count === 0) refusals.push(`${name} is not set`);
    if (count > 1) refusals.push(`${name} is set ${count} times`);
  }
  return refusals;
}
