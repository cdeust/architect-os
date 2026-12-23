import { Given as CucumberGiven, Then as CucumberThen, When as CucumberWhen } from '@cucumber/cucumber';
import { TARGETS, type Version } from '../../src/domain/version.js';
import type { HeldForge } from '../../src/infrastructure/in-memory-forge.js';

/** Structural view of the root World (features/support/world.ts); a component cannot import across projects. */
export interface ReleaseWorld {
  state: Record<string, unknown>;
  cleanups: (() => Promise<void> | void)[];
}

// Instantiation expressions: IDefineStep is generic in the World type
// (node_modules/@cucumber/cucumber/lib/support_code_library_builder/types.d.ts).
export const Given = CucumberGiven<ReleaseWorld>;
export const When = CucumberWhen<ReleaseWorld>;
export const Then = CucumberThen<ReleaseWorld>;

/** The commit a scenario names by one word. */
export const shaOf = (name: string): string => Buffer.from(name).toString('hex').padEnd(40, '0');
/** The tag a scenario names by its number: `3` is `v0.1.0-alpha.3`. */
export const tagOf = (number: string): string => `v0.1.0-alpha.${number}`;

/** A version built from the commit `c<number>`, with every file a user needs. */
export function versionOf(number: string, over: Partial<Version> = {}): Version {
  const commit = shaOf(`c${number}`);
  const files = TARGETS.flatMap((target) => {
    const archive = `architect-os-preview-${commit}-${target}.tar.gz`;
    return [archive, `${archive}.sha256`];
  });
  return { release: 100 + Number(number), tag: tagOf(number), commit, immutable: true, files, ...over };
}

export const emptyForge = (): HeldForge => ({
  versions: [],
  records: { staging: [], production: [] },
  latest: null,
  served: null,
  withdrawn: [],
  passed: [],
  history: [],
  approvers: [],
  approvals: {},
});
