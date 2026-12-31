import { parseIntent, reviewFolder, type IntentForm } from '@architect-os/contracts';
import {
  parseDeliveryTarget,
  requiredStepChecks,
  WORKED_TARGET_FILE,
} from '@architect-os/sandbox/delivery-target';
import type { MergedStep } from '../application/propose-upstream.js';
import type { Repository } from '../domain/ports.js';
import type { Preparation } from '../domain/target.js';
import type { DeclaredCheck } from '../domain/upstream-ports.js';
import type { UpstreamTarget } from '../domain/upstream.js';
import type { MergedBuild } from './upstream-arguments.js';

type Files = Pick<Repository, 'committedFile'>;

/** A target worked by the loop of another repository, with what a proposed branch needs of its description. */
export interface WorkedTarget extends UpstreamTarget {
  /** The name the checkout gives the remote of the target. */
  readonly remote: string;
  readonly prepare: Preparation | undefined;
}

/** The text a commit records at a path: absent, a link, or not UTF-8, it is a failure that names the path alone. */
function committedText(files: Files, commit: string, path: string): string {
  const bytes = files.committedFile(commit, path);
  if (bytes === undefined) throw new Error(`the commit records no file at ${path}`);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** The description of the target as `commit` records it, by the reading that admits no gate command. */
function workedTarget(files: Files, commit: string): WorkedTarget {
  const raw: unknown = JSON.parse(committedText(files, commit, WORKED_TARGET_FILE));
  const parsed = parseDeliveryTarget(raw);
  if (!parsed.ok) throw new Error(`the target description is refused: ${parsed.reason}`);
  const { repository, remote, upstream, prepare } = parsed.target;
  if (upstream === undefined) throw new Error('the target names no upstream');
  // The schema declares every required check by its command once there is an upstream (target-upstream.ts).
  return { repository, remote, upstream, prepare, checks: requiredStepChecks(raw) as DeclaredCheck[] };
}

/** What the commits around a merge say of it: the target as it was before, and the step with the title of its Intent. */
export function mergedStep(
  files: Files,
  { step: name, merge }: MergedBuild,
  form: IntentForm,
): { readonly target: WorkedTarget; readonly step: MergedStep } {
  const target = workedTarget(files, merge.before);
  const intent = committedText(files, merge.after, `${reviewFolder(name)}/intent.md`);
  return { target, step: { name, title: parseIntent(form, intent).title, ...merge } };
}
