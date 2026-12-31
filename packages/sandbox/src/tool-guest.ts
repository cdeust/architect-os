// The tools of a session whose model is reached by the host, not by a client in the sandbox: the Bash, Read, Edit and
// Write that Claude Code has there. This program runs inside srt, next to what the model runs, so it holds nothing to
// protect: srt bounds it like any command, and the host reads its lines as text for the model, never as a fact.
// Node runs this file as it is (tool-guest-main.mjs): it imports packages only, and no TypeScript syntax Node cannot strip.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { LONGEST_TIMER_MS } from '@architect-os/contracts';
import { z } from 'zod';

/**
 * The bytes one answer shows. Nothing is cut: the rest is in the file the answer names, and `read` goes on from there.
 * The figure is the length Claude Code shows of a command (https://code.claude.com/docs/en/tools-reference).
 */
export const PAGE = 30_000;
/** The seconds a command is waited for when the model gives none, those of Claude Code: it then goes on by itself. */
const WAIT = 120;

const path = z.string().min(1).describe('Absolute, or relative to the worktree.');

/** The rule of the profile each tool needs (`permissions` of its settings.json), what it does and what it takes. */
export const guestTools = {
  bash: {
    permission: 'Bash',
    description: [
      'Runs a command with bash, from the root of the worktree, and answers its exit code and its output, stderr included.',
      'Search with grep, find and git. Each command is a new shell.',
      'A command still running after wait_seconds goes on in the background, and the answer names its process and the file its output goes to.',
      'A long output is kept whole in a file that the answer names.',
    ].join(' '),
    input: z.strictObject({
      command: z.string().min(1),
      wait_seconds: z.int().positive().nullable().describe(`Null for ${WAIT}.`),
    }),
  },
  read: {
    permission: 'Read',
    description: `Reads a UTF-8 file from a byte offset, ${PAGE} bytes at a time. The answer says where to read on.`,
    input: z.strictObject({
      path,
      offset: z.int().nonnegative().nullable().describe('In bytes. Null for 0.'),
    }),
  },
  edit: {
    permission: 'Edit',
    description:
      'Replaces an exact text in a file. old_string must be there once, unless replace_all replaces every occurrence.',
    input: z.strictObject({
      path,
      old_string: z.string().min(1),
      new_string: z.string(),
      replace_all: z.boolean(),
    }),
  },
  write: {
    permission: 'Edit',
    description: 'Creates a file with this text, or replaces all of its text. Creates its folders.',
    input: z.strictObject({ path, content: z.string() }),
  },
} as const;
type Tool = keyof typeof guestTools;
type Input<Name extends Tool> = z.infer<(typeof guestTools)[Name]['input']>;

export interface GuestPlace {
  readonly worktree: string;
  /** Where the outputs of the commands are kept: a folder this program creates. */
  readonly outputs: string;
  /** The settings.json of the profile, whose path rules hold here as in Claude Code. */
  readonly settings: string;
}

const settingsSchema = z.object({
  permissions: z.object({ allow: z.array(z.string()), deny: z.array(z.string()) }),
});

/**
 * The path rules of a profile. `Read` alone is every path; `Edit(//a)` and `Edit(//a/**)` are `/a` and what it holds. A
 * rule of another shape on Read or Edit is refused at the start: ignored, it would open what it closes. The patterns of
 * Bash are not read: srt closes what they name, whichever command asks for it.
 */
function pathRules(rules: readonly string[]) {
  return rules
    .filter((rule) => !rule.startsWith('Bash'))
    .map((rule) => {
      const found = /^(Read|Edit)(?:\(\/(\/[^*]+?)(?:\/\*\*)?\))?$/.exec(rule);
      if (!found) throw Error('TOOL_GUEST_RULE');
      const [, tool, root] = found;
      const holds = (file: string) => root === undefined || file === root || file.startsWith(root + '/');
      return { tool, holds };
    });
}

function permissions(settings: string) {
  const { allow, deny } = settingsSchema.parse(JSON.parse(String(readFileSync(settings)))).permissions;
  const allowed = pathRules(allow);
  const denied = pathRules(deny);
  return (tool: 'Read' | 'Edit', file: string) =>
    allowed.some((rule) => rule.tool === tool && rule.holds(file)) &&
    // A path the session cannot read is one it cannot change either, as in Claude Code.
    !denied.some((rule) => (rule.tool === tool || rule.tool === 'Read') && rule.holds(file));
}

/** What the link at this path names, if one can be read there. */
function linkAt(file: string): string | undefined {
  try {
    return readlinkSync(file);
  } catch {
    return undefined;
  }
}

/**
 * Where a path leads, whatever links are on its way. What cannot be reached is named under the folder that can: absent,
 * under a file, or closed by srt, which each system shows in its own way, it has the same name for the rules. `lost` is
 * the error of a link to nothing on the way: a write through it would create a file that is not where the path says.
 */
function real(file: string, followed: readonly string[] = []): { file: string; lost?: unknown } {
  try {
    return { file: realpathSync(file) };
  } catch (error) {
    // A loop leads nowhere, and has no other name.
    if (followed.includes(file)) throw error;
    const folder = real(dirname(file), followed);
    const target = linkAt(file);
    if (target === undefined) return { ...folder, file: join(folder.file, basename(file)) };
    return { file: real(resolve(folder.file, target), [...followed, file]).file, lost: error };
  }
}

/** Whether srt closes this path by a device: on Linux it puts one on the first part of a closed path that is not there. */
function masked(file: string): boolean {
  try {
    return statSync(file).isCharacterDevice();
  } catch {
    return masked(dirname(file));
  }
}

/** Whether an error says that the system refuses, by a mode or by srt: EPERM under srt on macOS, EROFS on Linux. */
export const closes = (error: unknown): boolean =>
  ['EACCES', 'EPERM', 'EROFS'].includes((error as NodeJS.ErrnoException).code!);

/** The text of a file from a byte offset, one page of it, cut between two characters. */
function page(file: string, offset: number): string {
  // Without O_NONBLOCK, opening a named pipe waits for a writer.
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) throw Error('Not a regular file: ' + file);
    // One byte more than a page says whether the file goes on, and whether a character does.
    const bytes = Buffer.alloc(PAGE + 1);
    const read = readSync(descriptor, bytes, 0, PAGE + 1, offset);
    if (read <= PAGE) return bytes.toString('utf8', 0, read);
    let end = PAGE;
    // At most three bytes of a character are before the cut. In a file that is not text, this still moves on.
    while (end > PAGE - 3 && (bytes[end]! & 0xc0) === 0x80) end--;
    const next = offset + end;
    return `${bytes.toString('utf8', 0, end)}\n[Bytes ${offset} to ${next} of ${stat.size}. Use read on ${file} with offset ${next} for the rest.]`;
  } finally {
    closeSync(descriptor);
  }
}

/** What a model reads of a refusal, so that it can correct what it gave. */
export const explained = (error: unknown): string =>
  error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message;

/** Serves the calls of the host, one line each and one at a time, until it ends the input. */
export async function serveTools(input: Readable, output: Writable, place: GuestPlace): Promise<void> {
  const permitted = permissions(place.settings);
  mkdirSync(place.outputs, { mode: 0o700 });
  let commands = 0;

  /**
   * Uses a file this session can read, or change. A refusal has the same words whether it comes from a rule of the
   * profile or from the system, whose own words change from one to the other.
   */
  function using(tool: 'Read' | 'Edit', asked: string, use: (file: string) => string): string {
    const { file, lost } = real(resolve(place.worktree, asked));
    const refused = `${tool} is not permitted on ${file}`;
    if (!permitted(tool, file) || (tool === 'Edit' && masked(file))) throw Error(refused);
    if (lost) throw lost;
    try {
      return use(file);
    } catch (error) {
      throw closes(error) ? Error(refused) : error;
    }
  }

  /** Changes a file. Opening a named pipe would wait for its other end, as long as the session lasts. */
  const changing = (asked: string, change: (file: string) => string): string =>
    using('Edit', asked, (file) => {
      if (statSync(file, { throwIfNoEntry: false })?.isFile() === false)
        throw Error('Not a regular file: ' + file);
      return change(file);
    });

  async function bash({ command, wait_seconds }: Input<'bash'>): Promise<string> {
    const file = join(place.outputs, `command-${++commands}.txt`);
    // A file and not a pipe: nothing is lost, and a process left in the background does not hold the answer.
    const descriptor = openSync(file, 'wx', 0o600);
    const child = spawn('bash', ['-c', command], {
      cwd: place.worktree,
      stdio: ['ignore', descriptor, descriptor],
    });
    closeSync(descriptor);
    const ended = once(child, 'exit').then(([code, signal]) => `[${signal ?? 'exit code ' + code}]`);
    // A longer timer of Node ends at once. This one keeps no process alive once the command has ended.
    const late = AbortSignal.timeout(Math.min((wait_seconds ?? WAIT) * 1000, LONGEST_TIMER_MS));
    const end = await Promise.race([ended, once(late, 'abort')]);
    if (typeof end === 'string') return `${end}\n${page(file, 0)}`;
    void ended.then((said) => appendFileSync(file, `\n${said}\n`));
    return `[Still running as process ${child.pid}. Its output, then its exit code, go to ${file}]\n${page(file, 0)}`;
  }

  const edit = ({ path: asked, old_string, new_string, replace_all }: Input<'edit'>): string =>
    changing(asked, (file) => {
      // A file of another encoding is refused: written back, it would lose what could not be read.
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
      const parts = text.split(old_string);
      const found = parts.length - 1;
      if (found === 0) throw Error('old_string is not in ' + file);
      if (found > 1 && !replace_all) throw Error(`old_string is ${found} times in ${file}`);
      writeFileSync(file, parts.join(new_string));
      return `Replaced ${found} in ${file}`;
    });

  const write = ({ path: asked, content }: Input<'write'>): string =>
    changing(asked, (file) => {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
      return 'Wrote ' + file;
    });

  const read = ({ path: asked, offset }: Input<'read'>): string =>
    using('Read', asked, (file) => page(file, offset ?? 0));

  const play = { bash, read, edit, write };

  /** What the model reads of a call, a refusal included: whatever it asked for, the session goes on. */
  async function answer(name: string, given: string): Promise<string> {
    try {
      if (!Object.hasOwn(guestTools, name)) throw Error('Unknown tool: ' + name);
      const tool = name as Tool;
      const asked = guestTools[tool].input.parse(JSON.parse(given));
      return await (play[tool] as (value: typeof asked) => string | Promise<string>)(asked);
    } catch (error) {
      return 'Error: ' + explained(error);
    }
  }

  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const { id, name, given } = JSON.parse(line) as { id: string; name: string; given: string };
    output.write(JSON.stringify({ id, said: await answer(name, given) }) + '\n');
  }
}
