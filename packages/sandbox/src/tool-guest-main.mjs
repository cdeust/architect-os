// The entry of the tools of a session, run by Node inside srt (tool-session.ts). The two folders are those the profile
// gives every session of the sandbox.
import { join } from 'node:path';
import { serveTools } from './tool-guest.ts';

const { CLAUDE_CONFIG_DIR, TMPDIR } = process.env;
await serveTools(process.stdin, process.stdout, {
  worktree: process.cwd(),
  outputs: join(TMPDIR, 'commands'),
  settings: join(CLAUDE_CONFIG_DIR, 'settings.json'),
});
// A command left in the background ends with the session.
process.exit();
