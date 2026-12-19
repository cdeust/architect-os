// The check of the words of the host over the production sources of every component and over its fixtures (journal,
// §287). It reads source files and runs no production line in process, so it is in the area features/arch, outside the
// profile of the mutation (cucumber.mjs): on the copy the mutation tool makes, the sources are instrumented, and the
// check would judge another text.
import { Then } from '@cucumber/cucumber';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostWordsEscapes, ROOT } from './host-words-check.js';

/** Each TypeScript file under a directory, its own `node_modules` and builds left out. */
function typescript(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'dist'].includes(entry.name) ? [] : typescript(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** The production sources of each component the suite names (`cucumber-paths.mjs`): the `src` of each. */
async function sources(): Promise<string[]> {
  const { COMPONENTS } = (await import(pathToFileURL(join(ROOT, 'cucumber-paths.mjs')).href)) as {
    COMPONENTS: readonly string[];
  };
  const components = COMPONENTS.flatMap((component) =>
    component.endsWith('/*')
      ? readdirSync(join(ROOT, component.slice(0, -2)), { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(component.slice(0, -2), entry.name))
      : [component],
  );
  return components
    .map((component) => join(ROOT, component, 'src'))
    .filter((directory) => existsSync(directory))
    .flatMap(typescript);
}

Then(
  'the check of the words of the host finds nothing in the production sources, but in {string}',
  async function (allowed: string) {
    assert.deepEqual(hostWordsEscapes(await sources(), allowed.split(', ')), []);
  },
);

/** A source of the fixtures of the check of the words of the host. */
const fixture = (name: string) => join(ROOT, 'features/fixtures/host-words', name);

Then('the check of the words of the host refuses the source {string}', function (name: string) {
  assert.notDeepEqual(hostWordsEscapes([fixture(name)], []), []);
});

Then('the check of the words of the host finds nothing in the sources {string}', function (names: string) {
  assert.deepEqual(hostWordsEscapes(names.split(', ').map(fixture), []), []);
});
