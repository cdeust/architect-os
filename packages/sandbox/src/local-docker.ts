import { join } from 'node:path';
import { z } from 'zod';
import { optionalSetting, settingJson } from './host-settings.js';
import { privateStateDirectory } from './state-journal.js';

export class LocalDockerRefusal extends Error {}

type LocalHost = Pick<NodeJS.Process, 'platform' | 'arch' | 'getuid'>;

export const macController = (host: Pick<LocalHost, 'platform' | 'arch'> = process) =>
  host.platform === 'darwin' && host.arch === 'arm64';

export function localDockerUid(host: Pick<LocalHost, 'getuid'>) {
  const uid = host.getuid?.() ?? 0;
  return uid > 0 ? uid : undefined;
}

// Operator-approved copy of the receipt from the trusted main workflow. No tag or daemon URL is accepted.
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const receipt = z.strictObject({
  source: z.string().regex(/^[0-9a-f]{40}$/),
  imageId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  kitSha256: sha,
  archiveSha256: sha,
  engine: z.enum(['colima', 'desktop', 'lima']).default('colima'),
});
export type MacImage = z.infer<typeof receipt>;
export function macImage(directory: string) {
  const raw = optionalSetting(join(directory, 'mac-image.json'));
  return raw === undefined ? undefined : receipt.parse(settingJson(raw));
}

/** Refuse conflicting or malformed settings at every phase, including the final session launch. */
export function backendChoice(directory: string): 'docker' {
  const raw = optionalSetting(join(directory, 'backend.json'));
  if (raw !== undefined) z.strictObject({ backend: z.literal('docker') }).parse(settingJson(raw));
  return 'docker';
}

/** Entry guard shared only by the explicit local account and qualification commands. */
export async function localOpenAICommand<
  P extends { readonly env: NodeJS.ProcessEnv; readonly stderr: { write(text: string): unknown } },
>(proc: P, run: (proc: P) => Promise<number>, host: LocalHost = process): Promise<number> {
  try {
    requireLocalDocker(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, host);
  } catch (error) {
    if (!(error instanceof LocalDockerRefusal)) throw error;
    proc.stderr.write('architect-os: ' + error.message + '\n');
    return 2;
  }
  return run(proc);
}

/**
 * The controller runs on the workstation. The executable runs in a Linux guest of the matching architecture.
 * Only the runtime can attest the actual daemon, pinned image and isolated container.
 */
export function requireLocalDocker(runtime: string, host: LocalHost = process): void {
  if (!macController(host) && (host.platform !== 'linux' || host.arch !== 'x64'))
    throw new LocalDockerRefusal('ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED');
  try {
    if (localDockerUid(host) === undefined) throw Error();
    const dir = privateStateDirectory(runtime, ['openai']);
    backendChoice(dir);
    const image = macImage(dir);
    if (!macController(host) && image) throw new LocalDockerRefusal('ADMIT_LOCAL_DOCKER_REQUIRED');
    if (macController(host) && !image) throw new LocalDockerRefusal('ADMIT_LOCAL_DOCKER_IMAGE_REQUIRED');
  } catch (error) {
    if (error instanceof LocalDockerRefusal) throw error;
    throw new LocalDockerRefusal('ADMIT_LOCAL_DOCKER_REQUIRED');
  }
}
