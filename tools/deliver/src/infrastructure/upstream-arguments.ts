import { isStepName } from '@architect-os/sandbox/step-record';
import type { BuildMerge } from '../application/upstream-commit.js';

/** The merged Build a job of upstream-branch.yml works on, and what the act it plays needs besides. */
export type UpstreamArguments = { readonly step: string; readonly merge: BuildMerge } & (
  | { readonly act: 'check' }
  | { readonly act: 'create'; readonly pull: number; readonly base: string; readonly commit: string }
);

export const upstreamUsage = (): string =>
  'usage: deliver --upstream check <step> <before> <after>, or deliver --upstream create <step> <before> <after> <pull> <base> <commit>';

const isCommit = (text: string | undefined): text is string => /^[0-9a-f]{40}$/.test(text ?? '');

/** The arguments after `--upstream`: outputs of the jobs before, each of the one form it may have. */
export function parseUpstreamArguments(argv: readonly string[]): UpstreamArguments | undefined {
  const [act, step = '', before, after, pull = '', base, commit] = argv;
  if (!isStepName(step) || !isCommit(before) || !isCommit(after)) return undefined;
  const common = { step, merge: { before, after } };
  if (act === 'check' && argv.length === 4) return { act, ...common };
  if (act !== 'create' || argv.length !== 7 || !/^[1-9]\d*$/.test(pull)) return undefined;
  return isCommit(base) && isCommit(commit)
    ? { act, ...common, pull: Number(pull), base, commit }
    : undefined;
}
