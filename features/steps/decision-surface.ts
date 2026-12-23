import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, Then } from './helpers.js';
import { git } from './rattle-proof.js';

/** The programs and their tables, by their folder; the two scripts of the CI that read and ask them; their proof; and the reader in TypeScript, by the names that its package gives its files. */
const NAMES = /rattle\/|['"]rattle['"]|\b(?:decisions|admit)\.py\b|\bgate-proof\.yml\b|#workflow-programs\//;
const DESCRIBES = /^docs\/|\.md$|(?:^|\/)features\/|^tools\/watch\/scans\.json$/;

/** The committed files that name the decisions and that no path of the list holds. */
function leftOut(list: readonly string[]): string[] {
  return git(ROOT, 'ls-files', '-z')
    .split('\0')
    .filter((file) => file !== '' && !DESCRIBES.test(file))
    .filter((file) => !list.some((path) => file === path || file.startsWith(`${path}/`)))
    .filter((file) => NAMES.test(readFileSync(join(ROOT, file), 'latin1')));
}
const committed = (): string[] =>
  JSON.parse(readFileSync(join(ROOT, 'rattle/surface.json'), 'utf8')) as string[];

Then('each committed file that names the decisions is under a path of rattle\\/surface.json', () => {
  assert.deepEqual(leftOut(committed()), []);
});
Then(
  'a copy of rattle\\/surface.json without {string} leaves out a file that names the decisions',
  (path: string) => {
    const list = committed();
    assert.ok(list.includes(path), path);
    assert.notDeepEqual(leftOut(list.filter((held) => held !== path)), []);
  },
);
