import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { After, AfterAll, Before } from '@cucumber/cucumber';
import { PG_ENV, shareServer, startServer, stopServerSync } from './pg-server.js';
import type { ArchitectWorld } from './world.js';

// Before / After / AfterAll with { tags, timeout }: lib/support_code_library_builder/types.d.ts.
// The tag on Before is a hook tag (which scenarios the hook wraps), not a run filter.
// The server itself, the watchdog that starts it and stops it if this process is killed before AfterAll, and which
// failed starts are kept for the next scenarios: ./pg-server.ts.

const run = promisify(execFile);

const shared = shareServer(() => startServer());
let databases = 0;

Before({ tags: '@postgres', timeout: 120_000 }, async function (this: ArchitectWorld) {
  const server = await shared.get();
  const name = `scenario_${process.pid}_${++databases}`;
  await run(server.bin('createdb'), ['-h', server.socketDir, '-U', server.user, name], { env: PG_ENV });
  this.databaseUrl = `postgresql://${encodeURIComponent(server.user)}@/${name}?host=${encodeURIComponent(server.socketDir)}`;
});

After({ timeout: 30_000 }, async function (this: ArchitectWorld) {
  for (const cleanup of this.cleanups.splice(0).reverse()) await cleanup();
});

AfterAll({ timeout: 90_000 }, async () => {
  const server = await shared.started();
  if (server !== undefined) stopServerSync(server);
});
