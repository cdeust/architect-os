import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  canonicalIntent,
  intentProvider,
  parseIntent,
  type AcceptedIntent,
  type SpecPlanningConfig,
  unseenCharacters,
} from '@architect-os/contracts';
import { loadIntentForm, readApprovalLine, readIntentFile } from '@architect-os/sandbox';
import { provedIn } from '@architect-os/sandbox/proved-decisions';

export interface IntentTerminal {
  readonly stdin?: Readable & { readonly isTTY?: boolean };
  readonly stderr: { readonly isTTY?: boolean; write(text: string): unknown };
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** Re-project the private bytes with the same form that prepared the request. */
export function verifyIntent(config: SpecPlanningConfig, requireProvider = false): AcceptedIntent {
  const { path, source_sha256 } = config.intent_source!;
  let provider: ReturnType<typeof intentProvider>;
  try {
    const source = readIntentFile(path);
    const form = loadIntentForm();
    const intent = parseIntent(form, source);
    if (
      digest(source) !== source_sha256 ||
      canonicalIntent(form, intent).trim() !== config.feature_description
    )
      throw Error();
    provider = intentProvider(intent);
  } catch {
    throw Error('SPEC_INTENT_CHANGED');
  }
  // The host recomputes the exclusive choice even on resume. A hand-edited request is not authority.
  const routeMatches =
    provider === undefined
      ? !requireProvider
      : [config.drafter, config.reviewer, config.panel_reviewer].every(
          (role) => role === undefined || role.route.provider === provider,
        );
  if (
    provedIn('planning_route')('selection', { configured: true, billingMatches: true, routeMatches }) !==
    'selected'
  )
    throw Error('SPEC_INTENT_PROVIDER_MISMATCH');
  return { source_sha256, feature_sha256: digest(config.feature_description) };
}

/** Only an operator at the terminal can accept the exact Define input. This never approves a Plan. */
export async function confirmIntent(config: SpecPlanningConfig, resume: boolean, terminal: IntentTerminal) {
  const checked = verifyIntent(config);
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
  return verifyIntent(config);
}
