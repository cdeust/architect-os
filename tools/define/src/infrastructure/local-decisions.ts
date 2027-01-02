import { unseenCharacters, type SpecPlanningConfig } from '@architect-os/contracts';
import {
  acceptLocalStage,
  interruptedIntentCommit,
  type LocalReview,
  localStageCommit,
  readApprovalLine,
  recordLocalStage,
  requireLocalAcceptance,
  verifyLocalStage,
} from '@architect-os/sandbox';
import { verifyIntent, type IntentTerminal } from './intent-decision.js';
import type { openPlanningJournal } from './planning-journal.js';

type Journal = ReturnType<typeof openPlanningJournal>;

/** A new proposed commit has a fresh identity. A reply for an earlier screen cannot approve it. */
async function decide(terminal: IntentTerminal, stage: 'intent' | 'spec', page: string, commit: string) {
  const refusal = stage === 'intent' ? 'SPEC_INTENT' : 'SPEC_APPROVAL';
  if (!terminal.stdin?.isTTY || !terminal.stderr.isTTY) throw Error(refusal + '_TERMINAL_REQUIRED');
  const visible = page.replace(unseenCharacters(), (ch) =>
    ch === '\n' ? ch : '\\u{' + ch.codePointAt(0)!.toString(16) + '}',
  );
  terminal.stderr.write(
    '\n' +
      visible +
      '\n\n' +
      stage +
      ' commit: ' +
      commit +
      '\nEnter the full commit ID to accept this revision, or stop to decline: ',
  );
  if ((await readApprovalLine(terminal.stdin)) !== commit) throw Error(refusal + '_DECLINED');
}

/** Only the canonical text sent to Spec enters Git. The review receipt also binds the private source digest. */
export function localDecisions(
  journal: Journal,
  config: SpecPlanningConfig,
  terminal: IntentTerminal,
  reviewPull?: LocalReview,
  resume = false,
) {
  const { home } = journal;
  const intentFiles = { 'intent.md': config.feature_description };
  let intent: string;
  const checkIntent = () => {
    const accepted = verifyIntent(config);
    verifyLocalStage(home, 'intent', intentFiles, null, intent);
    requireLocalAcceptance(home, 'intent', intent);
    return accepted;
  };
  return {
    async confirm() {
      if (resume && reviewPull) {
        // Recheck the accepted input before reading the producer. Both pull reviews follow verification
        // of the original Spec bytes and parent, before any new Plan work.
        intent = localStageCommit(home, 'intent');
        return checkIntent();
      }
      const { source_sha256 } = verifyIntent(config);
      const previous = reviewPull && interruptedIntentCommit(home, config.feature_description);
      intent = previous ?? recordLocalStage(home, 'intent', intentFiles, null);
      if (reviewPull) await reviewPull('intent', config.feature_description, intent, undefined, !!previous);
      else
        await decide(
          terminal,
          'intent',
          config.feature_description + '\n\nSource SHA-256: ' + source_sha256,
          intent,
        );
      verifyIntent(config);
      verifyLocalStage(home, 'intent', intentFiles, null, intent);
      acceptLocalStage(home, 'intent', intent);
      return checkIntent();
    },
    async specification(page: string, define: string, review: string) {
      checkIntent();
      const files = { 'spec.md': page, 'define.json': define, 'define-review.json': review };
      if (!resume) journal.writeArtifact('spec.md', page);
      const spec = resume ? localStageCommit(home, 'spec') : recordLocalStage(home, 'spec', files, intent);
      const check = () => {
        const accepted = checkIntent();
        for (const [name, text] of Object.entries(files))
          if (!journal.readArtifact(name).equals(Buffer.from(text))) throw Error('SPEC_APPROVAL_CHANGED');
        verifyLocalStage(home, 'spec', files, intent, spec);
        return accepted;
      };
      if (reviewPull) {
        if (resume) {
          check();
          await reviewPull('intent', config.feature_description, intent, undefined, true);
          check();
        }
        await reviewPull('spec', page, spec);
      } else await decide(terminal, 'spec', page, spec);
      check();
      acceptLocalStage(home, 'spec', spec);
      return {
        spec,
        verify() {
          const accepted = check();
          requireLocalAcceptance(home, 'spec', spec);
          return accepted;
        },
      };
    },
  };
}
