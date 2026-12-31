/** The private settings of the native host: its identity, its account registration and the sign-in that publishes it. */
import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { exclusive } from './host-lock.js';
import { publishPrivate } from './private-publication.js';
import { readPrivateText } from './private-text.js';
import { registrationSchema, type HostAccount } from './openai-account.js';
import { storedAccount } from './openai-keychain.js';
import { privateStateDirectory } from './state-journal.js';
import { codexModelSchema } from './step-file.js';

export function readSetting(path: string): string {
  return readPrivateText(path, process.getuid!(), 'OPENAI_HOST_SETTING');
}
export function optionalSetting(path: string) {
  try {
    return readSetting(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}
export function settingJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw Error('OPENAI_INVALID_SETTING');
  }
}
const temporaryName = /^\.[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
/**
 * A setting the host publishes once, absent before that. An earlier version gave the file its name with a link, then
 * removed the name it had written under: a stop in between left both, and no reader takes a file with two names. That
 * second name is removed here. Any other one is not ours, and the reader refuses it. Readers take no lock: a name
 * another one removed since the listing is what this one wanted.
 */
function publishedSetting(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  const name = basename(path);
  for (const other of readdirSync(dirname(path))) {
    if (!other.startsWith(name) || !temporaryName.test(other.slice(name.length))) continue;
    const left = join(dirname(path), other);
    const second = lstatSync(left, { throwIfNoEntry: false });
    if (second && second.ino === file?.ino) rmSync(left, { force: true });
  }
  return optionalSetting(path);
}
/** The first value stays: a setting that already has one is left as it is. */
const publishOnce = (path: string, value: string) =>
  exclusive(join(dirname(path), 'settings.lock'), 'OPENAI_HOST_SETTING', () => {
    if (publishedSetting(path) === undefined) publishPrivate(path, value, path + '.next');
  });
function readHostSettings(dir: string) {
  const identity = publishedSetting(join(dir, 'host-id'));
  if (identity === undefined) throw Error('OPENAI_SIGN_IN_REQUIRED');
  const hostId = z
    .string()
    .regex(/^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    .parse(identity.trim());
  const prior = publishedSetting(join(dir, 'registration.json'));
  const previous = prior === undefined ? undefined : registrationSchema.parse(settingJson(prior));
  return { hostId, previous };
}

/** A probe cannot initialize a host, offer consent or publish a registration. */
export function installedAccountHost(dir: string) {
  const { hostId, previous } = readHostSettings(dir);
  if (!previous) throw Error('OPENAI_SIGN_IN_REQUIRED');
  return {
    hostId,
    previous,
    registered: () => {
      throw Error('OPENAI_ACCOUNT_CHANGED');
    },
  } satisfies HostAccount;
}

export async function accountHost(dir: string, notice?: (url: string) => void): Promise<HostAccount> {
  await publishOnce(join(dir, 'host-id'), 'urn:uuid:' + randomUUID());
  const reg = join(dir, 'registration.json');
  return {
    ...readHostSettings(dir),
    consentPage: notice,
    registered: async (r) => {
      await publishOnce(reg, JSON.stringify(r));
      const saved = registrationSchema.parse(settingJson(readSetting(reg)));
      if (saved.client_id !== r.client_id || saved.accountHash !== r.accountHash)
        throw Error('OPENAI_ACCOUNT_CHANGED');
    },
  };
}
/** Only the explicit installation entry can offer a consent link. */
export async function signInCommand(
  proc: Pick<NodeJS.Process, 'argv' | 'env' | 'stdout' | 'stderr'>,
  open: (
    ...args: Parameters<typeof storedAccount>
  ) => Pick<ReturnType<typeof storedAccount>, 'signIn' | 'close'> = storedAccount,
) {
  try {
    const [model] = z.tuple([codexModelSchema]).parse(proc.argv.slice(2));
    const dir = privateStateDirectory(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, ['openai']);
    const host = await accountHost(dir, (url) => proc.stderr.write('Continue with ChatGPT: ' + url + '\n'));
    const session = open(host, model, dir);
    try {
      await session.signIn(new AbortController().signal);
    } finally {
      session.close();
    }
    proc.stdout.write('OpenAI account ready.\n');
    return 0;
  } catch (error) {
    const code = error instanceof Error && /^OPENAI_[A-Z_]+$/.test(error.message) ? ': ' + error.message : '';
    proc.stderr.write('OpenAI sign-in failed' + code + '.\n');
    return 1;
  }
}
