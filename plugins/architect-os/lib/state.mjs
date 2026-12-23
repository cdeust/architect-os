import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';

// The grammar of a Step name (packages/contracts/src/steps.ts, StepNameSchema): the plugin has no dependency to read it.
const STEP = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * What this plugin keeps of a Step between two calls: the files the host wrote, in a private directory outside every
 * checkout. A Step is named by its worktree, which `prepare_project` names as the Step, so two projects may use one name.
 * It holds no decision and no receipt of its own: the host reads those in its authority directory.
 */
export function stepState(dataRoot, worktree) {
  if (!isAbsolute(worktree)) throw new Error('WORKTREE_ABSOLUTE_REQUIRED');
  if (!existsSync(worktree)) throw new Error('WORKTREE_MISSING');
  const physical = realpathSync(worktree);
  const step = basename(physical);
  if (!STEP.test(step))
    throw new Error('WORKTREE_NAME_INVALID: the directory of a worktree has the name of its Step');
  const id = createHash('sha256').update(physical).digest('hex');
  const folder = join(dataRoot, 'steps', `${step}-${id}`);
  const file = join(folder, 'state.json');
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { attempt: 0 });
  const write = (next) => {
    writeFileSync(`${file}.new`, `${JSON.stringify(next)}\n`, { mode: 0o600 });
    renameSync(`${file}.new`, file);
  };
  return {
    step,
    worktree: physical,
    /** A new request starts a new attempt, in a directory of its own: nothing of an earlier one is replaced. */
    open() {
      const attempt = read().attempt + 1;
      const directory = join(folder, `attempt-${attempt}`);
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      write({ attempt, directory, session: `${step}-${id}-${attempt}` });
      return directory;
    },
    keep: (more) => write({ ...read(), ...more }),
    /** The attempt in progress, which holds each of `needed`; `after` names the tool that gives them. */
    current(needed, after) {
      const state = read();
      if (needed.some((name) => state[name] === undefined))
        throw new Error(`STEP_NOT_READY: call ${after} first`);
      return state;
    },
  };
}
