// Runtime runs a scenario makes itself: what a host entry reads of one, written here field by field.
import fs from 'node:fs';
import { dirname, join } from 'node:path';

/** A run bound to a runtime root as `aos` binds one, without its admission. */
export interface Context {
  root: string;
  run: string;
  env: Record<string, string>;
  receipt: string;
  marker: string;
}

export function locations(root: string, run: string) {
  return {
    TMPDIR: join(run, 'tmp'),
    TMP: join(run, 'tmp'),
    TEMP: join(run, 'tmp'),
    XDG_CONFIG_HOME: join(run, 'config'),
    XDG_DATA_HOME: join(run, 'data'),
    XDG_STATE_HOME: join(run, 'state'),
    XDG_CACHE_HOME: join(root, 'cache/xdg'),
    NODE_COMPILE_CACHE: join(root, 'cache/node'),
    npm_config_cache: join(root, 'cache/npm'),
    npm_config_logs_dir: join(run, 'npm-logs'),
    npm_config_userconfig: join(run, 'config/npm/user.npmrc'),
    npm_config_globalconfig: join(run, 'config/npm/global.npmrc'),
  };
}

export function bind(c: Context, bytes: string) {
  const stat = fs.statSync(c.run, { bigint: true });
  c.env['ARCHITECT_OS_ADMISSION_BINDING'] = [
    stat.dev,
    stat.ino,
    Buffer.from(bytes).toString('base64url'),
  ].join(':');
  fs.writeFileSync(c.receipt, bytes);
}

export function create(root: string, name: string): Context {
  const run = join(root, 'run', name),
    env = locations(root, run);
  for (const [key, path] of Object.entries(env)) {
    if (key === 'npm_config_userconfig' || key === 'npm_config_globalconfig') {
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, '');
    } else {
      fs.mkdirSync(path, { recursive: true });
    }
  }
  const c: Context = {
    root,
    run,
    env: {
      ...env,
      ARCHITECT_OS_RUNTIME_ROOT: root,
      ARCHITECT_OS_RUN_DIR: run,
      ARCHITECT_OS_HOST_XDG_CONFIG_HOME: 'unset',
    },
    receipt: join(run, 'admission.json'),
    marker: join(root, '.architect-os-runtime-root'),
  };
  const stat = fs.statSync(root, { bigint: true });
  fs.writeFileSync(c.marker, 'architect-os-runtime-root/v2\nenvironment=hosted-runner\n');
  bind(
    c,
    JSON.stringify({
      schema: 'architect-os-runtime-receipt/v2',
      run: name,
      admittedAt: '2026-11-21T00:00:00.000Z',
      command: 'other',
      environment: 'hosted-runner',
      policy: { version: 2, status: 'provisional' },
      floors: { rootBytes: '4294967296', homeBytes: '2147483648' },
      outputs: { maxBytesPerChannel: '67108864' },
      observations: {
        root: { device: String(stat.dev), inode: String(stat.ino), availableBytes: '9000000000' },
        home: { device: String(stat.dev), availableBytes: '9000000000' },
      },
    }) + '\n',
  );
  return c;
}
