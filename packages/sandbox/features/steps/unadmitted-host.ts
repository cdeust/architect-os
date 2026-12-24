// The production host of a Step before its admission: the readers that need the target the admission binds refuse,
// each by the same name (target-skills.feature, review-policy.feature, review-report.feature). So do its sessions and its
// checks, once the clock of the machine lets them start (step-host.feature).
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { stepDependencies, type StepDependencies } from '../../src/step-tool.js';
import type { SandboxWorld } from './helpers.js';

/**
 * The dependencies of the production host of a Step in an empty folder, no admission played; `endsAt` is the hour its
 * machine is taken back, none by default.
 */
export function unadmittedHost(world: SandboxWorld, endsAt?: number): StepDependencies {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aos-unadmitted-host-')));
  world.cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const proc = {
    ...process,
    env: { ...process.env, INIT_CWD: dir },
    cwd: () => dir,
    argv: [process.execPath, 'step', dir],
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
  };
  return stepDependencies(proc, undefined, undefined, endsAt);
}
