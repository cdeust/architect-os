// The branches of a delivery: their names (docs/design/orchestration-fable-5-2.md §14, threat T: no option, no path), and
// when one lets it go on, which `rattle/delivery` proves (docs/design/journal/427.md).
import { StepNameSchema, type Decide } from '@architect-os/contracts';

/** The trial branch is pushed; a later attempt of a hosted delivery waits for the run that an earlier one asked. */
export const asksTrial = (
  decide: Decide,
  /** An earlier attempt may have pushed it, and it is on the forge, at this commit. */
  { again, there }: { readonly again: boolean; readonly there: boolean },
): boolean => decide('trial', { again, there }) === 'pushed';

/** The default branch, as the forge names it now. */
export interface LauncherFacts {
  /** The forge names a commit for it. */
  readonly read: boolean;
  /** It is the one of the launcher. */
  readonly same: boolean;
  /** It descends from the one of the launcher. */
  readonly descends: boolean;
}

/** Whether git has to be asked if `main` descends from the commit of the launcher: only a read one that is another. */
export const asksDescent = (launcher: string, main: string | undefined): main is string =>
  main !== undefined && main !== launcher;

export const launcherFacts = (
  launcher: string,
  main: string | undefined,
  descends: boolean,
): LauncherFacts => ({ read: main !== undefined, same: main === launcher, descends });

/**
 * The default branch still holds the commit of the launcher. Others merge while a Build runs, and that stops nothing:
 * only a branch that lost this commit does.
 */
export const holdsLauncher = (decide: Decide, { read, same, descends }: LauncherFacts): boolean =>
  decide('launcher', { read, same, descends }) === 'held';

/** The branch of a prefix for a name, or undefined when it is not the name of a Step. */
export function trialBranch(prefix: string, name: string): string | undefined {
  return StepNameSchema.safeParse(name).success ? `${prefix}${name}` : undefined;
}
