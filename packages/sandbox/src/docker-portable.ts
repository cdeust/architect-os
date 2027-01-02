// macOS controls a Linux guest via a private local client. Neither the socket nor any host path is mounted.
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { accountHome } from './account-home.js';
import {
  armPolicySchema,
  portableCreateArguments,
  requirePortableInspection,
  shellWord,
  type PortableLaunch,
  type DockerRole,
  type DockerHost,
  type DockerContainer,
} from './docker-contract.js';
import { sendDockerTree } from './docker-worktree.js';
import { frames } from './frames.js';
import { localDockerUid, macController, type MacImage } from './local-docker.js';
import { operatorEnd } from './operator-end.js';
import { publishPrivate } from './private-publication.js';
import { removalProgram, requireAdmittedRun } from './runtime-context.js';

export const imageFiles = [
  'docker/arm64.json',
  'docker/arm64.dockerfile',
  'docker/install-kit.py',
  'docker/app-server.py',
  'docker/codex-guest.py',
  'docker/delta.py',
  'docker/portable.py',
];
export function portableAssets(image: MacImage | undefined, read: (file: string) => string) {
  const sources = imageFiles.map(read);
  const policy = armPolicySchema.parse(JSON.parse(sources[0]!));
  if (!image || createHash('sha256').update(sources.join('')).digest('hex') !== image.kitSha256)
    throw Error('DOCKER_ARM64_IMAGE_MISMATCH');
  return { image, policy };
}
export type PortableAssets = ReturnType<typeof portableAssets>;

export function ownedSocket(path: string, uid: number) {
  const socket = lstatSync(path, { throwIfNoEntry: false });
  return socket?.isSocket() === true && socket.uid === uid && realpathSync.native(path) === path;
}
const daemonInfo = z.object({
  OSType: z.literal('linux'),
  Architecture: z.enum(['aarch64', 'arm64']),
  CgroupVersion: z.literal('2'),
  CgroupDriver: z.enum(['systemd', 'cgroupfs']),
  SecurityOptions: z.array(z.string()).refine((list) => {
    const profiles = list.filter((entry) => entry.startsWith('name=seccomp'));
    return profiles.length === 1 && profiles[0] === 'name=seccomp,profile=builtin';
  }),
  MemoryLimit: z.literal(true),
  SwapLimit: z.literal(true),
  CpuCfsQuota: z.literal(true),
  PidsLimit: z.literal(true),
});
function client(host: DockerHost, image: MacImage) {
  const uid = localDockerUid(host);
  if (!macController(host) || uid === undefined) throw Error('DOCKER_PLATFORM_UNSUPPORTED');
  const docker = [
    '/opt/homebrew/bin/docker',
    '/usr/local/bin/docker',
    '/Applications/Docker.app/Contents/Resources/bin/docker',
  ].find(host.exists);
  if (!docker) throw Error('DOCKER_CLI_REQUIRED');
  const socket =
    image.engine === 'lima'
      ? join(process.env.ARCHITECT_OS_RUNTIME_ROOT!, 'lima/vm/sock/docker.sock')
      : join(
          accountHome(),
          image.engine === 'colima' ? '.colima/default/docker.sock' : '.docker/run/docker.sock',
        );
  if (!(host.ownedSocket ?? ownedSocket)(socket, uid)) throw Error('DOCKER_LOCAL_SOCKET_REQUIRED');
  const env = {
    PATH: '/usr/bin:/bin',
    DOCKER_HOST: 'unix://' + socket,
    DOCKER_CONFIG: join(process.env.ARCHITECT_OS_RUN_DIR!, 'config/docker'),
  };
  const checked = async (args: string[], signal?: AbortSignal) => {
    const { code, stdout } = await host.exec(docker, args, { cwd: '/', env, ...(signal && { signal }) });
    if (code !== 0) throw Error('DOCKER_COMMAND_FAILED');
    return stdout.trim();
  };
  return { docker, env, checked };
}
type Client = ReturnType<typeof client>;

export async function inspectPortableHost(image: MacImage, host: DockerHost, signal?: AbortSignal) {
  requireAdmittedRun();
  const connection = client(host, image);
  const { checked } = connection;
  const daemon = JSON.parse(await checked(['info', '--format', '{{json .}}'], signal));
  if (!daemonInfo.safeParse(daemon).success) throw Error('DOCKER_ARM64_DAEMON_REQUIRED');
  const raw = JSON.parse(await checked(['image', 'inspect', image.imageId], signal));
  const [observed] = z
    .tuple([
      z.object({
        Id: z.string(),
        Architecture: z.literal('arm64'),
        Os: z.literal('linux'),
        Config: z.object({
          User: z.literal('10001:10001'),
          Env: z.array(z.string()),
          Labels: z.record(z.string(), z.string()),
        }),
      }),
    ])
    .parse(raw);
  if (
    observed.Id !== image.imageId ||
    observed.Config.Labels['org.architect-os.kit'] !== image.kitSha256 ||
    observed.Config.Labels['org.opencontainers.image.revision'] !== image.source
  )
    throw Error('DOCKER_ARM64_IMAGE_MISMATCH');
  return { ...connection, imageEnv: observed.Config.Env };
}

async function seed(volume: DockerContainer, work: string) {
  const child = volume.pipes();
  const exit = once(child, 'close').then(([code]) => code);
  void exit.catch(() => {});
  child.stderr.resume();
  child.stdin.on('error', () => {});
  try {
    const base = await sendDockerTree(
      work,
      (frame) =>
        new Promise<void>((ok, fail) =>
          child.stdin.write(JSON.stringify(frame) + '\n', (e) =>
            e ? fail(Error('DOCKER_SEED_FAILED')) : ok(),
          ),
        ),
    );
    child.stdin.end();
    let seen = false;
    for await (const line of frames(child.stdout, 16 * 1024 * 1024)) {
      if (
        seen ||
        !z.strictObject({ kind: z.literal('seeded'), sha256: z.literal(base) }).safeParse(line).success
      )
        throw Error('DOCKER_SEED_FAILED');
      seen = true;
    }
    if (!seen || (await exit) !== 0) throw Error('DOCKER_SEED_FAILED');
    return base;
  } finally {
    child.stdin.destroy();
    child.kill('SIGKILL');
    await exit.catch(() => {});
  }
}

function recovery({ docker, env }: Client, name: string, volume: string, program: string) {
  const cli =
    'env -i PATH=/usr/bin:/bin DOCKER_HOST=' +
    shellWord(env.DOCKER_HOST) +
    ' DOCKER_CONFIG=' +
    shellWord(env.DOCKER_CONFIG) +
    ' ' +
    docker;
  return [
    'set -e',
    ...[name, name + '-seed'].flatMap((id) => [
      'present=$(' + cli + ' ps -aq --filter name=^/' + id + '$)',
      'if [ -n "$present" ]; then ' + cli + ' rm --force ' + id + '; fi',
    ]),
    'present=$(' + cli + ' volume ls -q --filter name=^' + volume + '$)',
    'if [ -n "$present" ]; then ' + cli + ' volume rm ' + volume + '; fi',
    'rm ' + shellWord(program),
    '',
  ].join('\n');
}

/** One new volume per role. The trusted seed process exits before the role starts. */
export async function withPortableContainer<T>(
  host: DockerHost,
  work: string,
  role: DockerRole,
  assets: PortableAssets,
  use: (c: DockerContainer) => Promise<T>,
  interrupted: (name: string) => Error,
) {
  const connection = await inspectPortableHost(assets.image, host);
  const { docker, env, checked } = connection;
  const name = 'aos-docker-' + randomUUID(),
    volume = name + '-work';
  const program = removalProgram(process.env.ARCHITECT_OS_RUN_DIR!, name);
  mkdirSync(dirname(program), { recursive: true });
  publishPrivate(program, recovery(connection, name, volume, program), program + '.next');
  const operator = operatorEnd('DOCKER', name),
    { signal } = operator.stop;
  let created = false;
  const pending = new Set<string>();
  const volumes = () => checked(['volume', 'ls', '-q', '--filter', 'name=^' + volume + '$'], operator.leave);
  try {
    if ((await checked(['volume', 'create', '--driver', 'local', volume], signal)) !== volume)
      throw Error('DOCKER_VOLUME_REQUIRED');
    created = true;
    const [info] = z
      .tuple([
        z.object({
          Name: z.literal(volume),
          Driver: z.literal('local'),
          Scope: z.literal('local'),
          Mountpoint: z.string().startsWith('/'),
          Options: z.strictObject({}).nullish(),
        }),
      ])
      .parse(JSON.parse(await checked(['volume', 'inspect', volume], signal)));
    async function run<R>(
      phase: PortableLaunch['role'],
      callback: (container: DockerContainer) => Promise<R>,
    ) {
      const session = phase === 'seed' ? name + '-seed' : name;
      const launch = {
        name: session,
        volume,
        role: phase,
        policy: assets.policy,
        imageId: assets.image.imageId,
      };
      const args = portableCreateArguments(launch);
      pending.add(session);
      const id = await checked(args, signal);
      if (!/^[a-f0-9]{64}$/.test(id)) throw Error('DOCKER_CONTAINER_ID');
      async function inspect(ended: boolean) {
        const raw = JSON.parse(await checked(['inspect', id], ended ? operator.leave : signal));
        if (
          !Array.isArray(raw) ||
          raw.length !== 1 ||
          raw[0]?.Id !== id ||
          raw[0].Mounts?.[0]?.Source !== info.Mountpoint ||
          JSON.stringify(raw[0].Config?.Env) !== JSON.stringify(connection.imageEnv) ||
          raw[0].State?.Status !== (ended ? 'exited' : 'created') ||
          (ended && raw[0].State.ExitCode !== 0)
        )
          throw Error('DOCKER_INSPECTION_REFUSED');
        requirePortableInspection(launch, raw[0]);
      }
      await inspect(false);
      const result = await callback({
        name: session,
        signal,
        uid: 10001,
        stop: () => operator.stop.abort(),
        pipes: () =>
          host.spawn(docker, ['start', '--attach', '--interactive', id], {
            cwd: '/',
            env,
            signal,
            killSignal: 'SIGKILL',
            detached: true,
            stdio: 'pipe',
          }),
      });
      signal.throwIfAborted();
      await inspect(true);
      await checked(['rm', id], operator.leave);
      pending.delete(session);
      return result;
    }
    const base = await run('seed', (c) => seed(c, work));
    const result = await run(role, (container) => use({ ...container, baseSha256: base }));
    return { name, result, base };
  } catch (e) {
    if (signal.aborted) throw interrupted(name);
    throw e;
  } finally {
    await operator.cleanUp(
      async () => {
        for (const id of pending) {
          const find = () => checked(['ps', '-aq', '--filter', 'name=^/' + id + '$'], operator.leave);
          if (await find()) await checked(['rm', '--force', id], operator.leave);
          if (await find()) throw Error('DOCKER_CLEANUP_INCOMPLETE');
        }
        if (created || (await volumes()) === volume) await checked(['volume', 'rm', volume], operator.leave);
        if (await volumes()) throw Error('DOCKER_CLEANUP_INCOMPLETE');
        rmSync(program);
      },
      'container ' + name + ' or private volume ' + volume,
      'sh ' + shellWord(program),
    );
  }
}
