// A second spelling of an existing place: another absolute path that the kernel walks to the same directory (the same
// `dev` and `ino`) and that the native resolver (`realpathSync.native`) gives back as written, so that a floor which
// compares strings takes it for another place (journal, §172, decision 5).
//
// On macOS, `/System/Volumes/Data` followed by the path is that spelling for every place of the data volume: a
// firmlink, which `realpathSync.native` keeps (the defect the third review found). On a place of another volume (an
// external disk under `/Volumes`) the kernel still walks the alias to the same directory, but the resolver gives the
// mount's own spelling back; on Linux, `/proc/self/root` followed by the path is walked to the same directory, and the
// resolver gives the plain path back. There, and only there, the scenario gives the resolver the behaviour the firmlink
// has on the data volume: an alias path is resolved below its prefix and keeps its prefix. The kernel is never
// emulated: every identity the floor reads is read through the alias itself. Never skipped: the precondition (same
// identity, two strings, the alias kept by the resolver) is asserted before the scenario acts.
import assert from 'node:assert/strict';
import fs, { lstatSync } from 'node:fs';
import { mock } from 'node:test';

export interface SecondSpelling {
  /** The second spelling of the place. */
  readonly spelling: string;
  /** `firmlink`: the system gave it; `emulated`: the resolver was given the firmlink's behaviour for this prefix. */
  readonly mode: 'firmlink' | 'emulated';
  /** Gives the resolver back; a no-op in `firmlink` mode. */
  readonly restore: () => void;
}

const PREFIX: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/System/Volumes/Data',
  linux: '/proc/self/root',
};

const identity = (path: string) => {
  const found = lstatSync(path, { bigint: true });
  return `${found.dev}:${found.ino}`;
};

/** The second spelling of `path`, an existing directory named by its own real path. */
export function secondSpelling(path: string): SecondSpelling {
  const prefix = PREFIX[process.platform];
  assert.ok(prefix, `no second spelling is known on ${process.platform}`);
  const spelling = prefix + path;
  let mode: SecondSpelling['mode'] = 'firmlink';
  let restore = () => {};
  if (fs.realpathSync.native(spelling) !== spelling) {
    const original = fs.realpathSync.native;
    const resolver = mock.method(fs.realpathSync, 'native', ((target: fs.PathLike, options?: unknown) =>
      typeof target === 'string' && target.startsWith(prefix + '/')
        ? prefix + (original(target.slice(prefix.length), options as never) as string)
        : original(target, options as never)) as typeof original);
    mode = 'emulated';
    restore = () => resolver.mock.restore();
  }
  // The precondition, whatever the mode: one directory, two strings, and the resolver keeps the alias.
  assert.equal(identity(spelling), identity(path));
  assert.notEqual(spelling, path);
  assert.equal(fs.realpathSync.native(spelling), spelling);
  return { spelling, mode, restore };
}
