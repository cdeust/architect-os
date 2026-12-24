import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { committedLauncherTarget } from '../src/planning-target.js';
import { commitAllInFixture, gitInFixture } from './git-fixture.js';

const TARGET = join('tools', 'deliver', 'targets', 'architect-os.json');
/** The target this repository commits for itself, as the tree the scenario runs in holds it. */
const OWN_TARGET = fileURLToPath(
  new URL('../../../tools/deliver/targets/architect-os.json', import.meta.url),
);

/** What a scenario changes in that target. */
interface LauncherTarget {
  requires: { step: { checks: unknown } };
}

/**
 * A launcher checkout of the scenario's own, in the new directory `root` (a real path): a repository whose commit holds,
 * at the launcher's path, the bytes of the target this repository commits. Production reads it as it reads its own
 * checkout, through `committedLauncherTarget` (the same real path, the bytes of `HEAD`, journal §152), never through the
 * tree the scenario runs in: the copy of the mutation tool has no git directory, so its target would be read as a
 * description of the host, whose gate is refused (docs/design/journal/286.md). `change` writes another description than
 * this repository's before the commit.
 */
export function scenarioLauncher(root: string, change?: (target: LauncherTarget) => void) {
  const checkout = join(root, 'launcher');
  const launcherRoot = join(checkout, 'packages', 'sandbox');
  const target = join(checkout, TARGET);
  mkdirSync(launcherRoot, { recursive: true });
  mkdirSync(dirname(target), { recursive: true });
  const own = readFileSync(OWN_TARGET);
  if (change === undefined) writeFileSync(target, own);
  else {
    const changed = JSON.parse(own.toString('utf8')) as LauncherTarget;
    change(changed);
    writeFileSync(target, JSON.stringify(changed));
  }
  gitInFixture(checkout, ['init', '-q']);
  commitAllInFixture(checkout, 'the launcher');
  return { target, launcherTarget: () => committedLauncherTarget(launcherRoot) };
}
