import { findPackageJSON } from 'node:module';
import { dirname } from 'node:path';

/**
 * `packages/sandbox`, the directory of this package's `package.json`, wherever this module is loaded from: its source
 * under `src/`, or its build under `dist/src/`, which the specifier `@architect-os/sandbox` resolves to. A path counted
 * up from the module named `packages/sandbox/dist` from the build, where no launcher checkout is (journals §286, §432).
 * The modules of this package take it from here. `state-journal.ts` alone looks for the file itself, by the same call:
 * plain Node loads it, and finds no `.js` beside a source.
 */
export const PKG = dirname(findPackageJSON(import.meta.url)!);
