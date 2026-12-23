import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { After } from '@cucumber/cucumber';
import { Given, ROOT, Then, When } from './helpers.js';

// features/repository/hosted-spec.feature: the installation of the pinned Spec, from a stand-in of the file host.

interface Producer {
  readonly commit: string;
  readonly files: Record<string, { bytes: number; sha256: string }>;
}
const { installSpec } = (await import(pathToFileURL(join(ROOT, 'scripts/spec-producer.mjs')).href)) as {
  installSpec(root: string, producer: Producer): Promise<void>;
};

const COMMIT = 'a'.repeat(40);
const BASE = `https://raw.githubusercontent.com/cdeust/ai-architect-mcp-spec/${COMMIT}/`;
const PINNED: Readonly<Record<string, string>> = {
  'mcp-server/index.js': 'pinned server',
  'mcp-server/package.json': '{}',
  'packages/skill/skill-config.json': '{"pinned":true}',
};
const producer = (commit: string): Producer => ({
  commit,
  files: Object.fromEntries(
    Object.entries(PINNED).map(([path, text]) => [
      path,
      { bytes: Buffer.byteLength(text), sha256: hash('sha256', text) },
    ]),
  ),
});

interface Trial {
  readonly folder: string;
  readonly earlier: Record<string, string>;
  downloads: number;
  refusal?: string;
}
let trial: Trial | undefined;
const current = (): Trial => {
  assert.ok(trial);
  return trial;
};
After(() => {
  if (trial) rmSync(trial.folder, { recursive: true, force: true });
  trial = undefined;
});

/** Every file under `root`, by its path. */
function held(root: string): Record<string, string> {
  const names = readdirSync(root, { recursive: true, encoding: 'utf8' }).sort();
  const files = names.filter((name) => statSync(join(root, name)).isFile());
  return Object.fromEntries(files.map((name) => [name, readFileSync(join(root, name), 'utf8')]));
}

Given(
  'a Spec installation of another pin, which holds {string} and {string}',
  (first: string, second: string) => {
    const folder = mkdtempSync(join(tmpdir(), 'spec-producer-'));
    const earlier = { [first]: 'earlier server', [second]: 'earlier file' };
    for (const [path, text] of Object.entries(earlier)) {
      const file = join(folder, 'spec', path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    trial = { folder, earlier, downloads: 0 };
  },
);

/** Install over a stand-in of the file host, whose last file is what `last` answers. */
async function install(commit: string, last?: () => Response): Promise<void> {
  const of = current();
  const network = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = String(url).replace(BASE, '');
    assert.ok(path in PINNED, String(url));
    assert.deepEqual(init, { redirect: 'error' });
    of.downloads++;
    return last && path === Object.keys(PINNED).at(-1) ? last() : new Response(PINNED[path]);
  };
  try {
    await installSpec(join(of.folder, 'spec'), producer(commit));
  } catch (error) {
    of.refusal = (error as Error).message;
  } finally {
    globalThis.fetch = network;
  }
}
When('the pinned Spec is installed', () => install(COMMIT));
When(/^the pinned Spec is installed and its last file is (.+)$/, (response: string) =>
  response === 'of a pin moved'
    ? install('main')
    : install(COMMIT, () =>
        response === 'unavailable' ? new Response(null, { status: 503 }) : new Response('{"pinned":fals}'),
      ),
);

Then('the installation holds the pinned files alone, private, after {int} downloads', (downloads: number) => {
  const { folder, refusal, downloads: made } = current();
  assert.deepEqual([refusal, made, readdirSync(folder)], [undefined, downloads, ['spec']]);
  assert.deepEqual(held(join(folder, 'spec')), PINNED);
  for (const path of ['', 'mcp-server', 'packages/skill'])
    assert.equal(statSync(join(folder, 'spec', path)).mode & 0o777, 0o700, path);
  for (const path of Object.keys(PINNED))
    assert.equal(statSync(join(folder, 'spec', path)).mode & 0o777, 0o600, path);
});
Then('it is refused with {string}, and the earlier installation is as it was, alone', (refusal: string) => {
  const of = current();
  assert.equal(of.refusal, refusal);
  assert.deepEqual(readdirSync(of.folder), ['spec']);
  assert.deepEqual(held(join(of.folder, 'spec')), of.earlier);
});
