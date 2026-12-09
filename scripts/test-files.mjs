// `npm run test:files -- <feature path or path:line>...`: runs exactly the named features, never the suite.
// The default profile of cucumber.mjs has paths and Cucumber adds the paths of the command line to those of the
// profile (see the comment above the `replay` profile in cucumber.mjs), so `cucumber-js <file>` runs everything.
// The `files` profile has none; this script refuses every argument that is not an existing .feature file, with an
// optional :line, and refuses zero arguments, so no input can fall back to the whole suite. It writes no Gate report.
import './require-run.mjs';
import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfiguration, loadSources, runCucumber } from '@cucumber/cucumber/api';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The refusal of an argument, or null; the scope handed to Cucumber is the argument itself. */
export function refusal(argument, root) {
  const match = /^(.+?\.feature)(?::([1-9][0-9]*))?$/.exec(argument);
  if (match === null) return 'is not a .feature path, with an optional :line';
  const path = resolve(root, match[1]);
  const inside = relative(root, path);
  if (inside.startsWith('..') || isAbsolute(inside)) return 'is outside the repository';
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return 'does not exist';
  }
  return stat.isFile() ? null : 'is not a file';
}

async function main(argv) {
  if (argv.length === 0) {
    process.stderr.write(
      'test:files: name at least one feature path, or path:line; it never runs the suite\n',
    );
    return 2;
  }
  for (const argument of argv) {
    const reason = refusal(argument, ROOT);
    if (reason !== null) {
      process.stderr.write(`test:files: ${JSON.stringify(argument)} ${reason}\n`);
      return 2;
    }
  }
  const environment = { cwd: ROOT, stdout: process.stdout, stderr: process.stderr, env: process.env };
  const { runConfiguration } = await loadConfiguration(
    { profiles: ['files'], provided: { paths: argv } },
    environment,
  );
  const { plan, errors } = await loadSources(runConfiguration.sources, environment);
  if (errors.length > 0 || plan.length === 0) {
    process.stderr.write('test:files: the named features hold no scenario to run\n');
    return 2;
  }
  const { success } = await runCucumber(runConfiguration, environment);
  return success ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
