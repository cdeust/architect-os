// Every feature file of the tree is played (journal §296). A feature file is played by a profile of cucumber.mjs that
// a workflow runs, or, as data, by the configuration of a fixture suite that names it; a feature file outside both is
// played by nobody and can stay red unseen, as bench/sbx/guest-contract.py did from 27 November to 18 December 2026
// (journal §295).
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, matchesGlob } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Given, ROOT, Then, stored } from './helpers.js';

/** What plays feature files: a profile of cucumber.mjs, or the configuration of a fixture suite, and its paths. */
interface Scope {
  readonly name: string;
  readonly paths: readonly string[];
}

/** The feature files, the scopes that play them, and the profiles the workflows run, as read from the tree. */
interface Played {
  readonly files: readonly string[];
  readonly scopes: readonly Scope[];
  readonly run: ReadonlySet<string>;
}

/** Neither a dependency, nor a build output, nor a hidden directory (a worktree under .claude holds a whole copy). */
const outsideTheTree = (name: string): boolean =>
  name === 'node_modules' || name === 'dist' || basename(name).startsWith('.');

/** The feature files of the tree, by a walk of the disk: the copy of the mutation tool has no git (journal §286). */
function featureFiles(): string[] {
  return globSync('**/*.feature', { cwd: ROOT, exclude: outsideTheTree }).sort();
}

/** The profile a `cucumber-js` command runs: its `--profile`, or the default one. */
const profileOf = (command: string): string => /--profile[ =]([\w-]+)/.exec(command)?.[1] ?? 'default';

/**
 * The profiles of cucumber.mjs that the workflows run: a `cucumber-js` command of a step, or an npm script that is one.
 * A comment runs nothing: it is left out.
 */
export function profilesRun(
  workflows: readonly string[],
  scripts: Readonly<Record<string, string>>,
): Set<string> {
  const run = new Set<string>();
  for (const workflow of workflows) {
    const commands = workflow
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    for (const [command] of commands.matchAll(/cucumber-js[^\n]*/g)) run.add(profileOf(command));
    for (const [, script = ''] of commands.matchAll(/npm run ([\w:-]+)/g)) {
      const body = Object.hasOwn(scripts, script) ? scripts[script]! : '';
      if (body.includes('cucumber-js')) run.add(profileOf(body));
    }
  }
  return run;
}

/** The feature files that no scope plays. */
export function unplayed(files: readonly string[], scopes: readonly Scope[]): string[] {
  return files.filter((file) => !scopes.some((scope) => scope.paths.some((glob) => matchesGlob(file, glob))));
}

/** The profiles of cucumber.mjs that the workflows run, each with its paths. */
async function runProfiles(run: ReadonlySet<string>): Promise<Scope[]> {
  const module = (await import(pathToFileURL(join(ROOT, 'cucumber.mjs')).href)) as Record<
    string,
    { paths?: string[] }
  >;
  return [...run].map((name) => ({ name, paths: module[name]?.paths ?? [] }));
}

/**
 * The fixture suites: each `generate.cucumber.mjs` under a `fixtures` directory, with the specs its profiles name.
 * Those specs are data that scenarios of the tree run, red on purpose (a failed, a pending, an undefined step).
 */
async function fixtureSuites(): Promise<Scope[]> {
  const configurations = globSync('**/fixtures/**/generate.cucumber.mjs', {
    cwd: ROOT,
    exclude: outsideTheTree,
  });
  const suites: Scope[] = [];
  for (const configuration of configurations) {
    const profiles = (await import(pathToFileURL(join(ROOT, configuration)).href)) as Record<
      string,
      { paths?: string[] }
    >;
    const paths = Object.values(profiles).flatMap((profile) => profile.paths ?? []);
    suites.push({ name: configuration, paths: paths.map((path) => join(dirname(configuration), path)) });
  }
  return suites;
}

Given(
  'the feature files of the tree, the profiles the workflows run and the fixture suites',
  async function () {
    const workflows = globSync('.github/workflows/*.yml', { cwd: ROOT }).map((file) =>
      readFileSync(join(ROOT, file), 'utf8'),
    );
    const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const run = profilesRun(workflows, scripts);
    const scopes = [...(await runProfiles(run)), ...(await fixtureSuites())];
    this.state['played'] = { files: featureFiles(), scopes, run } satisfies Played;
  },
);

const played = (world: Parameters<typeof stored>[0]): Played => stored<Played>(world, 'played');

Then('the workflows run the default profile and the live profile', function () {
  const { run } = played(this);
  assert.ok(run.has('default') && run.has('live'), `profiles run: ${[...run].join(', ')}`);
});

Then('every feature file is played by a profile a workflow runs or named by a fixture suite', function () {
  const { files, scopes } = played(this);
  assert.ok(files.length > 0, 'the tree holds no feature file');
  assert.deepEqual(unplayed(files, scopes), [], 'feature files that no workflow plays');
});

Then('a feature file outside every played scope is refused', function () {
  const scopes = [{ name: 'default', paths: ['features/**/*.feature'] }];
  assert.deepEqual(unplayed(['features/a/b.feature', 'bench/c/d.feature'], scopes), ['bench/c/d.feature']);
});

Then('a profile that only a comment names is not run', function () {
  const workflow = [
    '    # cucumber-js --profile sbx',
    '    run: npm run probe',
    '    run: npm run live',
  ].join('\n');
  const run = profilesRun([workflow], { probe: 'node probe.mjs', live: 'cucumber-js --profile live' });
  assert.deepEqual([...run], ['live']);
});
