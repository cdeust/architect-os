import { join } from 'node:path';
import { z } from 'zod';
import { optionalSetting, settingJson } from './host-settings.js';
import { privateStateDirectory } from './state-journal.js';

export class LocalDockerRefusal extends Error {}

type LocalHost = Pick<NodeJS.Process, 'platform' | 'arch' | 'getuid'>;

/** Refuse conflicting or malformed settings at every phase, including the final session launch. */
export function backendChoice(directory: string): 'docker' {
  const raw = optionalSetting(join(directory, 'backend.json'));
  if (raw !== undefined) z.strictObject({ backend: z.literal('docker') }).parse(settingJson(raw));
  return 'docker';
}

/** Entry guard shared only by the explicit local account and qualification commands. */
export async function localOpenAICommand(
  proc: { readonly env: NodeJS.ProcessEnv; readonly stderr: { write(text: string): unknown } },
  run: () => Promise<number>,
  host: LocalHost = process,
): Promise<number> {
  try {
    requireLocalDocker(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, host);
  } catch (error) {
    if (!(error instanceof LocalDockerRefusal)) throw error;
    proc.stderr.write('architect-os: ' + error.message + '\n');
    return 2;
  }
  return run();
}

/**
 * Same platform as dockerHostUid in docker-runtime.ts. Do this before opening an account or reserving any
 * work. Only the runtime can attest the actual rootless daemon, pinned image and isolated container.
 */
export function requireLocalDocker(runtime: string, host: LocalHost = process): void {
  if (host.platform !== 'linux' || host.arch !== 'x64')
    throw new LocalDockerRefusal('ADMIT_LOCAL_DOCKER_PLATFORM_UNSUPPORTED');
  try {
    const uid = host.getuid?.();
    if (uid === undefined || uid <= 0) throw Error();
    backendChoice(privateStateDirectory(runtime, ['openai']));
  } catch {
    throw new LocalDockerRefusal('ADMIT_LOCAL_DOCKER_REQUIRED');
  }
}
