// `npm run test:files -- <feature path or path:line>...`: runs exactly the named scenarios, never the suite.
// The default profile of cucumber.mjs has paths and Cucumber adds the paths of the command line to those of the
// profile (see the comment above the `replay` profile in cucumber.mjs), so `cucumber-js <file>` runs everything.
//
// No argument is handed to Cucumber as it was typed: Cucumber reads a path as a glob (`features/x[1].feature` selects
// `features/x1.feature`), a basename that starts with `@` as a rerun list, and merges a whole file named with a line of
// the same file into that line, without a word for a line that selects nothing. The script therefore builds a closed
// plan first: each selector is a literal path, identified by the real path it reaches (a link or another case of the
// name is followed, the real path must be a .feature file under the real root, and a hard link named with its other
// path is refused), read and parsed here with the @cucumber/gherkin that Cucumber pins, and
// resolved to its own pickles (a whole file: all of them; a line: the pickles whose scenario line or example-row line
// it is, so the header line of a Scenario Outline selects all its rows). A selector that resolves to nothing is
// refused by name, before Cucumber starts. The selectors combine by union: a scenario named twice runs once, and a
// whole file named with one of its lines runs the whole file. Cucumber is then given the files as escaped globs and no
// line, and its plugin (scripts/test-files-plugin.mjs) keeps exactly the planned pickles, by URI and line; before the run, `loadSources` must
// resolve those globs to the named files and hold every planned pickle; after it, the executed pickles must be the
// planned ones. The `files` profile has no paths; zero arguments is refused, so no input can fall back to the suite.
// It writes no report: the script gives Cucumber its one format, progress on stdout, whatever the profile names.
// Exit: 0 every planned scenario ran and passed; 1 a scenario failed, or the run was not the plan, or the support code
// failed (a step file that does not load, with its stack, as cucumber-js exits); 2 an input refused by name, nothing run
// (an argument, a file the filesystem would not give, a selector that selects nothing, a name Cucumber cannot read
// literally).
import './require-run.mjs';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateMessages } from '@cucumber/gherkin';
import { IdGenerator, SourceMediaType } from '@cucumber/messages';
import { loadConfiguration, loadSources, runCucumber } from '@cucumber/cucumber/api';
import { escape } from 'glob';
import { PLAN_NOT_PARSED, describe, difference, keyOf } from './test-files-plugin.mjs';

// The real path of the root: Cucumber writes each pickle's URI relative to its `cwd`, so the plan, the paths it is
// given and that `cwd` must all be real paths, or a planned key would never meet a parsed one.
const ROOT = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));

/**
 * A selector `{ uri, line, file, text }` (line null for a whole file), or `{ reason }` for an argument that is refused.
 * `root` is the real path of the repository. A file is identified by its real path (`realpathSync.native`: links
 * followed, and on a filesystem that folds case the case of the disk), never by how it was typed: a name given through
 * a link, or in another case, is accepted under the real path it reaches, and refused when that real path is not a
 * `.feature` file under the root. `uri` is that real path, relative to the root, as Cucumber writes it; `file` is its
 * device and inode, so that two real paths of one file (a hard link) are told apart from two files; `text` is what the
 * file holds. Every access to the filesystem that judges an argument is made here, and every error it raises is a
 * refusal of that argument by name: ENOENT is a path that does not exist, any other code (EACCES, ENOTDIR, ELOOP...)
 * is named as it is, never a stack and never an exit of 1, the code of a failed scenario.
 */
export function selectorOf(argument, root) {
  const match = /^(.+?\.feature)(?::([1-9][0-9]*))?$/.exec(argument);
  if (match === null) return { reason: 'is not a .feature path, with an optional :line' };
  const path = resolve(root, match[1]);
  let real;
  try {
    real = realpathSync.native(path);
  } catch (error) {
    // Only the wording of a path that reaches nothing is lexical; what exists is judged by its real path alone.
    if (error.code !== 'ENOENT') return { reason: unreachable(error) };
    return { reason: outside(relative(root, path)) ? 'is outside the repository' : 'does not exist' };
  }
  const uri = relative(root, real);
  if (outside(uri)) return { reason: 'is outside the repository' };
  if (!uri.endsWith('.feature')) return { reason: 'is not a .feature path, with an optional :line' };
  let stat;
  let text;
  try {
    stat = statSync(real);
    if (!stat.isFile()) return { reason: 'is not a file' };
    text = readFileSync(real, 'utf8');
  } catch (error) {
    return { reason: unreachable(error) };
  }
  return {
    uri,
    line: match[2] === undefined ? null : Number(match[2]),
    file: `${stat.dev}:${stat.ino}`,
    text,
  };
}

/** The refusal of a path the filesystem would not give: its error code, or its message when it has none. */
const unreachable = (error) => `cannot be read: ${error.code ?? error.message}`;

/** Whether a path relative to the root leaves it (an entry of the root named `..x` does not). */
const outside = (uri) => uri === '..' || uri.startsWith(`..${sep}`) || isAbsolute(uri);

/**
 * The refusal of two selectors that name one file under two real paths (a hard link), or null: Cucumber would parse
 * and run it once for each path.
 */
export function sameFile(selectors) {
  const uriOf = new Map();
  for (const { argument, uri, file } of selectors) {
    const seen = uriOf.get(file);
    if (seen !== undefined && seen.uri !== uri)
      return `${JSON.stringify(argument)} names the file of ${JSON.stringify(seen.argument)} under another path`;
    if (seen === undefined) uriOf.set(file, { argument, uri });
  }
  return null;
}

/**
 * The path Cucumber reads as this absolute file alone (lib/paths/paths.js of @cucumber/cucumber 12.9.0): a glob, read
 * with `windowsPathsNoEscape`, so its magic characters are wrapped in a class by glob's own `escape`; and a basename
 * that starts with `@` is a rerun list, so that `@` is wrapped too. Braces are expanded before any class is read and
 * cannot be written literally: the check of `loadSources` in `main` refuses such a file by name.
 */
export function literalPath(path) {
  const escaped = escape(path, { windowsPathsNoEscape: true, magicalBraces: true });
  const slash = escaped.lastIndexOf('/');
  return escaped[slash + 1] === '@'
    ? `${escaped.slice(0, slash + 1)}[@]${escaped.slice(slash + 2)}`
    : escaped;
}

/**
 * The pickles of one feature text, each with its key and the lines that select it, as Cucumber's line filter reads
 * them (lib/pickle_filter.js and lib/formatter/helpers/gherkin_document_parser.js of @cucumber/cucumber 12.9.0): the
 * line of its scenario and, for a row of a Scenario Outline, the line of that row. `{ error }` when the text does not
 * parse.
 */
export function picklesOf(text, uri, defaultDialect) {
  const envelopes = generateMessages(text, uri, SourceMediaType.TEXT_X_CUCUMBER_GHERKIN_PLAIN, {
    defaultDialect,
    includeGherkinDocument: true,
    includePickles: true,
    includeSource: false,
    newId: IdGenerator.incrementing(),
  });
  const failed = envelopes.find((envelope) => envelope.parseError !== undefined);
  if (failed !== undefined) return { error: failed.parseError.message };
  const lines = new Map();
  const scenarios = (children) =>
    children.flatMap((child) =>
      child.rule !== undefined
        ? scenarios(child.rule.children)
        : child.scenario !== undefined
          ? [child.scenario]
          : [],
    );
  const feature = envelopes.find((envelope) => envelope.gherkinDocument !== undefined)?.gherkinDocument
    .feature;
  for (const scenario of scenarios(feature?.children ?? [])) {
    lines.set(scenario.id, scenario.location.line);
    for (const examples of scenario.examples) {
      for (const row of examples.tableBody) lines.set(row.id, row.location.line);
    }
  }
  const pickles = envelopes
    .filter((envelope) => envelope.pickle !== undefined)
    .map(({ pickle }) => ({
      key: keyOf(uri, pickle.location.line),
      lines: new Set(pickle.astNodeIds.map((id) => lines.get(id)).filter((line) => line !== undefined)),
    }));
  return { pickles };
}

/**
 * The closed plan of the selectors: the sorted keys of the union of what each selects, or the refusal of the first
 * selector that selects nothing. `picklesOfUri` gives the pickles of a named file, or `{ error }`.
 */
export function planOf(selectors, picklesOfUri) {
  const planned = new Set();
  for (const { argument, uri, line } of selectors) {
    const parsed = picklesOfUri(uri);
    if (parsed.error !== undefined)
      return { refused: `${JSON.stringify(argument)} does not parse: ${parsed.error}` };
    const selected = parsed.pickles.filter((pickle) => line === null || pickle.lines.has(line));
    if (selected.length === 0) {
      return {
        refused:
          line === null
            ? `${JSON.stringify(argument)} holds no scenario`
            : `${JSON.stringify(argument)} selects no scenario: line ${line} is neither a scenario nor an example row`,
      };
    }
    for (const pickle of selected) planned.add(pickle.key);
  }
  return { planned: [...planned].sort() };
}

/** The formats of every run of this command (IRunOptionsFormats, lib/api/types.d.ts of @cucumber/cucumber 12.9.0). */
export const STDOUT_ONLY = { stdout: 'progress', files: {}, publish: false, options: {} };

async function main(argv) {
  if (argv.length === 0) {
    process.stderr.write(
      'test:files: name at least one feature path, or path:line; it never runs the suite\n',
    );
    return 2;
  }
  const selectors = [];
  for (const argument of argv) {
    const selector = selectorOf(argument, ROOT);
    if (selector.reason !== undefined) {
      process.stderr.write(`test:files: ${JSON.stringify(argument)} ${selector.reason}\n`);
      return 2;
    }
    selectors.push({ argument, ...selector });
  }
  const twice = sameFile(selectors);
  if (twice !== null) {
    process.stderr.write(`test:files: ${twice}\n`);
    return 2;
  }
  const environment = { cwd: ROOT, stdout: process.stdout, stderr: process.stderr, env: process.env };
  const { runConfiguration } = await loadConfiguration({ profiles: ['files'] }, environment);
  // The text each selector read when it was judged: the plan reads no file of its own, so no read can fail after it.
  const texts = new Map(selectors.map(({ uri, text }) => [uri, text]));
  const parsed = new Map();
  const picklesOfUri = (uri) => {
    if (!parsed.has(uri)) {
      parsed.set(uri, picklesOf(texts.get(uri), uri, runConfiguration.sources.defaultDialect));
    }
    return parsed.get(uri);
  };
  const plan = planOf(selectors, picklesOfUri);
  if (plan.refused !== undefined) {
    process.stderr.write(`test:files: ${plan.refused}\n`);
    return 2;
  }
  const uris = [...new Set(selectors.map(({ uri }) => uri))].sort();
  // Whole files, each as a path Cucumber reads as itself alone; Cucumber is given no line (its line filter keys on
  // the unexpanded string, never on the path a glob resolved to).
  const sources = {
    ...runConfiguration.sources,
    paths: uris.map((uri) => literalPath(resolve(ROOT, uri))),
    names: [],
    tagExpression: '',
  };
  let preview;
  try {
    preview = await loadSources(sources, environment);
  } catch (error) {
    process.stderr.write(
      `test:files: Cucumber does not resolve the named files literally: ${error.message}\n`,
    );
    return 2;
  }
  const previewUris = [...new Set(preview.plan.map(({ uri }) => uri))].sort();
  const previewKeys = preview.plan.map(({ uri, location }) => keyOf(uri, location.line));
  const unresolved = difference(uris, previewUris);
  const unparsed = difference(
    plan.planned,
    previewKeys.filter((key) => plan.planned.includes(key)),
  );
  if (preview.errors.length > 0 || unresolved !== null || unparsed !== null) {
    process.stderr.write(
      `test:files: Cucumber does not resolve the named files literally: ${
        unresolved !== null
          ? describe(unresolved)
          : unparsed !== null
            ? describe(unparsed)
            : preview.errors[0].message
      }\n`,
    );
    return 2;
  }
  const pickles = new Map();
  const testCases = new Map();
  const executed = [];
  let success;
  try {
    ({ success } = await runCucumber(
      {
        ...runConfiguration,
        sources,
        // The one format of this command, set here and never read from the profile: progress on stdout, no file, no
        // publication. A profile (or a local copy of it) that names a file formatter or asks to publish changes nothing.
        formats: STDOUT_ONLY,
        plugins: {
          specifiers: [new URL('./test-files-plugin.mjs', import.meta.url).href],
          options: { testFiles: { planned: plan.planned } },
        },
      },
      environment,
      (envelope) => {
        if (envelope.pickle) pickles.set(envelope.pickle.id, envelope.pickle);
        if (envelope.testCase) testCases.set(envelope.testCase.id, envelope.testCase.pickleId);
        if (envelope.testCaseStarted && envelope.testCaseStarted.attempt === 0) {
          const pickle = pickles.get(testCases.get(envelope.testCaseStarted.testCaseId));
          executed.push(keyOf(pickle.uri, pickle.location.line));
        }
      },
    ));
  } catch (error) {
    // Only the plugin's own refusal is a refusal; any other failure (a step file that does not load) keeps its stack.
    if (error.cause?.code !== PLAN_NOT_PARSED) throw error;
    process.stderr.write(`${error.cause.message}\n`);
    return 2;
  }
  const ran = difference(plan.planned, executed);
  if (ran !== null) {
    process.stderr.write(`test:files: the run is not the plan: ${describe(ran)}\n`);
    return 1;
  }
  return success ? 0 : 1;
}

/** Whether this module is the entry of the process: started through a link, `argv[1]` is not its own path as written. */
const isEntry = () => {
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isEntry()) {
  process.exitCode = await main(process.argv.slice(2));
}
