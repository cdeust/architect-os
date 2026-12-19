import { createHash } from 'node:crypto';
import {
  canonicalIntent,
  parseIntent,
  type AcceptedIntent,
  type SpecPlanningConfig,
} from '@architect-os/contracts';
import { loadIntentForm, readIntentFile } from '@architect-os/sandbox';
import { operatorAccepts, type IntentTerminal } from './operator-terminal.js';

export type { IntentTerminal } from './operator-terminal.js';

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

/** The digests of an intent file, checked again; a description has none. */
const checked = (config: SpecPlanningConfig) => (config.intent_source ? verify(config) : undefined);

/**
 * The gate of the intent (journal §191 and §333). Only an operator at the terminal accepts the exact text Define reads,
 * an intent file or a description alike; accepted, the host commits those bytes as `steps/<name>/intent.md` on the work
 * branch (`commit`). This never approves a Plan. A resume asks nothing: the gate was passed at the start.
 */
export async function confirmIntent(
  config: SpecPlanningConfig,
  resume: boolean,
  terminal: IntentTerminal,
  commit: (bytes: Uint8Array) => void,
): Promise<AcceptedIntent | undefined> {
  const before = checked(config);
  if (resume) return before;
  // Never echo the user's private commentary or path.
  const digests = before ? 'Source SHA-256: ' + before.source_sha256 + '\n' : '';
  const prompt =
    digests +
    'Define SHA-256: ' +
    digest(config.feature_description) +
    '\nType accept to start Define with this revision, or stop to correct it: ';
  const accepted = await operatorAccepts(
    terminal,
    'Define input (not Plan approval):\n\n' + config.feature_description + '\n',
    prompt,
    // An intent that is not accepted starts nothing: a closed input declines it, as any other word does.
    { terminal: 'SPEC_INTENT_TERMINAL_REQUIRED', unread: 'SPEC_INTENT_DECLINED' },
  );
  if (!accepted) throw Error('SPEC_INTENT_DECLINED');
  const after = checked(config);
  commit(Buffer.from(config.feature_description));
  return after;
}
