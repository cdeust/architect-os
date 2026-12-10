import assert from 'node:assert/strict';
import { loadConfiguration, loadSources } from '@cucumber/cucumber/api';
import fs, { globSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { matchesGlob, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { Given, ROOT, Then, stored } from './helpers.js';

/**
 * The profiles of cucumber.mjs as far as the guard needs them (node_modules/@cucumber/cucumber/lib/configuration/types.d.ts):
 * `tags` and `name` are filters, `retry` and `strict` are run options, `paths` the scope.
 */
interface Profile {
  paths: string[];
  tags?: string;
  name?: string[];
  retry?: number;
  strict?: boolean;
  [key: string]: unknown;
}
interface Profiles {
  default: Profile;
  mutation: Profile;
}

const GateSchema = z.object({
  features: z.object({ include: z.array(z.string()), exclude: z.array(z.string()) }),
});

/** Feature files selected by the gate globs (tools/test-gate/gate.json "features"), hidden directories left out. */
function gateFeatureFiles(): string[] {
  const { features } = GateSchema.parse(
    JSON.parse(readFileSync(join(ROOT, 'tools/test-gate/gate.json'), 'utf8')),
  );
  const files = globSync(features.include, {
    cwd: ROOT,
    exclude: (name) => name === 'node_modules' || name.startsWith('.'),
  });
  return files.sort();
}

const covers = (profile: Profile, file: string): boolean =>
  profile.paths.some((glob) => matchesGlob(file, glob));

function assertPlainScope(profile: Profile): void {
  assert.equal(profile.tags, undefined, 'the default profile must not have tags');
  assert.equal(profile.name, undefined, 'the default profile must not have a name filter');
  assert.equal(profile.retry, 0, 'retry must be 0');
  assert.equal(profile.strict, true, 'strict must be true');
}

function assertCoversGate(profile: Profile): void {
  const files = gateFeatureFiles();
  assert.ok(files.length > 0, 'the gate globs select no feature file');
  const missing = files.filter((file) => !covers(profile, file));
  assert.deepEqual(missing, [], 'feature files of the gate outside the profile paths');
}

/** The two areas the mutation profile leaves out (cucumber.mjs says why). */
const NOT_MUTATION_AREAS = ['repository', 'arch'];

function assertMutationScope(base: Profile, mutation: Profile): void {
  const { paths: _basePaths, format: _baseFormat, ...baseRest } = base;
  const { paths: _mutationPaths, format: _mutationFormat, ...mutationRest } = mutation;
  assert.deepEqual(mutationRest, baseRest, 'the mutation profile changes a runner option');
  for (const file of gateFeatureFiles()) {
    const expected =
      covers(base, file) && !NOT_MUTATION_AREAS.some((area) => file.startsWith(`features/${area}/`));
    assert.equal(covers(mutation, file), expected, `mutation profile scope of ${file}`);
  }
}

Given('the committed cucumber configuration', async function () {
  const module = (await import(pathToFileURL(join(ROOT, 'cucumber.mjs')).href)) as Record<string, Profile>;
  assert.ok(
    module['default'] !== undefined && module['mutation'] !== undefined,
    'default and mutation profiles',
  );
  this.state['profiles'] = { default: module['default'], mutation: module['mutation'] } satisfies Profiles;
});

Given('the committed Stryker configuration', async function () {
  const module = (await import(pathToFileURL(join(ROOT, 'stryker.config.mjs')).href)) as { default: unknown };
  this.state['stryker'] = module.default;
});

const profiles = (world: Parameters<typeof stored>[0]): Profiles => stored<Profiles>(world, 'profiles');

Then('its default profile has no tags, no name, retry 0 and strict', function () {
  assertPlainScope(profiles(this).default);
});

Then('its default profile covers every feature file of the gate', function () {
  assertCoversGate(profiles(this).default);
});

Then('its mutation profile keeps the default runner options and writes its own admitted report', function () {
  const { default: base, mutation } = profiles(this);
  const { paths: _a, format: baseFormat, ...baseRest } = base;
  const messages = join(process.env.ARCHITECT_OS_RUN_DIR!, 'reports');
  assert.deepEqual(baseFormat, ['message:' + join(messages, 'cucumber.ndjson'), 'progress']);
  const { paths: _b, format: mutationFormat, ...mutationRest } = mutation;
  assert.deepEqual(mutationFormat, ['message:' + join(messages, 'mutation/cucumber.ndjson'), 'progress']);
  assert.deepEqual(mutationRest, baseRest);
  assertPlainScope(mutation);
});

Then(
  'its mutation profile covers every feature file of the default profile except those of features\\/repository and features\\/arch',
  function () {
    const { default: base, mutation } = profiles(this);
    assertMutationScope(base, mutation);
    for (const area of NOT_MUTATION_AREAS) {
      assert.ok(
        gateFeatureFiles().some((file) => file.startsWith(`features/${area}/`)),
        `features/${area} is empty`,
      );
    }
  },
);

Then('its scratch and JSON reporter belong to the admitted run', function () {
  const config = z
    .object({ tempDirName: z.string(), jsonReporter: z.object({ fileName: z.string() }) })
    .parse(stored(this, 'stryker'));
  const run = process.env.ARCHITECT_OS_RUN_DIR!;
  assert.equal(config.tempDirName, join(run, 'tmp', 'stryker'));
  assert.equal(
    config.jsonReporter.fileName,
    join(
      run,
      'reports/mutation',
      process.env.AOS_NATIVE_MUTATION_LOTS === '1' ? 'native.json' : 'mutation.json',
    ),
  );
});

Then(
  'its first run is bounded at the {int} minutes of replay.limitMs of the committed gate.json',
  function (minutes: number) {
    const config = z.object({ dryRunTimeoutMinutes: z.number() }).parse(stored(this, 'stryker'));
    const gate = z
      .object({ replay: z.object({ limitMs: z.number() }) })
      .parse(JSON.parse(readFileSync(join(ROOT, 'tools/test-gate/gate.json'), 'utf8')));
    // The number is written here so that a change of the ceiling is a decision read in the scenario too.
    assert.equal(gate.replay.limitMs, minutes * 60_000);
    assert.equal(config.dryRunTimeoutMinutes, minutes);
  },
);

Then('its cucumber runner profile is {string}', function (profile: string) {
  const config = z.object({ cucumber: z.object({ profile: z.string() }) }).parse(stored(this, 'stryker'));
  assert.equal(config.cucumber.profile, profile);
});

Then('a default profile with tags is rejected', function () {
  assert.throws(() => assertPlainScope({ ...profiles(this).default, tags: '@wip' }));
});

Then('a default profile with a name filter is rejected', function () {
  assert.throws(() => assertPlainScope({ ...profiles(this).default, name: ['a scenario'] }));
});

Then('a mutation profile that brings features\\/arch back is rejected', function () {
  const { default: base, mutation } = profiles(this);
  const broken = { ...mutation, paths: [...mutation.paths, 'features/arch/**/*.feature'] };
  assert.throws(() => assertMutationScope(base, broken));
});

Then('a mutation profile that also drops features\\/integration is rejected', function () {
  const { default: base, mutation } = profiles(this);
  const broken = {
    ...mutation,
    paths: mutation.paths.filter((glob) => !glob.startsWith('features/integration/')),
  };
  assert.notEqual(broken.paths.length, mutation.paths.length);
  assert.throws(() => assertMutationScope(base, broken));
});

Then(
  'prioritizing mutated components preserves every scenario of the independent catalogue',
  async function () {
    const { mutation } = profiles(this);
    const { mutationFeaturesFor } = (await import(pathToFileURL(join(ROOT, 'cucumber-paths.mjs')).href)) as {
      mutationFeaturesFor(files: string[]): string[];
    };
    const paths = mutationFeaturesFor([
      'tools/test-gate/canary/canary.ts',
      'tools/test-gate/src/infrastructure/gate.ts',
      'tools/test-gate/src/infrastructure/hosted-gate.ts',
      'tools/deliver/src/infrastructure/gh-forge.ts',
      'features/arch/should-not-enter.ts',
      'tools/.hidden/src/should-not-enter.ts',
    ]);
    assert.deepEqual(paths.slice(0, 7), [
      'tools/test-gate/features/configuration.feature',
      'tools/test-gate/features/replay-judgement.feature',
      'tools/test-gate/features/replay-admission.feature',
      'tools/test-gate/features/hosted.feature',
      'tools/test-gate/features/mutation-inventory.feature',
      'tools/test-gate/features/**/*.feature',
      'tools/deliver/features/**/*.feature',
    ]);
    assert.equal(
      paths.some((path) => path.includes('/.hidden/')),
      false,
    );
    const env = { cwd: ROOT };
    const { runConfiguration } = await loadConfiguration({ profiles: ['mutation'] }, env);
    const identities = async (scope: string[]) => {
      const { plan, errors } = await loadSources({ ...runConfiguration.sources, paths: scope }, env);
      assert.deepEqual(errors, []);
      return plan.map(({ uri, location }) => uri + ':' + location.line);
    };
    const standard = await identities(mutation.paths);
    const ordered = await identities(paths);
    assert.ok(ordered[0]?.startsWith('tools/test-gate/features/configuration.feature:'));
    const firstOf = (feature: string) =>
      ordered.findIndex((location) => location.startsWith(`tools/test-gate/features/${feature}.feature:`));
    assert.ok(firstOf('replay-admission') >= 0 && firstOf('replay-admission') < firstOf('hosted'));
    assert.ok(firstOf('hosted') < firstOf('replay'));
    assert.equal(new Set(ordered).size, ordered.length);
    assert.deepEqual(ordered.sort(), standard.sort());
  },
);

Then('only a Cucumber profile that writes a Gate report resolves its path', async function () {
  const directory = join(process.env.ARCHITECT_OS_RUN_DIR!, 'reports');
  const report = join(directory, 'independent.ndjson');
  const location = 'packages/sandbox/features/gate-reports.feature:3';
  const mkdir = fs.mkdirSync;
  let attempts = 0;
  const unavailable = mock.method(fs, 'mkdirSync', (path: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
    if (path === directory) {
      attempts++;
      throw Object.assign(new Error('reports unavailable'), { code: 'ENOSPC' });
    }
    return mkdir(path, options);
  });
  syncBuiltinESMExports();
  try {
    const { runConfiguration } = await loadConfiguration(
      {
        profiles: ['replay'],
        provided: { paths: [location], format: ['message:' + report] },
      },
      { cwd: ROOT },
    );
    const { plan, errors } = await loadSources(runConfiguration.sources, { cwd: ROOT });
    assert.deepEqual(errors, []);
    assert.deepEqual(
      plan.map(({ uri, location }) => uri + ':' + location.line),
      [location],
    );
    assert.deepEqual(runConfiguration.formats.files, { [report]: 'message' });
    const live = await loadConfiguration({ profiles: ['live'] }, { cwd: ROOT });
    assert.deepEqual(live.runConfiguration.formats.files, {});
    assert.equal(attempts, 0);
    for (const profile of ['default', 'macos', 'mutation']) {
      const before: number = attempts;
      await assert.rejects(loadConfiguration({ profiles: [profile] }, { cwd: ROOT }));
      assert.ok(attempts > before, profile);
    }
  } finally {
    unavailable.mock.restore();
    syncBuiltinESMExports();
  }
  for (const [profile, filename] of [
    ['default', 'cucumber.ndjson'],
    ['macos', 'cucumber.ndjson'],
    ['mutation', 'mutation/cucumber.ndjson'],
  ] as const) {
    const { runConfiguration } = await loadConfiguration({ profiles: [profile] }, { cwd: ROOT });
    assert.deepEqual(runConfiguration.formats.files, { [join(directory, filename)]: 'message' });
  }
});
