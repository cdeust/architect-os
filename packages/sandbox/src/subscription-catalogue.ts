import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { codexModelSchema } from './step-file.js';
import { privateStateDirectory } from './state-journal.js';
import { accountHost } from './sbx-step.js';
import { storedAccount } from './sbx-keychain.js';

/** Explicit metadata-only preflight after owner consent. No auth URL, prompt, grant, inference or API-key fallback. */
export async function catalogueCommand(
  proc: {
    readonly argv: readonly string[];
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly stdout: { write(s: string): unknown };
    readonly stderr: { write(s: string): unknown };
  },
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'catalogue' | 'close'> = storedAccount,
) {
  try {
    const [model] = z.tuple([codexModelSchema]).parse(proc.argv.slice(2));
    const dir = privateStateDirectory(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, ['sbx']);
    // accountHost can initialize a host. A catalogue lookup must never request that initialization.
    // It reads the registration itself, including when a previously installed file has disappeared.
    if (!existsSync(join(dir, 'host-id'))) throw Error('SBX_SIGN_IN_REQUIRED');
    const host = accountHost(dir);
    if (!host.previous) throw Error('SBX_SIGN_IN_REQUIRED');
    const session = open(host, model, dir);
    try {
      const models = await session.catalogue(AbortSignal.timeout(30_000));
      proc.stdout.write(
        JSON.stringify({ provider: 'openai', billing: 'subscription', models, model_calls: 0 }) + '\n',
      );
    } finally {
      session.close();
    }
    return 0;
  } catch (error) {
    const reason =
      error instanceof Error && /^SBX_[A-Z_]+$/.test(error.message) ? error.message : 'SBX_CATALOGUE_REFUSED';
    proc.stderr.write('architect-os subscription catalogue: ' + reason + '\n');
    return 2;
  }
}
