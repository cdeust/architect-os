import { parseIntent, reviewFolder, type IntentForm } from '@architect-os/contracts';
import {
  parseDeliveryTarget,
  requiredStepChecks,
  WORKED_TARGET_FILE,
} from '@architect-os/sandbox/delivery-target';
import type { Repository } from '../domain/ports.js';
import type { Preparation } from '../domain/target.js';
import type { DeclaredCheck } from '../domain/upstream-ports.js';
import type { UpstreamTarget } from '../domain/upstream.js';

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
export function workedTarget(files: Files, commit: string): WorkedTarget {
  const raw: unknown = JSON.parse(committedText(files, commit, WORKED_TARGET_FILE));
  const parsed = parseDeliveryTarget(raw);
  if (!parsed.ok) throw new Error(`the target description is refused: ${parsed.reason}`);
  const { repository, remote, upstream, prepare } = parsed.target;
  if (upstream === undefined) throw new Error('the target names no upstream');
  // The schema declares every required check by its command once there is an upstream (target-upstream.ts).
  return { repository, remote, upstream, prepare, checks: requiredStepChecks(raw) as DeclaredCheck[] };
}

/** The title of the Intent of a step, as `commit` records it. */
export function intentTitle(files: Files, commit: string, step: string, form: IntentForm): string {
  return parseIntent(form, committedText(files, commit, `${reviewFolder(step)}/intent.md`)).title;
}
