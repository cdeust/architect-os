import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitAllInFixture, gitInFixture } from '../../packages/sandbox/features/git-fixture.js';
import { create } from '../../packages/sandbox/features/steps/bound-run.js';
import { diskName } from '../../packages/sandbox/src/step-outputs.js';
import type { ArchitectWorld } from '../support/world.js';
import { Given, stored, Then, When } from './helpers.js';

interface Pass {
  readonly step: string;
  readonly kept: { readonly run: string; readonly files: Record<string, string> };
  readonly record: {
    readonly sessions: readonly { role: string; name: string; completed: boolean }[];
  };
}

interface Refused {
  readonly review: string;
  readonly pass: Pass;
  readonly worktree: string;
  readonly parent: string;
  readonly output: string;
  readonly streams: string;
  readonly env: Record<string, string>;
  kept?: string[];
}

interface RefusedBuild {
  unservedSession(pass: Pass): unknown;
  keepRefusedBuild(
    build: { base: string; parent: string; worktree: string },
    refused: readonly { pass: Pass; line: object }[],
    output: string,
  ): string[];
}

const VERDICT = 'The verdict of this review.\n';
const refusedPass = (world: ArchitectWorld) => stored<Refused>(world, 'refused pass');

/** Calls the script of the job as one of its processes would: its runtime root and its run are those of the scenario. */
async function inTheJob<T>({ env }: Refused, call: (script: RefusedBuild) => T): Promise<T> {
  const script = (await import(
    new URL('../../scripts/refused-build.mjs', import.meta.url).href
  )) as RefusedBuild;
  const before = { ...process.env };
  Object.assign(process.env, env);
  try {
    return call(script);
  } finally {
    for (const name of Object.keys(env)) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  }
}

Given('a refused pass whose review has a name of {int} letters', function (length: number) {
  const lab = realpathSync(mkdtempSync(join(tmpdir(), 'refused-pass-names-')));
  this.cleanups.push(() => rmSync(lab, { recursive: true, force: true }));
  const worktree = join(lab, 'worktree');
  mkdirSync(worktree);
  gitInFixture(worktree, ['init', '-q', '-b', 'step/change']);
  writeFileSync(join(worktree, 'plan.md'), 'The Plan.\n');
  commitAllInFixture(worktree, 'the Plan');
  const parent = gitInFixture(worktree, ['rev-parse', 'HEAD']).trim();
  writeFileSync(join(worktree, 'change.md'), 'The change.\n');
  commitAllInFixture(worktree, 'the refused pass');

  const { env, run } = create(join(lab, 'root'), 'rNames');
  const review = 'r'.repeat(length);
  const verdict = `review.${review}.verdict.json`;
  const retained = join(lab, 'root', 'state', 'steps', 'rNames', 'change');
  const streams = join(run, 'tmp', 'steps', 'change');
  for (const folder of [retained, streams]) mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const [name, text] of [
    [verdict, VERDICT],
    ['pass.commit.json', '{}\n'],
  ] as const)
    writeFileSync(join(retained, diskName(name)), text, { mode: 0o600 });
  const files = { [verdict]: createHash('sha256').update(VERDICT).digest('hex') };
  const sessions = [{ role: 'review', name: review, completed: false }];
  const pass = { step: 'change', kept: { run: 'rNames', files }, record: { sessions } };
  this.state['refused pass'] = {
    review,
    pass,
    worktree,
    parent,
    output: join(lab, 'refused-build'),
    streams,
    env,
  } satisfies Refused;
});

When('the job keeps the evidence of that pass', async function () {
  const refused = refusedPass(this);
  const { pass, worktree, parent, output } = refused;
  refused.kept = await inTheJob(refused, ({ keepRefusedBuild }) =>
    keepRefusedBuild({ base: 'change', parent, worktree }, [{ pass, line: {} }], output),
  );
});

Then('every file it says it kept is on the disk, the verdict of that review among them', function () {
  const { kept, output } = refusedPass(this);
  assert.ok(Array.isArray(kept), String(kept));
  assert.ok(kept.map((file) => readFileSync(join(output, file), 'latin1')).includes(VERDICT));
});

When('no model served that review', function () {
  const { review, streams } = refusedPass(this);
  const line = JSON.stringify({ type: 'result', api_error_status: 429 });
  writeFileSync(join(streams, diskName(`review.${review}.stream.jsonl`)), line + '\n');
});

Then('the job names that review and the incident {string}', async function (incident: string) {
  const refused = refusedPass(this);
  const said = await inTheJob(refused, ({ unservedSession }) => unservedSession(refused.pass));
  assert.deepEqual(said, { session: refused.review, incident });
});
