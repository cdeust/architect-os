import { CallTool } from './application/call-tool.js';
import type { AuditLog, Authenticator, Clock, QuotaPolicy, ServiceClient } from './domain/ports.js';
import { InMemoryAuthenticator, InMemoryQuota, SystemClock } from './infrastructure/in-memory.js';
import { JsonLinesAuditLog } from './infrastructure/stdout-audit-log.js';
import { createHttpHost } from './presentation/http-host.js';
import { createGatewayServer } from './presentation/mcp-server.js';

export interface GatewayDependencies {
  auth: Authenticator;
  quota: QuotaPolicy;
  services: ServiceClient;
  audit: AuditLog;
  clock: Clock;
}

/** Composition root. All wiring of the gateway happens here. */
export function compose(deps: GatewayDependencies) {
  const callTool = new CallTool(deps.auth, deps.quota, deps.services, deps.audit, deps.clock);
  return { createServer: () => createGatewayServer(callTool) };
}

/** What the routing of brick 1b.4 is built from: the files of the topology and the adapters of its ports. */
export interface RoutingDependencies {
  files: import('./infrastructure/topology-files.js').TopologyFiles;
  runner: import('@architect-os/sandbox').SandboxRunner;
  launch: import('./infrastructure/module-host.js').ModuleLaunch;
  /** The MCP client of data, child of the gateway on stdio. */
  data: import('./infrastructure/mcp-routing.js').DataCaller;
  tokens: import('./domain/routing.js').TaskTokens;
  sandboxes: import('./domain/routing.js').TaskSandboxes;
  audit: AuditLog;
  clock: Clock;
  scheduler: import('./domain/ports.js').Scheduler;
  ids: import('./domain/routing.js').Ids;
  /** The workers of the agent tools, one sandbox per run. */
  workers: import('./domain/routing.js').AgentWorkers;
}

/**
 * Composes the routing of the tasks (docs/design/platform-v3-srt.md, §2, brick 1b.4): the topology loaded whole, or
 * refused before any module is launched; the modules hosted in their sandboxes; the router over them and data. Its
 * imports are inline so that the lines above keep their positions (tools/test-gate/mutation-debt.json).
 */
export async function composeRouting(deps: RoutingDependencies) {
  const { loadTopology } = await import('./infrastructure/topology-files.js');
  const { ModuleHost } = await import('./infrastructure/module-host.js');
  const { McpDataClient, McpTaskRegistry } = await import('./infrastructure/mcp-routing.js');
  const { TaskRouter } = await import('./application/task-router.js');
  const topology = loadTopology(deps.files);
  const modules = new ModuleHost(topology.servers, deps.runner, deps.launch);
  const router = new TaskRouter(
    topology,
    modules,
    new McpDataClient(deps.data),
    new McpTaskRegistry(deps.data),
    deps.tokens,
    deps.sandboxes,
    deps.audit,
    deps.clock,
    deps.scheduler,
    deps.ids,
    deps.workers,
  );
  return { router, modules };
}

/** What the native gateway is built from: the topology, its children as clients, the runners, the ports of the platform. */
export interface NativeDependencies {
  files: import('./infrastructure/topology-files.js').TopologyFiles;
  /** The MCP client of data. */
  data: import('./infrastructure/mcp-routing.js').DataCaller;
  /** The MCP client of the broker, and the port of its relay. */
  broker: import('./infrastructure/usage-adapters.js').BrokerClient;
  brokerPort: number;
  /** A runner with the variables of a profile: the callback port for a module; the broker port and the task token for a worker. */
  runners: (variables: Record<string, string>) => import('@architect-os/sandbox').SandboxRunner;
  /** The platform root: the `cwd` of the launches. */
  root: string;
  /** The port the callback host listens on, 0 for any free port. */
  callbackPort: number;
  auth: Authenticator;
  quota: QuotaPolicy;
  audit: AuditLog;
  clock: Clock;
  scheduler: import('./domain/ports.js').Scheduler;
  ids: import('./domain/routing.js').Ids;
  /** The profile of the tasks opened for the clients. */
  profile: string;
  /** The period of the probe of data by the usage forwarder. */
  probeMs: number;
}

/**
 * Composes the native gateway: the callback host of the modules on the loopback, the modules and the workers under their
 * sandboxes, the router, the usage of the broker written through data, and the MCP server of the clients over the
 * router. The caller owns data, the broker and the HTTP host of the clients.
 */
export async function composeNative(deps: NativeDependencies) {
  const { createCallbackHost } = await import('./presentation/callback-host.js');
  const { TaskSandboxGroups } = await import('./infrastructure/task-sandboxes.js');
  const { onUsage } = await import('./infrastructure/usage-adapters.js');
  const { RouterServices } = await import('./infrastructure/router-services.js');
  const { once } = await import('node:events');

  const topology = await profiledTopology(deps);
  const forwarder = await usageForwarder(deps);
  const groups = new TaskSandboxGroups();
  const workers = await workerHost(deps, topology.servers, groups);
  // Nothing listens and nothing is launched until the whole of it is composed: a module is launched at its first
  // call (ModuleHost), and its runner takes the callback port then, once the callback host listens. Once closed, the
  // host has no port left to give: no module is launched after close().
  const { router, modules } = await composeRouting(
    nativeRouting(deps, { tokens: forwarder, sandboxes: groups, workers }, () => listening().port),
  );
  const front = compose({
    auth: deps.auth,
    quota: deps.quota,
    services: new RouterServices(router, deps.profile),
    audit: deps.audit,
    clock: deps.clock,
  });
  const callback = createCallbackHost(router);
  const listening = () => callback.address() as import('node:net').AddressInfo;
  // Last: a port that cannot be listened on rejects, with nothing behind it to close and nothing of the caller
  // touched. `once` leaves no listener behind (node:events): a later error of the host is not swallowed.
  callback.listen(deps.callbackPort, '127.0.0.1');
  await once(callback, 'listening');
  onUsage(deps.broker, (record) => forwarder.receive(record));
  return {
    createServer: front.createServer,
    router,
    /** Where the callback host of the modules listens: the loopback, and its port. */
    callback: { address: listening().address, port: listening().port },
    /**
     * Ends the open tasks and waits for what the router has under way (a call in flight, hence the worker it runs),
     * stops the modules, closes the callback host: each step is attempted whatever the one before did, so that a
     * failure leaves no sandbox running and nothing listening; close() then rejects with the first failure. The steps
     * run one after the other and set no bound: a registry that does not answer delays the stop of the modules, up
     * to the timeout of its MCP request. Whoever calls close() bounds it.
     */
    close: () =>
      inTurn([
        () => router.shutdown(),
        () => modules.close(),
        () => new Promise<void>((resolve) => callback.close(() => resolve())),
      ]),
  };
}

/** The topology, whose profiles hold the one of the tasks opened for the clients. */
async function profiledTopology(deps: NativeDependencies) {
  const { loadTopology } = await import('./infrastructure/topology-files.js');
  const { GatewayError } = await import('./domain/errors.js');
  // A profile the topology does not hold is refused here, with the topology, not at the first call of a client.
  const topology = loadTopology(deps.files);
  if (!topology.clients.profiles.some((profile) => profile.name === deps.profile))
    throw new GatewayError('UNKNOWN_PROFILE', `no profile ${deps.profile}`);
  return topology;
}

/** The forwarder of the usage of the broker to data, which gives the task tokens of the router. */
async function usageForwarder(deps: NativeDependencies) {
  const { McpBrokerControl, McpUsageSink } = await import('./infrastructure/usage-adapters.js');
  const { UsageForwarder } = await import('./application/usage-forwarder.js');
  return new UsageForwarder(
    new McpUsageSink(deps.data),
    new McpBrokerControl(deps.broker),
    deps.scheduler,
    deps.probeMs,
  );
}

/** The host of the workers: each run under the profile `worker`, with the broker port and its task token. */
async function workerHost(
  deps: NativeDependencies,
  servers: ReturnType<typeof import('./infrastructure/topology-files.js').loadTopology>['servers'],
  groups: import('./infrastructure/task-sandboxes.js').TaskSandboxGroups,
) {
  const { WorkerHost } = await import('./infrastructure/worker-host.js');
  return new WorkerHost(
    servers,
    ({ taskToken }) => deps.runners({ brokerPort: String(deps.brokerPort), taskToken }),
    { profile: 'worker', cwd: deps.root },
    groups,
  );
}

/** What the routing of the native gateway is built from: its modules start with the callback port, read at launch. */
function nativeRouting(
  deps: NativeDependencies,
  parts: Pick<RoutingDependencies, 'tokens' | 'sandboxes' | 'workers'>,
  callbackPort: () => number,
): RoutingDependencies {
  return {
    files: deps.files,
    runner: { start: (request) => deps.runners({ callbackPort: String(callbackPort()) }).start(request) },
    launch: { profile: 'module', cwd: deps.root },
    data: deps.data,
    tokens: parts.tokens,
    sandboxes: parts.sandboxes,
    audit: deps.audit,
    clock: deps.clock,
    scheduler: deps.scheduler,
    ids: deps.ids,
    workers: parts.workers,
  };
}

/** Runs each step after the one before, whatever it did; once all have run, rejects with the first failure. */
async function inTurn(steps: readonly (() => Promise<unknown>)[]): Promise<void> {
  const failures: unknown[] = [];
  for (const step of steps) await step().catch((error: unknown) => failures.push(error));
  if (failures.length > 0) throw failures[0];
}

/** What the process of the native gateway is given: everything that touches the outside, so that a scenario drives it. */
export interface NativeHost {
  env: Readonly<Record<string, string | undefined>>;
  /** The platform root and the absolute path of node, for the configuration. */
  root: string;
  node: string;
  /** The refusals of the process, and what its children write on their stderr, each line prefixed by the name of its process. */
  stderr: import('node:stream').Writable;
  audit: AuditLog;
  /** What starts a child by name, over the closed list of the configuration; `log` takes what a child writes on its stderr. */
  launch(
    processes: import('./infrastructure/native-config.js').NativeConfig['processes'],
    log: (name: string, text: string) => void,
  ): { start(name: string): Promise<import('@architect-os/sandbox').NativeChild> };
  runners: NativeDependencies['runners'];
  /** Resolves when the process is asked to stop. */
  stopped: Promise<void>;
  /** The bound of the stop, from its beginning, on `scheduler`. */
  graceMs: number;
  scheduler: import('./domain/ports.js').Scheduler;
  /** The period of the probe of data by the usage forwarder. */
  probeMs: number;
}

/**
 * The process of the native gateway (docs/design/platform-v3-srt.md, §8, 1b.6a): data and the broker as children
 * on their stdio, the composition, the HTTP host of the clients on the loopback; it runs until it is asked to stop or
 * a child exits (the gateway does not outlive them, §2). Resolves with the exit code, once the children have exited:
 * 0 when asked to stop, 1 for a refused configuration, a failed start, a child that exited or a stop that failed.
 *
 * The stop is the same whatever led to it: the HTTP host ends its connections and the composition closes; once that
 * is over, or `graceMs` after the stop began, every sandbox still alive is killed; then the children are closed. Past
 * the bound the composition is left behind, not cancelled: it goes on as long as the process lives, stops a
 * sandbox whose launch ends later (ModuleHost.close waits for the launches; a worker whose call is cancelled stops
 * itself). A stop asked while the process starts waits for the start: nothing but the two children exists until then,
 * and they end with their stdin if the process is killed.
 */
export async function serveNative(host: NativeHost): Promise<number> {
  const { readNativeConfig } = await import('./infrastructure/native-config.js');

  const say = (text: string): void => void host.stderr.write(`${text}\n`);
  let config;
  try {
    config = readNativeConfig(host.env, host.root, host.node);
  } catch (error) {
    say(`gateway: ${(error as Error).message}`);
    return 1;
  }
  let code = 0;
  const lines = childLines(say);
  const run: NativeRun = {
    host,
    fail: (error) => {
      code = 1;
      say(`gateway: ${(error as Error).message}`);
    },
    children: [],
    live: new Set(),
  };
  await serveUntilStop(run, config, lines.log).catch(run.fail);
  await stopNative(run);
  lines.flush();
  return code;
}

/** The state of the process of the native gateway, from its start to its stop. */
interface NativeRun {
  readonly host: NativeHost;
  /** Records a failure: the exit code becomes 1, and its message is said. */
  readonly fail: (error: unknown) => void;
  /** The children started, data then the broker. */
  readonly children: import('@architect-os/sandbox').NativeChild[];
  /**
   * Every sandbox the runners start, kept until it exits: a sandbox is a detached process group, it survives the
   * gateway if nobody kills it.
   */
  readonly live: Set<import('@architect-os/sandbox').Sandbox>;
  composed?: Awaited<ReturnType<typeof composeNative>>;
  web?: import('node:http').Server;
}

/**
 * What the children write, said line by line: it comes in chunks, so a line is said once whole (`log`), and the last
 * one when the children are gone (`flush`).
 */
function childLines(say: (text: string) => void) {
  const partial = new Map<string, string>();
  return {
    log: (name: string, text: string): void => {
      const lines = `${partial.get(name) ?? ''}${text}`.split('\n');
      partial.set(name, lines.pop()!);
      for (const line of lines) say(`${name}: ${line}`);
    },
    flush: (): void => {
      for (const [name, rest] of partial) if (rest !== '') say(`${name}: ${rest}`);
    },
  };
}

/** The runners of the host, each sandbox they start kept in `live` until it exits. */
function trackedRunners(
  host: NativeHost,
  live: Set<import('@architect-os/sandbox').Sandbox>,
): NativeDependencies['runners'] {
  return (variables) => tracked(host.runners(variables), live);
}

/** `runner`, each sandbox it starts kept in `live` until it exits. */
function tracked(
  runner: import('@architect-os/sandbox').SandboxRunner,
  live: Set<import('@architect-os/sandbox').Sandbox>,
): import('@architect-os/sandbox').SandboxRunner {
  return {
    start: async (request) => {
      const sandbox = await runner.start(request);
      live.add(sandbox);
      void sandbox.exited.then(() => live.delete(sandbox));
      return sandbox;
    },
  };
}

/**
 * Starts data and the broker, composes the gateway and serves its clients over HTTP on the loopback, until the process
 * is asked to stop or a child exits. Rejects with what failed before that.
 */
async function serveUntilStop(
  run: NativeRun,
  config: import('./infrastructure/native-config.js').NativeConfig,
  log: (name: string, text: string) => void,
): Promise<void> {
  const { connectOverStreams } = await import('./infrastructure/stream-transport.js');
  const { RandomIds } = await import('./infrastructure/mcp-routing.js');
  const { once } = await import('node:events');
  const { host } = run;
  const connected = (child: (typeof run.children)[number]) => connectOverStreams(child.stdout, child.stdin);
  const launcher = host.launch(config.processes, log);
  const data = await launcher.start('data');
  run.children.push(data);
  const broker = await launcher.start('broker');
  run.children.push(broker);
  const clock = new SystemClock();
  run.composed = await composeNative({
    files: config.files,
    data: await connected(data),
    broker: await connected(broker),
    brokerPort: config.brokerPort,
    runners: trackedRunners(host, run.live),
    root: host.root,
    callbackPort: 0,
    auth: new InMemoryAuthenticator(
      new Map([...config.tokens].map(([token, subject]) => [token, { subject }])),
    ),
    quota: new InMemoryQuota(config.quotaPerMinute, 60_000, clock),
    audit: host.audit,
    clock,
    scheduler: host.scheduler,
    ids: new RandomIds(),
    profile: config.profile,
    probeMs: host.probeMs,
  });
  run.web = createHttpHost(run.composed.createServer);
  run.web.listen(config.port, '127.0.0.1');
  // `once` rejects when the host emits `error` first: a port that is taken.
  await once(run.web, 'listening');
  const first = await Promise.race([
    host.stopped.then(() => undefined),
    data.exited.then(() => 'data'),
    broker.exited.then(() => 'broker'),
  ]);
  if (first !== undefined) run.fail(new Error(`${first} exited`));
}

/**
 * The stop. Past the bound the composition is left behind: what it could not stop in time is killed here, and what it
 * reports from then on is said to come after the bound. The children are closed last.
 */
async function stopNative(run: NativeRun): Promise<void> {
  const { host, fail } = run;
  const serving = run.web;
  let behind = false;
  const closing = (async () => {
    if (serving?.listening)
      await new Promise<void>((done) => {
        serving.close(() => done());
        serving.closeAllConnections();
      });
    await run.composed?.close();
  })().catch((error: unknown) =>
    fail(behind ? new Error(`after the bound: ${(error as Error).message}`) : error),
  );
  await Promise.race([closing, new Promise<void>((bound) => host.scheduler.after(host.graceMs, bound))]);
  behind = true;
  await Promise.all(
    [...run.live].map((sandbox) =>
      sandbox
        .stop()
        .catch((error: unknown) => fail(new Error(`killing a sandbox: ${(error as Error).message}`))),
    ),
  );
  await Promise.all(run.children.map((child) => child.close()));
}

/** What the entry reads of its process; `process` is one. */
export interface GatewayProcess {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly execPath: string;
  readonly stderr: import('node:stream').Writable;
  on(signal: 'SIGTERM' | 'SIGINT', stop: () => void): unknown;
}

/**
 * The host of the real process, for `entry`, the URL of its entry file (gateway/dist/src/serve.js: three levels under
 * the platform root): the real launcher of the two children, the srt runner of the sandboxes, the audit log on stdout,
 * a stop on SIGTERM and SIGINT. The entry file itself holds nothing a scenario could not reach here.
 */
export async function nativeHost(proc: GatewayProcess, entry: string): Promise<NativeHost> {
  const { realpathSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { NativeLauncher, SrtSandboxRunner, processRunnerOptions, timer } =
    await import('@architect-os/sandbox');
  const { TimerScheduler } = await import('./infrastructure/usage-adapters.js');
  const root = realpathSync(fileURLToPath(new URL('../../../', entry)));
  return {
    env: proc.env,
    root,
    node: proc.execPath,
    stderr: proc.stderr,
    audit: new JsonLinesAuditLog(),
    // A child is given 5 s between the end of its stdin and its kill; the stop of the gateway 10 s before it kills
    // the sandboxes that are left (srt then gives a group 2 s): 17 s at worst from the signal to the end, under the
    // 20 s a supervisor such as launchd leaves by default. The usage forwarder probes data every second while down.
    launch: (processes, log) => new NativeLauncher(processes, { graceMs: 5000, schedule: timer, log }),
    runners: (variables) => new SrtSandboxRunner(processRunnerOptions(root, proc.execPath, variables)),
    // The listeners stay: a second signal during the stop (a double Ctrl-C) is ignored instead of ending the
    // process by its default action, with its sandboxes left behind.
    stopped: new Promise<void>((resolve) => {
      proc.on('SIGTERM', resolve);
      proc.on('SIGINT', resolve);
    }),
    graceMs: 10_000,
    scheduler: new TimerScheduler(),
    probeMs: 1000,
  };
}
