import { join } from 'node:path';
import { readGateVerdict } from '@architect-os/sandbox/gate-receipt';
import { gateReportPath } from '@architect-os/sandbox/gate-reports';
import { runLocations } from '@architect-os/sandbox/runtime-context';
import type { Gate, GateVerdict } from '../domain/ports.js';
import { closedEnvironment, runToFile } from './host-process.js';

/** A nested Gate uses the admitted run. Only Git and the forge use the caller's identity. */
export class ProcessGate implements Gate {
  constructor(
    private readonly worktree: string,
    private readonly command: string[],
    private readonly log: string,
    private readonly env: Readonly<NodeJS.ProcessEnv>,
  ) {}

  verdict(): GateVerdict | undefined {
    const read = readGateVerdict(this.env.ARCHITECT_OS_RUNTIME_ROOT!, this.worktree);
    return read && { hash: read.sha, destination: read.destination };
  }

  /** The hosted candidate starts without dependencies. Give npm exactly the Gate's closed environment. */
  install(): Promise<number> {
    return this.execute(['npm', 'ci', '--ignore-scripts']);
  }

  run(): Promise<number> {
    return this.execute(this.command);
  }

  private async execute(command: readonly string[]): Promise<number> {
    const log = gateReportPath(this.env, this.log);
    const root = this.env.ARCHITECT_OS_RUNTIME_ROOT!,
      run = this.env.ARCHITECT_OS_RUN_DIR!;
    const environment = closedEnvironment(
      { names: ['PATH', 'PG_BIN'], env: this.env },
      {
        ...runLocations(root, run, this.env.HOME === join(run, 'home')),
        ARCHITECT_OS_RUNTIME_ROOT: root,
        ARCHITECT_OS_RUN_DIR: run,
        ARCHITECT_OS_ADMISSION_BINDING: this.env.ARCHITECT_OS_ADMISSION_BINDING!,
        ARCHITECT_OS_HOST_XDG_CONFIG_HOME: 'unset',
      },
    );
    const [program, ...args] = command;
    return runToFile(program as string, args, this.worktree, log, environment);
  }
}
