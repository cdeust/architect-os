import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The three texts of one view: what the base gives, and what each of two branches regenerated from it. */
export interface Branches {
  base: string;
  ours: string;
  theirs: string;
}

/** What git makes of the three: its exit status, 0 merged, the number of conflicts otherwise, and the text it gives. */
export function gitMerge(texts: Branches): { status: number | null; merged: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aos-view-merge-'));
  try {
    for (const [name, text] of Object.entries(texts)) writeFileSync(join(dir, `${name}.svg`), text);
    const run = spawnSync('git', ['merge-file', '-p', 'ours.svg', 'base.svg', 'theirs.svg'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.ifError(run.error);
    return { status: run.status, merged: run.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
