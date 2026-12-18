import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Given, Then, When } from '@cucumber/cucumber';
import type { CodeGraphResult } from '../../tools/plan/src/domain/code-graph.js';
import { productionCodeGraph } from '../../tools/plan/src/main.js';

interface World {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

const STAND_IN = fileURLToPath(new URL('../fixtures/codebase/stand-in-codebase.mjs', import.meta.url));

/** Every file under `root`, relative and sorted, with its content: what the host compares before and after. */
function snapshot(root: string): Record<string, string> {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  return Object.fromEntries(walk(root).map((file) => [relative(root, file), readFileSync(file, 'utf8')]));
}

/** The private graph folders the production composition makes under the tmp of the run. */
const graphFolders = (): string[] =>
  readdirSync(join(process.env['ARCHITECT_OS_RUN_DIR']!, 'tmp')).filter((name) =>
    name.startsWith('code-graph-'),
  );

Given(
  'a repository holding {string} and a stand-in Codebase pinned for this platform',
  function (this: World, files: string) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-cb-srt-')));
    this.cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, 'repo');
    for (const file of files.split(', ')) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), `content of ${file}\n`);
    }
    const digest = createHash('sha256').update(readFileSync(STAND_IN)).digest('hex');
    const target = `${process.platform}-${process.arch}`;
    const pins = join(root, 'codebase-pins');
    writeFileSync(
      pins,
      `0.15.0 ${target} ai-architect-mcp-codebase-stand-in.tar.gz ${'a'.repeat(64)} ${digest}\n`,
    );
    this.state['srt-graph'] = { repo, pins, before: snapshot(repo), folders: graphFolders() };
  },
);

When(
  'the production code graph reads that repository under srt',
  { timeout: 90_000 },
  async function (this: World) {
    const { repo, pins } = this.state['srt-graph'] as { repo: string; pins: string };
    this.state['srt-read'] = await (await productionCodeGraph(STAND_IN, pins)).files(repo);
  },
);

Then('the code graph under srt holds exactly {string}', function (this: World, files: string) {
  const read = this.state['srt-read'] as CodeGraphResult;
  assert.equal(read.status, 'ok', JSON.stringify(read));
  if (read.status === 'ok') assert.deepEqual(read.graph.files, files.split(', '));
});

Then('the repository read under srt holds exactly what it held before', function (this: World) {
  const { repo, before } = this.state['srt-graph'] as { repo: string; before: Record<string, string> };
  assert.deepEqual(snapshot(repo), before);
});

Then('no graph folder is left under the tmp of the run', function (this: World) {
  const { folders } = this.state['srt-graph'] as { folders: string[] };
  assert.deepEqual(graphFolders(), folders);
});
