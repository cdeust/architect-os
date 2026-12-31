import { quoted } from '@architect-os/sandbox';
import { isStepName } from '@architect-os/sandbox/step-record';
import { z } from 'zod';
import { misplaced, type checkUpstream, type createUpstream } from '../application/propose-upstream.js';
import type { BuildMerge } from '../application/upstream-commit.js';

/** The merged Build a job of upstream-branch.yml works on. */
export interface MergedBuild {
  readonly step: string;
  readonly merge: BuildMerge;
}

export interface CheckArguments extends MergedBuild {
  readonly act: 'check';
}

/** The pull request that receives the link, and what the job of the checks says it tested. */
export interface CreateArguments extends MergedBuild {
  readonly act: 'create';
  readonly pull: number;
  readonly base: string;
  readonly commit: string;
}

export type UpstreamArguments = CheckArguments | CreateArguments;

export const upstreamUsage = (): string =>
  'usage: deliver --upstream check <step> <before> <after>, or deliver --upstream create <step> <before> <after> <pull> <base> <commit>';

/** The words of each act, each of the one form it may have. */
function words() {
  const step = z.string().refine(isStepName);
  const commit = z.string().regex(/^[0-9a-f]{40}$/);
  const pull = z.string().regex(/^[1-9]\d*$/);
  return z.union([
    z.tuple([z.literal('check'), step, commit, commit]),
    z.tuple([z.literal('create'), step, commit, commit, pull, commit, commit]),
  ]);
}

/** The arguments after `--upstream`: outputs of the jobs before. */
export function parseUpstreamArguments(argv: readonly string[]): UpstreamArguments | undefined {
  const { data } = words().safeParse(argv);
  if (data === undefined) return undefined;
  const [, step, before, after] = data;
  const common = { step, merge: { before, after } };
  if (data[0] === 'check') return { act: data[0], ...common };
  const [act, , , , pull, base, commit] = data;
  return { act, ...common, pull: Number(pull), base, commit };
}

type Result = Awaited<ReturnType<typeof checkUpstream>> | ReturnType<typeof createUpstream>;

/** What a person reads of an act in the summary of its job. The target chose the names of the files: they are quoted. */
export function upstreamLine(result: Result): string {
  const named = (files: readonly string[]) => files.map((file) => `\`${quoted(file)}\``).join(', ');
  if ('reason' in result) return [result.reason, ...(result.files ? [named(result.files)] : [])].join(' : ');
  if ('link' in result) return result.link;
  const { commit, moved } = result;
  return moved.length === 0
    ? commit
    : `${commit}, on another version of the maintainer: ${named(moved)}. ${misplaced()}`;
}
