import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  canonicalIntent,
  parseIntent,
  type AcceptedIntent,
  type SpecPlanningConfig,
  unseenCharacters,
} from '@architect-os/contracts';
import { loadIntentForm, readApprovalLine, readIntentFile } from '@architect-os/sandbox';

export interface IntentTerminal {
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stderr: { readonly isTTY?: boolean; write(text: string): unknown };
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** Re-project the private bytes with the same form that prepared the request. */
function verify(config: SpecPlanningConfig): AcceptedIntent {
  const { path, source_sha256 } = config.intent_source!;
  try {
    const source = readIntentFile(path);
    const form = loadIntentForm();
    if (
      digest(source) === source_sha256 &&
      canonicalIntent(form, parseIntent(form, source)).trim() === config.feature_description
    ) {
      return { source_sha256, feature_sha256: digest(config.feature_description) };
    }
  } catch {
    // Limit the diagnostic to the contract; no private path or source text.
  }
  throw Error('SPEC_INTENT_CHANGED');
}

/** Only an operator at the terminal can accept the exact Define input. This never approves a Plan. */
export async function confirmIntent(config: SpecPlanningConfig, resume: boolean, terminal: IntentTerminal) {
  const checked = verify(config);
  if (resume) return checked;
  if (!terminal.stdin?.isTTY || !terminal.stderr.isTTY) throw Error('SPEC_INTENT_TERMINAL_REQUIRED');
  // Render every character a person cannot see visibly: the one class of the contract (journal, §282). Never echo the user's private commentary or path.
  const text = config.feature_description.replace(unseenCharacters(), (ch) =>
    ch === '\n' ? ch : '\\u{' + ch.codePointAt(0)!.toString(16) + '}',
  );
  terminal.stderr.write(
    'Define input (not Plan approval):\n\n' +
      text +
      '\n\nSource SHA-256: ' +
      checked.source_sha256 +
      '\nDefine SHA-256: ' +
      checked.feature_sha256 +
      '\nType accept to start Define with this revision, or stop to correct it: ',
  );
  if ((await readApprovalLine(terminal.stdin)) !== 'accept') throw Error('SPEC_INTENT_DECLINED');
  return verify(config);
}
