// The home of a scenario: the host authority directory (`~/.config/architect-os/step-admission`, where the issuer
// records the approval of a Plan and seals the receipts, journal §172) lives under it, never under the real one. Made
// once per scenario, so every run of `plan` and `admit` in the scenario sees the same; the root scenarios share it.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';

/** Structural view of the root World (features/support/world.ts); a component cannot import across projects. */
export interface HomeWorld {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

export function scenarioHome(world: HomeWorld): string {
  const made = world.state['admitHome'] as string | undefined;
  if (made !== undefined) return made;
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'aos-admit-home-')));
  const user = os.userInfo();
  const info = mock.method(os, 'userInfo', () => ({ ...user, homedir: home }));
  syncBuiltinESMExports();
  world.cleanups.push(() => {
    info.mock.restore();
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  });
  world.state['admitHome'] = home;
  return home;
}

/** The authority directory of the scenario home, as `stepAdmissionAuthority` names it. */
export function scenarioAuthority(world: HomeWorld): string {
  return join(scenarioHome(world), '.config', 'architect-os', 'step-admission');
}
