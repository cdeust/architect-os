// The plugin of `npm run test:files` (scripts/test-files.mjs): Cucumber imports it by its file URL when the run starts,
// so it is a module of its own (the script cannot import itself while its top-level await is pending).

/** The key of one pickle in the plan: its URI as Cucumber writes it, and the line of its scenario or example row. */
/** The code of the plugin's refusal; Cucumber wraps it (lib/plugin/plugin_manager.js), so it is read on `cause`. */
export const PLAN_NOT_PARSED = 'TEST_FILES_PLAN_NOT_PARSED';

export const keyOf = (uri, line) => `${uri}:${line}`;

/** What differs between two sets of keys, or null when they are equal. */
export function difference(expected, actual) {
  const want = new Set(expected);
  const got = new Set(actual);
  const missing = [...want].filter((key) => !got.has(key));
  const extra = [...got].filter((key) => !want.has(key));
  if (missing.length === 0 && extra.length === 0 && actual.length === got.size) return null;
  const twice = actual.filter((key, index) => actual.indexOf(key) !== index);
  return { missing, extra, twice: [...new Set(twice)] };
}

export const describe = ({ missing, extra, twice }) =>
  [
    missing.length > 0 ? `missing ${missing.join(', ')}` : '',
    extra.length > 0 ? `not planned ${extra.join(', ')}` : '',
    twice.length > 0 ? `more than once ${twice.join(', ')}` : '',
  ]
    .filter((part) => part !== '')
    .join('; ');

/**
 * The plugin that keeps exactly the planned pickles (CoordinatorTransformKey `pickles:filter`,
 * node_modules/@cucumber/cucumber/lib/plugin/types.d.ts). It runs after Cucumber's own filter, which keeps every
 * pickle since no line nor name nor tag is given, and throws, before any scenario runs, when a planned pickle is not
 * among those Cucumber parsed.
 */
export default {
  type: 'plugin',
  optionsKey: 'testFiles',
  coordinator: ({ transform, options }) => {
    const planned = new Set(options.planned);
    transform('pickles:filter', (pickles) => {
      const kept = pickles.filter(({ pickle }) => planned.has(keyOf(pickle.uri, pickle.location.line)));
      const found = difference(
        options.planned,
        kept.map(({ pickle }) => keyOf(pickle.uri, pickle.location.line)),
      );
      if (found !== null) {
        throw Object.assign(new Error(`test:files: Cucumber did not parse the plan: ${describe(found)}`), {
          code: PLAN_NOT_PARSED,
        });
      }
      return kept;
    });
  },
};
