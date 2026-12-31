import { lstatSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { quoted } from '@architect-os/sandbox';
import { closedGitOptions, machineIndependentGitEnvironment } from '@architect-os/sandbox/git-closed';
import type { Preparation } from '../domain/target.js';
import { runToEnd, runToFile } from './host-process.js';

/** The programs of the machine alone: nothing the launcher installed or the job was given is found first. */
export const MACHINE_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/** Where a project is prepared, and by what. */
export interface PreparationPlace {
  /** The checkout of the project, where the commands run. */
  readonly root: string;
  /** The folder of the job: the home, the temporary folder and the log of the commands are in a new folder of it. */
  readonly temp: string;
  readonly git: string;
  readonly stderr: { write(text: string): unknown };
}

/**
 * The commands a target declares to install its project, for the job that packs what they fill as for the one that plays
 * the checks again on the commit to propose: the same commands, told the same, judged by the same rules
 * (docs/design/journal/510.md). They are code we did not write, outside any sandbox: the job that plays them holds no
 * secret, and what they are told is this list. What they change in a file of the project would be tested and be in no
 * commit: it is refused.
 */
export async function prepareProject(
  { commands, environment }: Preparation,
  { root, temp, git, stderr }: PreparationPlace,
): Promise<void> {
  const own = mkdtempSync(join(temp, 'prepare-'));
  const [home, tmp, log] = [join(own, 'home'), join(own, 'tmp'), join(own, 'log')];
  for (const folder of [home, tmp]) mkdirSync(folder);
  const told = { PATH: MACHINE_PATH, HOME: home, TMPDIR: tmp, LANG: 'C.UTF-8', CI: 'true' };
  for (const command of commands) {
    const [program, ...args] = command as [string, ...string[]];
    const status = await runToFile(program, args, root, log, told);
    // One text by command, quoted: a line of the target would be an order to the runner that shows it.
    stderr.write(`${quoted({ command, status, said: readFileSync(log, 'utf8') })}\n`);
    if (status !== 0) throw new Error('TARGET_PREPARATION_FAILED');
  }
  if (!lstatSync(environment, { throwIfNoEntry: false })?.isDirectory())
    throw new Error('TARGET_ENVIRONMENT_ABSENT');
  const compare = [...closedGitOptions(), 'diff', '--name-only', 'HEAD', '--'];
  const changed = runToEnd(git, compare, root, machineIndependentGitEnvironment());
  if (changed?.status !== 0 || changed.out !== '') throw new Error('TARGET_PREPARATION_CHANGED_FILES');
}
