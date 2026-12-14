// `Admissions` over the host step-admission authority directory: reads `<step>-<digest>.json` through the existing
// `readStepAdmission` reader and checks the seal and step name.
import { join } from 'node:path';
import {
  parseSealedStepAdmission,
  readStepAdmission,
  stepAdmissionAuthority,
} from '@architect-os/sandbox/step-admission';
import { isStepName } from '@architect-os/sandbox/step-record';
import type { AdmissionReceiptView, Admissions } from '../domain/ports.js';

export class FileAdmissions implements Admissions {
  constructor(
    private readonly worktree: string,
    /** The checkout of the launcher of this delivery: the authority is apart from it too. */
    private readonly launcherCheckout: string,
    private readonly authorityRoot: string = stepAdmissionAuthority(),
  ) {}

  receipt(step: string, digest: string): AdmissionReceiptView | undefined {
    if (!isStepName(step)) return undefined;
    const path = join(this.authorityRoot, `${step}-${digest}.json`);
    let raw: unknown;
    try {
      raw = readStepAdmission(path, this.worktree, this.authorityRoot, this.launcherCheckout);
    } catch {
      // Absent, unreadable, or outside the private authority directory.
    }
    const sealed = parseSealedStepAdmission(raw);
    if (sealed === undefined || sealed.approved_sha256 !== digest || sealed.payload.step !== step) {
      return undefined;
    }
    const { worktree, target, publication } = sealed.payload;
    return {
      ...(publication && { publication: { digests: publication.digests, audience: publication.audience } }),
      step: sealed.payload.step,
      worktree: { commit: worktree.commit, tree: worktree.tree },
      target,
    };
  }
}
