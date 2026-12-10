// The firmlink of macOS played on the real file system, without a scenario's resolver (journal §172, decision 5,
// proof 11): `/System/Volumes/Data` followed by a path of the data volume names the same directory, and
// `realpathSync.native` gives it back as written. Three attacks of the third review, each through that second spelling:
//
//   writer   `plan approve` records into an authority inside a launcher checkout;
//   reader   `admit` reads an approval a session left in its worktree;
//   step     Step reads a receipt from an authority that is the worktree.
//
//   ./aos -- npx tsx docs/design/proofs/172/firmlink.ts <base>
//
// <base> is an existing, empty, absolute directory of the data volume (on this workstation, a disposable directory
// under /private/tmp of the session). Prints one line per attack, `refused <code>` or `accepted`, and whether anything
// was created where the attack aimed. Exit 0: every attack refused and nothing created; 1: an attack went through;
// 2: <base> unusable or not on a volume the firmlink reaches (`/System/Volumes/Data` + <base> resolved otherwise).
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  productionAdmissionHost,
  readPlanApproval,
  writePlanApproval,
} from '../../../../packages/sandbox/src/step-admission-issuer.ts';
import { readStepAdmission } from '../../../../packages/sandbox/src/step-admission.ts';
import type { PlanApprovalDecision } from '../../../../packages/contracts/src/index.ts';

const ALIAS = '/System/Volumes/Data';
const given = process.argv[2];
const usage = (why: string): never => {
  process.stderr.write(`firmlink: ${why}\n`);
  process.exit(2);
};
if (process.platform !== 'darwin') usage('macOS only: the firmlink is a property of its data volume');
if (!given || !given.startsWith('/')) usage('usage: firmlink.ts <absolute empty directory of the data volume>');
const base = realpathSync.native(given!);
if (readdirSync(base).length !== 0) usage(`not empty: ${base}`);
const identity = (path: string) => {
  const found = lstatSync(path, { bigint: true });
  return `${found.dev}:${found.ino}`;
};
const spelled = (path: string) => ALIAS + path;
if (realpathSync.native(spelled(base)) !== spelled(base) || identity(spelled(base)) !== identity(base))
  usage(`the firmlink does not reach ${base}: choose a directory of the data volume`);

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const decision = {
  version: 2,
  decision: 'approve',
  approval_sha256: hash('the execution manifest'),
  document_sha256: hash('# Plan: delivery\n'),
} as PlanApprovalDecision;
const uid = process.getuid!();
const outcome = (act: () => unknown): string => {
  try {
    act();
    return 'accepted';
  } catch (error) {
    return `refused ${(error as Error).message}`;
  }
};
const lines: string[] = [];
let held = true;
const report = (attack: string, result: string, expected: string, created: boolean) => {
  lines.push(`${attack}: ${result}; created where it aimed: ${created ? 'yes' : 'no'}`);
  held &&= result === expected && !created;
};

// writer: a launcher checkout at <base>/w/checkout, the authority named <alias><checkout>/step-admission.
{
  const checkout = join(base, 'w', 'checkout');
  const launcher = join(checkout, 'packages', 'sandbox');
  mkdirSync(launcher, { recursive: true, mode: 0o700 });
  const authority = join(spelled(checkout), 'step-admission');
  const host = { ...productionAdmissionHost(launcher), authority: () => authority, uid: () => uid };
  const result = outcome(() => writePlanApproval(decision, host));
  report('writer', result, 'refused ADMIT_AUTHORITY_UNSAFE', readdirSync(checkout).join() !== 'packages');
}

// reader: a session's approval in <base>/r/worktree/step-admission, the authority named through the worktree's alias.
{
  const worktree = join(base, 'r', 'worktree');
  const inside = join(worktree, 'step-admission');
  mkdirSync(inside, { recursive: true, mode: 0o700 });
  writeFileSync(join(inside, `approval.${decision.approval_sha256}.json`), `${JSON.stringify(decision)}\n`, {
    mode: 0o600,
  });
  const launcher = join(base, 'r', 'checkout', 'packages', 'sandbox');
  mkdirSync(launcher, { recursive: true, mode: 0o700 });
  const authority = join(spelled(worktree), 'step-admission');
  const host = { ...productionAdmissionHost(launcher), authority: () => authority, uid: () => uid };
  const result = outcome(() => readPlanApproval(decision.approval_sha256, host, worktree));
  report('reader', result, 'refused ADMIT_AUTHORITY_UNSAFE', false);
}

// step: a receipt in <base>/s/worktree/authority, Step told the worktree by its alias, the authority by its own path.
{
  const worktree = join(base, 's', 'worktree');
  const authority = join(worktree, 'authority');
  mkdirSync(authority, { recursive: true, mode: 0o700 });
  const receipt = join(authority, 'receipt.json');
  writeFileSync(receipt, '{}', { mode: 0o600 });
  const result = outcome(() => readStepAdmission(receipt, spelled(worktree), authority));
  report('step', result, 'refused STEP_ADMISSION_REQUIRED', false);
}

process.stdout.write(`${lines.join('\n')}\nthe floor holds against the firmlink: ${held ? 'yes' : 'no'}\n`);
process.exit(held ? 0 : 1);
