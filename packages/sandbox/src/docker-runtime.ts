// Ephemeral Docker execution. All daemon operations are host-only; the container never sees the daemon socket.
// A host Unix socket forwards to the one existing ResponsesProxy loopback port. No container network or DNS is enabled.
import {
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { createServer, connect, type Socket } from 'node:net';
import { once } from 'node:events';
import { dirname, join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import {
  dockerCreateArguments,
  dockerPolicySchema,
  dockerRemovalProgram,
  dockerRootless,
  requireDockerInspection,
  shellWord,
  validMountPath,
  type DockerLaunch,
  type DockerPolicy,
  type DockerRole,
} from './docker-contract.js';
import { operatorEnd } from './operator-end.js';
import { runInOwnGroup } from './own-group.js';
import { publishPrivate } from './private-publication.js';
import { removalProgram, requireAdmittedRun } from './runtime-context.js';
import { removeDockerStage, reservedDockerPaths, stageDockerWorktree } from './docker-worktree.js';

// A host hard link can make an apparently local write modify a second pathname outside the mount.
export function checkDockerWorktree(root: string) {
  if (realpathSync(root) !== root) throw Error('DOCKER_WORKTREE');
  function visit(dir: string) {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      const stat = lstatSync(file);
      if (stat.isDirectory()) visit(file);
      else if (!stat.isSymbolicLink() && (!stat.isFile() || stat.nlink !== 1))
        throw Error('DOCKER_WORKTREE_ENTRY');
    }
  }
  visit(root);
}

/** Trusted host primitives. Admission, command construction and both inspections stay in the runtime. */
export interface DockerHost {
  readonly platform: NodeJS.Platform;
  readonly arch: NodeJS.Architecture;
  readonly getuid?: () => number;
  readonly exists: (file: string) => boolean;
  readonly exec: typeof runInOwnGroup;
  readonly spawn: (
    file: string,
    args: string[],
    options: SpawnOptionsWithoutStdio,
  ) => ChildProcessWithoutNullStreams;
  readonly removeStage: typeof removeDockerStage;
}
export function productionDockerHost(): DockerHost {
  return {
    platform: process.platform,
    arch: process.arch,
    getuid: process.getuid,
    exists: existsSync,
    exec: runInOwnGroup,
    spawn,
    removeStage: removeDockerStage,
  };
}
const fail = (reason: string): never => {
  throw Error(reason);
};
const localOutside = (workspace: string, path: string) => {
  const real = realpathSync(path);
  if (real !== path || relative(workspace, real).split(sep)[0] !== '..')
    throw Error('DOCKER_HOST_ASSET_IN_WORKTREE');
  return real;
};

/** Only the already authorized local proxy port is contacted. The socket is accessible to the subordinate container UID only via the mount; its parent is host-owner-only. */
export async function withDockerRelay<T>(path: string, port: number, use: () => Promise<T>) {
  const peers = new Set<Socket>();
  const server = createServer({ allowHalfOpen: true }, (client) => {
    const upstream = connect({ host: '127.0.0.1', port, allowHalfOpen: true });
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    for (const sock of [client, upstream]) {
      peers.add(sock);
      sock.on('error', end);
      sock.on('close', () => peers.delete(sock));
    }
    client.pipe(upstream);
    upstream.pipe(client);
  });
  try {
    await once(server.listen(path), 'listening');
    chmodSync(path, 0o666);
    return await use();
  } finally {
    for (const peer of peers) peer.destroy();
    await server[Symbol.asyncDispose]();
  }
}
export interface DockerAssets {
  readonly policy: DockerPolicy;
  readonly archive: string;
  readonly bootstrap: string;
  readonly guest: string;
  readonly install: string;
  readonly delta: string;
}
export interface DockerContainer {
  name: string;
  signal: AbortSignal;
  /** Ends the container and its client: the session can no longer succeed. */
  stop: () => void;
  uid: number;
  pipes: () => ChildProcessWithoutNullStreams;
}
export class DockerInterrupted extends Error {
  constructor(readonly container: string) {
    super('DOCKER_INTERRUPTED');
  }
}

function dockerHostUid(host: DockerHost) {
  const hostUid = host.getuid?.();
  if (hostUid === undefined || hostUid <= 0) throw Error('DOCKER_HOST_UID');
  if (host.platform !== 'linux' || host.arch !== 'x64') throw Error('DOCKER_PLATFORM_UNSUPPORTED');
  return hostUid;
}

function dockerClient(host: DockerHost, hostUid: number) {
  const docker =
    ['/usr/bin/docker', '/usr/local/bin/docker'].find(host.exists) ?? fail('DOCKER_CLI_REQUIRED');
  const env = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    DOCKER_HOST: `unix:///run/user/${hostUid}/docker.sock`,
  };
  const command = async (file: string, args: string[], signal?: AbortSignal) => {
    try {
      const { code, stdout } = await host.exec(file, args, { cwd: '/', env, ...(signal && { signal }) });
      if (code === 0) return stdout.trim();
    } catch {
      // The command did not start, or the session or the operator ended it.
    }
    throw Error('DOCKER_COMMAND_FAILED');
  };
  const checked = (args: string[], signal?: AbortSignal) => command(docker, args, signal);
  const probe = async (args: string[], signal?: AbortSignal): Promise<unknown> => {
    const raw = await checked(args, signal);
    try {
      return JSON.parse(raw);
    } catch {
      throw Error('DOCKER_COMMAND_FAILED');
    }
  };
  async function inspect(input: DockerPolicy, signal?: AbortSignal) {
    const pin = dockerPolicySchema.safeParse(input);
    if (!pin.success) throw Error('DOCKER_PINNED_IMAGE_REQUIRED');
    const policy = pin.data;
    const daemon = await probe(['info', '--format', '{{json .SecurityOptions}}'], signal);
    const cgroup = await checked(['info', '--format', '{{.CgroupDriver}}/{{.CgroupVersion}}'], signal);
    const rootless = dockerRootless(daemon, cgroup);
    if (!rootless) throw Error('DOCKER_ROOTLESS_REQUIRED');
    const image = await probe(['image', 'inspect', policy.image], signal);
    // Docker Hub may omit the registry, the official library namespace or both.
    const node = policy.image.slice(policy.image.lastIndexOf('/') + 1);
    if (
      !Array.isArray(image) ||
      image.length !== 1 ||
      typeof image[0]?.Id !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(image[0].Id) ||
      !Array.isArray(image[0].RepoDigests) ||
      ![policy.image, node, 'docker.io/' + node, 'library/' + node].some((ref) =>
        image[0].RepoDigests.includes(ref),
      ) ||
      image[0].Architecture !== policy.architecture ||
      image[0].Os !== 'linux'
    )
      throw Error('DOCKER_PINNED_IMAGE_REQUIRED');
    const python =
      ['/usr/bin/python3', '/usr/local/bin/python3'].find(host.exists) ?? fail('DOCKER_PYTHON_REQUIRED');
    return { policy, rootless, imageId: image[0].Id, python };
  }
  return { docker, env, command, checked, inspect };
}

/** Read-only before a replay reservation. Launch always repeats the inspection. */
export async function requireDockerHost(
  policy: DockerPolicy,
  host: DockerHost = productionDockerHost(),
): Promise<void> {
  requireAdmittedRun();
  const client = dockerClient(host, dockerHostUid(host));
  await client.inspect(policy);
}

/** Requires an admitted host and local daemon. No real provider token enters Docker. */
export async function withDockerContainer<T>(
  workspace: string,
  role: DockerRole,
  assets: DockerAssets,
  proxyPort: number,
  use: (container: DockerContainer) => Promise<T>,
  host: DockerHost = productionDockerHost(),
) {
  requireAdmittedRun();
  checkDockerWorktree(workspace);
  const hostUid = dockerHostUid(host);
  const uid = 10001,
    gid = 10001;
  for (const asset of [
    assets.archive,
    assets.bootstrap,
    assets.guest,
    assets.install,
    assets.delta,
    process.env.ARCHITECT_OS_RUNTIME_ROOT!,
  ])
    localOutside(workspace, asset);
  // The private copy is below this root. Nothing is made there that the engine could then neither mount nor remove.
  if (!validMountPath(process.env.ARCHITECT_OS_RUNTIME_ROOT!)) throw Error('DOCKER_RUNTIME_ROOT_UNMOUNTABLE');
  const { docker, env, command, checked, inspect } = dockerClient(host, hostUid);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'aos-docker-')));
  const kit = join(root, 'kit'),
    socket = join(root, 'responses.sock'),
    empty = join(root, 'empty'),
    staging = join(root, 'staging'),
    guestCopy = join(root, 'entry.py');
  const name = 'aos-docker-' + randomUUID();
  // The host may end before it cleans up, and its guest live on: how to remove both is written before either exists. It
  // is published whole, from the copy, where what an interruption leaves is no program: this session alone writes it.
  const program = removalProgram(process.env.ARCHITECT_OS_RUN_DIR!, name);
  mkdirSync(dirname(program), { recursive: true });
  publishPrivate(
    program,
    dockerRemovalProgram({
      client: docker,
      daemon: env.DOCKER_HOST,
      name,
      image: assets.policy.image,
      root,
      program,
    }),
    join(root, 'removal.sh'),
  );
  let created: string | undefined,
    requested = false;
  let primary: unknown;
  const operator = operatorEnd('DOCKER', name),
    { signal } = operator.stop;
  try {
    const { policy, python, imageId, rootless } = await inspect(assets.policy, signal);
    await command(
      python,
      ['-I', assets.install, assets.archive, kit, policy.archiveSha512, policy.clientSha256],
      signal,
    );
    copyFileSync(assets.bootstrap, join(kit, 'guest.py'));
    copyFileSync(assets.delta, join(kit, 'delta.py'));
    copyFileSync(assets.guest, guestCopy);
    for (const path of [join(kit, 'guest.py'), join(kit, 'delta.py'), guestCopy]) chmodSync(path, 0o444);
    // The rootless subordinate UID can read the mounted pinned kit without accessing the private parent.
    function readableKit(path: string) {
      chmodSync(path, 0o555);
      for (const n of readdirSync(path)) {
        const child = join(path, n);
        if (lstatSync(child).isDirectory()) readableKit(child);
      }
    }
    readableKit(kit);
    mkdirSync(empty, 0o700);
    chmodSync(empty, 0o555);
    const staged = stageDockerWorktree(workspace, staging, role === 'review');
    const dependencyPath = join(workspace, 'node_modules');
    // lstat does not follow links. Decide from a single observation of this directory entry.
    const dependencies = lstatSync(dependencyPath, { throwIfNoEntry: false })?.isDirectory()
      ? realpathSync(dependencyPath)
      : undefined;
    if (dependencies) {
      mkdirSync(join(staging, 'node_modules'), 0o700);
      chmodSync(join(staging, 'node_modules'), 0o555);
    }
    const paths = {} as Record<(typeof reservedDockerPaths)[number], string>;
    for (const part of reservedDockerPaths) paths[part] = join(staging, part);
    const launch: DockerLaunch = {
      name,
      role,
      workspace: staging,
      kit,
      guest: guestCopy,
      socket,
      empty,
      reservedSources: paths,
      ...(dependencies ? { dependencies } : {}),
      uid,
      gid,
      policy,
    };
    return await withDockerRelay(socket, proxyPort, async () => {
      // Refused here, the launch asked nothing of the daemon: the cleanup has no container to look for.
      const create = dockerCreateArguments(launch);
      requested = true;
      const id = await checked(create, signal);
      if (!/^[a-f0-9]{64}$/.test(id)) throw Error('DOCKER_CONTAINER_ID');
      created = id;
      const inspected = JSON.parse(await checked(['inspect', id], signal));
      if (!Array.isArray(inspected) || inspected.length !== 1 || inspected[0]?.Id !== id)
        throw Error('DOCKER_INSPECTION_REFUSED');
      requireDockerInspection(launch, imageId, inspected[0], rootless);
      const result = await use({
        name,
        signal,
        stop: () => operator.stop.abort(),
        uid,
        pipes: () =>
          host.spawn(docker, ['start', '--attach', '--interactive', id], {
            cwd: '/',
            env,
            signal,
            killSignal: 'SIGKILL',
            // This client passes the signals it receives to the guest. In the host's group, Ctrl-\ would kill the guest
            // before it opens its directories to the host, which could then no longer remove them.
            detached: true,
            stdio: 'pipe',
          }),
      });
      signal.throwIfAborted();
      // The session is complete and paid for: the operator can give this up, a late stop does not lose it.
      const ended = JSON.parse(await checked(['inspect', id], operator.leave));
      if (
        !Array.isArray(ended) ||
        ended.length !== 1 ||
        ended[0]?.Id !== id ||
        ended[0].State?.Running !== false ||
        ended[0].State.ExitCode !== 0
      )
        throw Error('DOCKER_CLIENT_FAILED');
      requireDockerInspection(launch, imageId, ended[0], rootless);
      return { name, result, base: staged.sha256 };
    });
  } catch (e) {
    primary = created && signal.aborted ? new DockerInterrupted(name) : e;
    throw primary;
  } finally {
    try {
      const cleanup = operator.leave;
      await operator.cleanUp(
        async () => {
          if (requested) {
            // A lost create response still requires inspection/removal of our unique name.
            const visible = (await checked(['ps', '-aq', '--filter', 'name=^/' + name + '$'], cleanup))
              .split('\n')
              .filter(Boolean);
            if (visible.length > 1 || visible.some((id) => !/^[a-f0-9]{12,64}$/.test(id)))
              throw Error('DOCKER_CLEANUP_INVALID');
            if (visible.length) await checked(['rm', '--force', name], cleanup);
            else if (!created) throw Error('DOCKER_CREATE_UNCONFIRMED');
            if ((await checked(['ps', '-aq', '--filter', 'name=^/' + name + '$'], cleanup)) !== '')
              throw Error('DOCKER_CLEANUP_INCOMPLETE');
          }
          // Only unseal the private worktree after the unique container was removed.
          host.removeStage(root, hostUid);
          rmSync(program);
        },
        `container ${name} or its private copy ${root}`,
        `sh ${shellWord(program)}`,
      );
    } catch (failed) {
      if (primary !== undefined) {
        const name =
          primary instanceof Error &&
          /^(?:DOCKER|OPENAI)_[A-Z_]+(?::(?:image|network|process|mounts|limits|client)(?:,(?:image|network|process|mounts|limits|client))*)?$/.test(
            primary.message,
          )
            ? primary.message
            : 'DOCKER_PRIMARY_FAILURE';
        const cleanupCode =
          failed instanceof Error && /^DOCKER_[A-Z_]+$/.test(failed.message)
            ? failed.message
            : 'DOCKER_STAGE_CLEANUP_FAILED';
        throw new Error(cleanupCode, { cause: new Error(name) });
      }
      throw failed;
    }
  }
}
