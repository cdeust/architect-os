// Host-only contract for the native Codex Docker alternative. A normal container shares the kernel:
// require a dedicated ephemeral runner, never a persistent untrusted PR runner.
import { isAbsolute, normalize, relative } from 'node:path';
import { z } from 'zod';
import type { ChildProcessWithoutNullStreams, SpawnOptionsWithoutStdio } from 'node:child_process';
import type { runInOwnGroup } from './own-group.js';
import type { removeDockerStage } from './docker-worktree.js';
import { provedIn } from './proved-decisions.js';

/** Trusted host primitives. Admission, command construction and both inspections stay in the runtime. */
export interface DockerHost {
  readonly platform: NodeJS.Platform;
  readonly arch: NodeJS.Architecture;
  readonly getuid?: () => number;
  readonly exists: (file: string) => boolean;
  readonly ownedSocket?: (path: string, uid: number) => boolean;
  readonly exec: typeof runInOwnGroup;
  readonly spawn: (
    file: string,
    args: string[],
    options: SpawnOptionsWithoutStdio,
  ) => ChildProcessWithoutNullStreams;
  readonly removeStage: typeof removeDockerStage;
}
export interface DockerContainer {
  readonly baseSha256?: string;
  name: string;
  signal: AbortSignal;
  /** Ends the container and its client: the session can no longer succeed. */
  stop: () => void;
  uid: number;
  pipes: () => ChildProcessWithoutNullStreams;
}

export const dockerPolicySchema = z.strictObject({
  image: z.string().regex(/^docker\.io\/library\/node@sha256:[0-9a-f]{64}$/),
  architecture: z.literal('amd64'),
  archive: z.string().regex(/^codex-[\d.]+-linux-x64\.tgz$/),
  archiveSha512: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
  clientVersion: z.string().min(1),
  clientSha256: z.string().regex(/^[0-9a-f]{64}$/),
  memoryBytes: z.int().positive(),
  nanoCpus: z.int().positive(),
  pidsLimit: z.int().positive(),
  tmpBytes: z.int().positive(),
});
export type DockerPolicy = z.infer<typeof dockerPolicySchema>;
export const armPolicySchema = dockerPolicySchema.extend({
  architecture: z.literal('arm64'),
  archive: z.string().regex(/^codex-[\d.]+-linux-arm64\.tgz$/),
});
export type ArmPolicy = z.infer<typeof armPolicySchema>;
export type DockerRole = 'build' | 'review';
export const ROOT = '/workspace';
const reserved = ['.git', '.claude', '.codex', 'steps', 'reflection'] as const;
interface Mount {
  readonly source: string;
  readonly target: string;
  readonly readOnly: boolean;
}
export interface DockerLaunch {
  readonly name: string;
  readonly role: DockerRole;
  readonly workspace: string;
  /** Prepared, pinned native executable resources (not a path chosen by the model). */
  readonly kit: string;
  readonly guest: string;
  readonly socket: string;
  readonly empty: string;
  readonly dependencies?: string;
  readonly reservedSources: Readonly<Record<(typeof reserved)[number], string>>;
  readonly uid: number;
  readonly gid: number;
  readonly policy: DockerPolicy;
}
export interface PortableLaunch {
  readonly name: string;
  readonly role: DockerRole | 'seed';
  readonly volume: string;
  readonly imageId: string;
  readonly policy: ArmPolicy;
}
/** The engine reads a mount as a line of CSV: a comma ends a field, and it refuses a quote inside one. */
export const validMountPath = (path: string) =>
  isAbsolute(path) && normalize(path) === path && !/[\0\r\n,:"]/.test(path);
// Every pair is checked in both directions. An ancestor can expose the whole workspace
// just as a descendant can make a host-only resource writable through the workspace.
function overlaps(roots: string[]) {
  return roots.some((root, i) =>
    roots.some((path, j) => i !== j && relative(root, path).split('/')[0] !== '..'),
  );
}
export function dockerMounts(launch: DockerLaunch): readonly Mount[] {
  const { workspace, kit, guest, socket, empty, reservedSources, role } = launch;
  const roots = [workspace, kit, guest, socket, empty];
  if (launch.dependencies !== undefined) roots.push(launch.dependencies);
  if (
    ![...roots, ...Object.values(reservedSources)].every(validMountPath) ||
    overlaps(roots) ||
    !equal(Object.keys(reservedSources).sort(), [...reserved].sort()) ||
    !['build', 'review'].includes(role) ||
    !Number.isSafeInteger(launch.uid) ||
    launch.uid <= 0 ||
    !Number.isSafeInteger(launch.gid) ||
    launch.gid <= 0 ||
    !/^aos-docker-[a-f0-9-]{36}$/.test(launch.name)
  )
    throw Error('DOCKER_LAUNCH_INVALID');
  for (const name of reserved) {
    const expected = workspace + '/' + name;
    if (
      reservedSources[name] !== expected &&
      !((name === '.claude' || name === '.codex') && reservedSources[name] === empty)
    )
      throw Error('DOCKER_RESERVED_MOUNT_INVALID');
  }
  const mounts: Mount[] = [
    { source: workspace, target: ROOT, readOnly: role === 'review' },
    { source: kit, target: '/opt/aos-builder', readOnly: true },
    { source: guest, target: '/opt/aos-guest.py', readOnly: true },
    { source: socket, target: '/run/aos-responses.sock', readOnly: true },
  ];
  if (launch.dependencies)
    mounts.push({ source: launch.dependencies, target: ROOT + '/node_modules', readOnly: true });
  // Always overlay the host-only evidence in the builder, even if the client changes its own rules.
  if (role === 'build')
    for (const name of reserved)
      mounts.push({ source: reservedSources[name], target: ROOT + '/' + name, readOnly: true });
  return mounts;
}
/** A text as one word of a shell command. */
export const shellWord = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export interface DockerRemoval {
  readonly client: string;
  readonly daemon: string;
  readonly name: string;
  readonly image: string;
  /** The private copy: a directory of the host that holds everything the guest could write. */
  readonly root: string;
  /** Where this very program is. */
  readonly program: string;
}
/**
 * The shell program that removes what a session may leave, without the rights of root on the host. Each step needs the
 * one before: while its container may live, the guest can still turn a removal of its directories elsewhere. They belong
 * to the subordinate account of the guest, which the root of the daemon's own user namespace can remove: the pinned
 * image does it, with nothing in sight but the copy. The program goes last, so that it can be run again until it ends.
 */
export function dockerRemovalProgram({ client, daemon, name, image, root, program }: DockerRemoval) {
  const copy = shellWord(root);
  return [
    'set -e',
    `export DOCKER_HOST=${shellWord(daemon)}`,
    `${client} rm --force ${name}`,
    `if [ -e ${copy} ]; then`,
    `  ${client} run --rm --pull never --network none --read-only --cap-drop ALL --cap-add DAC_OVERRIDE \\`,
    '    --cap-add FOWNER --security-opt no-new-privileges --user 0:0 \\',
    `    --mount ${shellWord(`type=bind,source=${root},target=/copy`)} \\`,
    `    --entrypoint /usr/bin/find ${shellWord(image)} /copy -mindepth 1 -delete`,
    `  rmdir ${copy}`,
    'fi',
    `rm ${shellWord(program)}`,
    '',
  ].join('\n');
}
interface ContainerProfile {
  name: string;
  policy: DockerPolicy | ArmPolicy;
  image: string;
  user: string;
  command: string[];
  tmpfs: Record<string, string>;
}
const temporary = (policy: DockerPolicy | ArmPolicy) => `rw,nosuid,nodev,size=${policy.tmpBytes}`;
function rootlessProfile(launch: DockerLaunch): ContainerProfile {
  const policy = dockerPolicySchema.parse(launch.policy);
  return {
    name: launch.name,
    policy,
    image: policy.image,
    user: `${launch.uid}:${launch.gid}`,
    command: ['-I', '/opt/aos-guest.py', launch.role, String(launch.uid), String(launch.gid)],
    tmpfs: { '/tmp': temporary(policy) },
  };
}
function portableProfile(launch: PortableLaunch): ContainerProfile {
  const { name, role, volume, imageId } = launch;
  const policy = armPolicySchema.parse(launch.policy);
  const session = typeof volume === 'string' && /^(aos-docker-[a-f0-9-]{36})-work$/.exec(volume);
  if (
    !['seed', 'build', 'review'].includes(role) ||
    !session ||
    name !== session[1] + (role === 'seed' ? '-seed' : '') ||
    typeof imageId !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(imageId)
  )
    throw Error('DOCKER_LAUNCH_INVALID');
  const tmpfs: Record<string, string> = { '/tmp': temporary(policy) };
  if (role === 'build') for (const part of reserved) tmpfs[ROOT + '/' + part] = 'ro,nosuid,nodev,noexec';
  return {
    name,
    policy,
    image: imageId,
    user: '10001:10001',
    command: ['-I', '-B', '/opt/aos-builder/portable.py', role, '10001', '10001'],
    tmpfs,
  };
}
function createArguments(profile: ContainerProfile, mounts: string[]): string[] {
  const p = profile.policy;
  const portable = p.architecture === 'arm64';
  return [
    'create',
    '--name',
    profile.name,
    '--platform',
    'linux/' + p.architecture,
    '--pull',
    'never',
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    // Only the independently checked rootless daemon needs the historical AppArmor exception.
    ...(portable ? [] : ['--security-opt', 'apparmor=unconfined']),
    '--ipc',
    'none',
    '--cgroupns',
    'private',
    '--user',
    profile.user,
    '--pids-limit',
    String(p.pidsLimit),
    '--memory',
    String(p.memoryBytes),
    '--memory-swap',
    String(p.memoryBytes),
    '--cpus',
    String(p.nanoCpus / 1e9),
    // For the portable protocol only the Python supervisor may hold the stdio descriptors.
    portable ? '--init=false' : '--init',
    '--log-driver',
    'none',
    '--interactive',
    ...Object.entries(profile.tmpfs).flatMap(([path, mode]) => ['--tmpfs', path + ':' + mode]),
    '--workdir',
    ROOT,
    ...mounts.flatMap((mount) => ['--mount', mount]),
    '--entrypoint',
    '/usr/bin/python3',
    profile.image,
    ...profile.command,
  ];
}
export function dockerCreateArguments(launch: DockerLaunch): string[] {
  return createArguments(
    rootlessProfile(launch),
    dockerMounts(launch).map(
      (m) =>
        `type=bind,source=${m.source},target=${m.target},bind-recursive=disabled,bind-propagation=rprivate${m.readOnly ? ',readonly' : ''}`,
    ),
  );
}
export function portableCreateArguments(launch: PortableLaunch): string[] {
  return createArguments(portableProfile(launch), [
    `type=volume,source=${launch.volume},target=${ROOT}${launch.role === 'review' ? ',readonly' : ''}`,
  ]);
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const empty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (Array.isArray(value) ? value.length === 0 : typeof value === 'object' && Object.keys(value).length === 0);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const scalar = (x: unknown): boolean => x === null || x === undefined || x === '';
interface DockerFacts {
  image: boolean;
  network: boolean;
  process: boolean;
  mounts: boolean;
  limits: boolean;
  client: boolean;
}
/** Inspect the actual container before start. Requested arguments by themselves prove nothing. */
export function dockerRootless(security: unknown, cgroup: unknown): boolean {
  return (
    Array.isArray(security) &&
    security.some((opt) => typeof opt === 'string' && /^name=rootless(?:,|$)/.test(opt)) &&
    cgroup === 'systemd/2'
  );
}
function bindsMatch(
  expected: readonly Mount[],
  container: Record<string, unknown>,
  host: Record<string, unknown>,
) {
  const mounts = Array.isArray(container.Mounts) ? container.Mounts.map(record) : undefined;
  const declared = Array.isArray(host.Mounts) ? host.Mounts.map(record) : undefined;
  return (
    mounts !== undefined &&
    declared !== undefined &&
    mounts.length === expected.length &&
    declared.length === expected.length &&
    expected.every(
      (m) =>
        mounts.some(
          (x) =>
            x.Type === 'bind' &&
            x.Source === m.source &&
            x.Destination === m.target &&
            x.RW === !m.readOnly &&
            x.Propagation === 'rprivate',
        ) &&
        declared.some(
          (x) =>
            x.Type === 'bind' &&
            x.Source === m.source &&
            x.Target === m.target &&
            (x.ReadOnly === m.readOnly || (!m.readOnly && x.ReadOnly === undefined)) &&
            record(x.BindOptions).NonRecursive === true &&
            record(x.BindOptions).Propagation === 'rprivate',
        ),
    )
  );
}
/** The daemon's local named volume is the only persistent mount. Check both declarations
 * and effective mounts, rejecting driver options that could turn a volume into a bind. */
function volumeMatches(
  launch: PortableLaunch,
  container: Record<string, unknown>,
  host: Record<string, unknown>,
) {
  const mounts = container.Mounts,
    declared = host.Mounts;
  if (!Array.isArray(mounts) || mounts.length !== 1 || !Array.isArray(declared) || declared.length !== 1)
    return false;
  const actual = record(mounts[0]),
    requested = record(declared[0]);
  const readOnly = launch.role === 'review';
  const volumes = record(container.Config).Volumes;
  return (
    (scalar(host.VolumeDriver) || host.VolumeDriver === 'local') &&
    (empty(volumes) || equal(volumes, { [ROOT]: {} })) &&
    actual.Type === 'volume' &&
    actual.Name === launch.volume &&
    actual.Driver === 'local' &&
    actual.Destination === ROOT &&
    actual.RW === !readOnly &&
    scalar(actual.Propagation) &&
    requested.Type === 'volume' &&
    requested.Source === launch.volume &&
    requested.Target === ROOT &&
    (requested.ReadOnly === readOnly || (!readOnly && requested.ReadOnly === undefined)) &&
    empty(requested.VolumeOptions) &&
    empty(requested.BindOptions) &&
    empty(requested.TmpfsOptions)
  );
}
function tmpfsMatches(expected: Record<string, string>, actual: unknown) {
  // Docker serializes tmpfs options as a map and may reorder its entries.
  return (
    isRecord(actual) &&
    Object.keys(expected).length === Object.keys(actual).length &&
    Object.entries(expected).every(([path, mode]) => actual[path] === mode)
  );
}
function inspectProfile(
  profile: ContainerProfile,
  imageId: string,
  raw: unknown,
  checkMounts: (container: Record<string, unknown>, host: Record<string, unknown>) => boolean,
): DockerFacts {
  const container = record(raw),
    host = record(container.HostConfig),
    config = record(container.Config);
  const p = profile.policy;
  const portable = p.architecture === 'arm64';
  const options = portable ? [] : ['apparmor=unconfined'];
  const state = record(container.State);
  const settings = container.NetworkSettings ?? {};
  const networks = record(settings).Networks ?? {};
  return {
    image:
      /^sha256:[a-f0-9]{64}$/.test(imageId) &&
      container.Image === imageId &&
      config.Image === profile.image &&
      container.Name === '/' + profile.name &&
      state.Running === false,
    network:
      host.NetworkMode === 'none' &&
      isRecord(settings) &&
      isRecord(networks) &&
      Object.keys(networks).every((name) => name === 'none') &&
      host.PublishAllPorts === false &&
      empty(host.PortBindings) &&
      empty(host.ExtraHosts) &&
      empty(host.Links) &&
      empty(host.Dns) &&
      empty(host.DnsSearch),
    process:
      host.Privileged === false &&
      host.ReadonlyRootfs === true &&
      equal(host.CapDrop, ['ALL']) &&
      empty(host.CapAdd) &&
      (equal(host.SecurityOpt, ['no-new-privileges', ...options]) ||
        equal(host.SecurityOpt, ['no-new-privileges=true', ...options])) &&
      scalar(host.PidMode) &&
      host.IpcMode === 'none' &&
      host.CgroupnsMode === 'private' &&
      scalar(host.UsernsMode) &&
      empty(host.Devices) &&
      empty(host.DeviceRequests) &&
      empty(host.GroupAdd) &&
      empty(host.Sysctls) &&
      host.Init === !portable &&
      record(host.LogConfig).Type === 'none' &&
      config.User === profile.user,
    mounts:
      checkMounts(container, host) &&
      empty(host.Binds) &&
      empty(host.VolumesFrom) &&
      tmpfsMatches(profile.tmpfs, host.Tmpfs),
    limits:
      host.Memory === p.memoryBytes &&
      host.MemorySwap === p.memoryBytes &&
      host.NanoCpus === p.nanoCpus &&
      host.PidsLimit === p.pidsLimit,
    client:
      equal(config.Entrypoint, ['/usr/bin/python3']) &&
      equal(config.Cmd, profile.command) &&
      config.WorkingDir === ROOT &&
      config.OpenStdin === true &&
      config.Tty === false,
  };
}
export function inspectedDocker(
  launch: DockerLaunch,
  imageId: string,
  raw: unknown,
  rootless: boolean,
): DockerFacts {
  const profile = rootlessProfile(launch);
  const expected = dockerMounts(launch);
  const facts = inspectProfile(profile, imageId, raw, (container, host) =>
    bindsMatch(expected, container, host),
  );
  return { ...facts, process: rootless && facts.process };
}
export function requirePortableInspection(launch: PortableLaunch, raw: unknown): void {
  requireContainer(
    inspectProfile(portableProfile(launch), launch.imageId, raw, (container, host) =>
      volumeMatches(launch, container, host),
    ),
  );
}
export function requireDockerInspection(
  launch: DockerLaunch,
  imageId: string,
  raw: unknown,
  rootless: boolean,
) {
  requireContainer(inspectedDocker(launch, imageId, raw, rootless));
}
function requireContainer(facts: DockerFacts) {
  // A container must not start unless the table proves every observed prerequisite.
  if (provedIn('planning_route')('container', { ...facts }) !== 'admitted')
    throw Error(
      'DOCKER_INSPECTION_REFUSED:' +
        Object.entries(facts)
          .filter(([, value]) => !value)
          .map(([key]) => key)
          .join(','),
    );
}
