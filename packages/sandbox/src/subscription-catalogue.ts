import { z } from 'zod';
import { codexModelSchema } from './step-file.js';
import { privateStateDirectory } from './state-journal.js';
import { installedAccountHost } from './host-settings.js';
import { storedAccount } from './openai-keychain.js';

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
    const dir = privateStateDirectory(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, ['openai']);
    const host = installedAccountHost(dir);
    const session = open(host, model, dir);
    try {
      const models = await session.catalogue();
      proc.stdout.write(
        JSON.stringify({ provider: 'openai', billing: 'subscription', models, model_calls: 0 }) + '\n',
      );
    } finally {
      session.close();
    }
    return 0;
  } catch (error) {
    const reason =
      error instanceof Error && /^OPENAI_[A-Z_]+$/.test(error.message)
        ? error.message
        : 'OPENAI_CATALOGUE_REFUSED';
    proc.stderr.write('architect-os subscription catalogue: ' + reason + '\n');
    return 2;
  }
}
