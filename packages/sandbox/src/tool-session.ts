import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { z } from 'zod';
import { frames } from './frames.js';
import type { SandboxRunner } from './port.js';

/** What a launcher gives a session whose model is reached by the host: the sandbox of the same session with a client. */
export interface ToolPlace {
  readonly runner: (variables: Readonly<Record<string, string>>) => SandboxRunner;
  /** The Node of the launcher, which runs the tools in the sandbox. */
  readonly node: string;
  /** The program of the tools (`tool-guest-main.mjs`), which the sandbox has to be able to read. */
  readonly guest: string;
  /** The bytes a line of the sandbox can hold: the bound of an output channel of the admitted run. */
  readonly lineBytes: number;
}

/** The program of the tools ended, or wrote what it never writes: a command of the session can do both. */
export class ToolsLost extends Error {
  constructor() {
    super('SESSION_TOOLS_LOST');
  }
}

export type ToolCall = (name: string, given: string) => Promise<string>;

const answerSchema = z.strictObject({ id: z.string(), said: z.string() });

/**
 * Plays `turn` with the tools of a session (tool-guest.ts), in one sandbox of `profile` from its first call to its last.
 * No credential enters it. What it answers is text for the model: the host decides nothing from it, and a line that does
 * not answer the call it waits for ends the session.
 */
export async function withTools<T>(
  place: ToolPlace,
  { profile, cwd }: { readonly profile: string; readonly cwd: string },
  signal: AbortSignal,
  turn: (call: ToolCall) => Promise<T>,
): Promise<T> {
  // The profile opens one port of the host, for the proxy a client asks. There is no client: the host holds that port
  // and closes every connection, so that no other program can be the one that answers there.
  const held = createServer((socket) => socket.destroy()).listen(0, '127.0.0.1');
  try {
    await once(held, 'listening');
    const authProxyPort = String((held.address() as AddressInfo).port);
    const sandbox = await place.runner({ authProxyPort, sessionToken: '' }).start({
      profile,
      cwd,
      command: [place.node, place.guest],
    });
    const stop = () => void sandbox.stop();
    signal.addEventListener('abort', stop);
    try {
      if (signal.aborted) throw new ToolsLost();
      sandbox.stderr.resume();
      const lines = frames(sandbox.stdout, place.lineBytes);
      return await turn(async (name, given) => {
        const id = randomUUID();
        sandbox.stdin.write(JSON.stringify({ id, name, given }) + '\n');
        const line = await lines.next().catch(() => undefined);
        const answer = answerSchema.safeParse(line?.value).data;
        if (answer?.id !== id) throw new ToolsLost();
        return answer.said;
      });
    } finally {
      signal.removeEventListener('abort', stop);
      await sandbox.stop();
    }
  } finally {
    held.close();
  }
}
