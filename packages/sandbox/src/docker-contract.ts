// Host-only contract for the native Codex Docker alternative. A normal container shares the kernel:
// require a dedicated ephemeral runner, never a persistent untrusted PR runner.
import { isAbsolute, normalize, relative } from 'node:path';
import { z } from 'zod';
import { provedIn } from './proved-decisions.js';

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
const exactPath = (path: string) => isAbsolute(path) && normalize(path) === path && !/[\0\r\n,:]/.test(path);
function outside(workspace: string, path: string) {
  return relative(workspace, path).split('/')[0] === '..';
}
const inside = (root: string, path: string) => path === root || path.startsWith(root + '/');
export function dockerMounts(launch: DockerLaunch): readonly Mount[] {
  const { workspace, kit, guest, socket, empty, reservedSources, role } = launch;
  if (
    ![workspace, kit, guest, socket, empty, ...Object.values(reservedSources)].every(exactPath) ||
    [kit, guest, socket, empty].some((path) => !outside(workspace, path)) ||
    new Set([kit, guest, socket, empty]).size !== 4 ||
    [kit, guest, socket, empty].some((path) =>
      [kit, guest, socket, empty].some((other) => other !== path && inside(path, other)),
    ) ||
    (launch.dependencies !== undefined &&
      (!exactPath(launch.dependencies) ||
        !outside(workspace, launch.dependencies) ||
        [kit, guest, socket, empty].some(
          (path) => inside(path, launch.dependencies!) || inside(launch.dependencies!, path),
        ))) ||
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
const temporary = (policy: DockerPolicy) => `rw,nosuid,nodev,size=${policy.tmpBytes}`;
export function dockerCreateArguments(launch: DockerLaunch): string[] {
  const p = dockerPolicySchema.parse(launch.policy);
  const mounts = dockerMounts(launch);
  return [
    'create',
    '--name',
    launch.name,
    '--platform',
    'linux/amd64',
    '--pull',
    'never',
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    // Rootless daemon is independently checked; AppArmor profiles are not applied in this mode.
    '--security-opt',
    'apparmor=unconfined',
    '--ipc',
    'none',
    '--cgroupns',
    'private',
    '--user',
    `${launch.uid}:${launch.gid}`,
    '--pids-limit',
    String(p.pidsLimit),
    '--memory',
    String(p.memoryBytes),
    '--memory-swap',
    String(p.memoryBytes),
    '--cpus',
    String(p.nanoCpus / 1e9),
    '--init',
    '--log-driver',
    'none',
    '--interactive',
    '--tmpfs',
    '/tmp:' + temporary(p),
    '--workdir',
    ROOT,
    ...mounts.flatMap((m) => [
      '--mount',
      `type=bind,source=${m.source},target=${m.target},bind-recursive=disabled,bind-propagation=rprivate${m.readOnly ? ',readonly' : ''}`,
    ]),
    '--entrypoint',
    '/usr/bin/python3',
    p.image,
    '-I',
    '/opt/aos-guest.py',
    launch.role,
    String(launch.uid),
    String(launch.gid),
  ];
}
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const empty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (Array.isArray(value)
    ? value.length === 0
    : typeof value === 'object' && Object.keys(record(value)).length === 0);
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
export function inspectedDocker(
  launch: DockerLaunch,
  imageId: string,
  raw: unknown,
  rootless: boolean,
): DockerFacts {
  const p = dockerPolicySchema.parse(launch.policy);
  const expected = dockerMounts(launch),
    container = record(raw),
    host = record(container.HostConfig),
    config = record(container.Config);
  const mounts = Array.isArray(container.Mounts) ? container.Mounts.map(record) : [];
  const declared = Array.isArray(host.Mounts) ? host.Mounts.map(record) : [];
  const each = expected.every(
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
  );
  const state = record(container.State);
  const networks = record(record(container.NetworkSettings).Networks);
  return {
    image:
      /^sha256:[a-f0-9]{64}$/.test(imageId) &&
      container.Image === imageId &&
      config.Image === p.image &&
      container.Name === '/' + launch.name &&
      state.Running === false,
    network:
      host.NetworkMode === 'none' &&
      Object.keys(networks).every((name) => name === 'none') &&
      host.PublishAllPorts === false &&
      empty(host.PortBindings) &&
      empty(host.ExtraHosts) &&
      empty(host.Links) &&
      empty(host.Dns) &&
      empty(host.DnsSearch),
    process:
      rootless &&
      host.Privileged === false &&
      host.ReadonlyRootfs === true &&
      equal(host.CapDrop, ['ALL']) &&
      empty(host.CapAdd) &&
      (equal(host.SecurityOpt, ['no-new-privileges', 'apparmor=unconfined']) ||
        equal(host.SecurityOpt, ['no-new-privileges=true', 'apparmor=unconfined'])) &&
      scalar(host.PidMode) &&
      host.IpcMode === 'none' &&
      host.CgroupnsMode === 'private' &&
      scalar(host.UsernsMode) &&
      empty(host.Devices) &&
      empty(host.DeviceRequests) &&
      empty(host.GroupAdd) &&
      empty(host.Sysctls) &&
      host.Init === true &&
      record(host.LogConfig).Type === 'none' &&
      config.User === `${launch.uid}:${launch.gid}`,
    mounts:
      each &&
      mounts.length === expected.length &&
      declared.length === expected.length &&
      empty(host.Binds) &&
      empty(host.VolumesFrom) &&
      equal(host.Tmpfs, { '/tmp': temporary(p) }),
    limits:
      host.Memory === p.memoryBytes &&
      host.MemorySwap === p.memoryBytes &&
      host.NanoCpus === p.nanoCpus &&
      host.PidsLimit === p.pidsLimit,
    client:
      equal(config.Entrypoint, ['/usr/bin/python3']) &&
      equal(config.Cmd, ['-I', '/opt/aos-guest.py', launch.role, String(launch.uid), String(launch.gid)]) &&
      config.WorkingDir === ROOT &&
      config.OpenStdin === true &&
      config.Tty === false,
  };
}
export function requireDockerInspection(
  launch: DockerLaunch,
  imageId: string,
  raw: unknown,
  rootless: boolean,
) {
  const facts = inspectedDocker(launch, imageId, raw, rootless);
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
