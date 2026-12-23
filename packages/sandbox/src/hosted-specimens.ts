// The replays a branch owes, played by the launcher of `main` (docs/design/journal/433.md). A branch that changes a
// prompt, a tool, a profile or a case brings text alone: `main` keeps every program, and what bounds a session cannot be
// opened by the branch that is judged. What is played, what is refused and what the register keeps are the proved
// decisions of `rattle/specimen_replay`; this file reads the facts.
import { posix } from 'node:path';
import type { Decide } from '@architect-os/contracts';
import { committedTree } from './committed-tree.js';
import {
  claudeCodePinOf,
  evidenceFile,
  launcherFilesOf,
  launcherPath,
  parseRecord,
  shapesAnswer,
  SpecimenRefusal,
  validateRecords,
  verifyEvidence,
  verifySpecimens,
  type SpecimenSources,
  type SpecimenStatus,
  type VerifiedSpecimens,
} from './specimen-tool.js';

const PACKAGE = 'packages/sandbox';
/** The two files and the folder that a delivery writes, from the root of the repository. */
export const REGISTER = `${PACKAGE}/specimens/results.jsonl`;
export const EVIDENCE = `${PACKAGE}/specimens/evidence`;

/** What the specimens read, taken from one commit of `checkout` and never from the disk. */
export function specimensAt(checkout: string, commit: string): SpecimenSources {
  const tree = committedTree(checkout, [], undefined, commit);
  const files = new Map(tree.entries.filter(({ regular }) => regular).map((entry) => [entry.path, entry]));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  // Each line of the register asks for the files of its specimen again: one is read when it is asked for, and once.
  const blobs = new Map<string, Buffer>();
  const read = (path: string): string => {
    const entry = files.get(path);
    if (entry === undefined) throw new SpecimenRefusal(`SPECIMEN_FILE_ABSENT ${path}`);
    const bytes = blobs.get(path) ?? tree.bytes([entry])[0]!;
    blobs.set(path, bytes);
    return decoder.decode(bytes);
  };
  // The register names every evidence file there is: one git process reads the folder, however many it holds.
  const folder = committedTree(checkout, [], undefined, `${commit}:${EVIDENCE}`);
  const proofs = folder.entries.filter(({ regular }) => regular);
  const evidence = new Map(folder.bytes(proofs).map((bytes, index) => [proofs[index]!.path, bytes]));
  const own = (file: string): string => read(posix.join(PACKAGE, file));
  return {
    readSpecimens: () => own('specimens/specimens.json'),
    readResults: () => read(REGISTER),
    readEvidence: (file) => {
      const bytes = evidence.get(file);
      return bytes && decoder.decode(bytes);
    },
    readInput: (file) => own(`specimens/${file}`),
    readLauncher: own,
    claudeCodePin: () => claudeCodePinOf(read('package-lock.json')),
  };
}

/** What a key of a tool or of a profile is; one that is not here is the one of `main`: the address the credential is
 * sent to, the command that reads it, the variables of a session. */
type Kind = 'is_text' | 'is_command' | 'allows' | 'denies';
const kindOf = (path: readonly string[]): Kind | undefined => {
  // The files a profile writes are named by a template, which is passed over here.
  const key = path[0] === 'files' ? ['files', ...path.slice(2)] : path;
  const kinds: Record<string, Kind> = {
    description: 'is_text',
    launcherPromptFile: 'is_text',
    command: 'is_command',
    'srt.network.allowedDomains': 'allows',
    'srt.network.deniedDomains': 'denies',
    'srt.filesystem.allowRead': 'allows',
    'srt.filesystem.allowWrite': 'allows',
    'srt.filesystem.denyRead': 'denies',
    'srt.filesystem.denyWrite': 'denies',
    'env.pass': 'allows',
    'env.unset': 'denies',
    'files.permissions.allow': 'allows',
    'files.permissions.deny': 'denies',
    'permissions.allow': 'allows',
    'permissions.deny': 'denies',
  };
  return kinds[key.join('.')];
};

/** Whether a value has the shape of its kind, a text or a list of words; a key that is not there has any. */
const isShapedAs = (kind: Kind | undefined, value: unknown): boolean =>
  value === undefined || (kind === 'is_text' ? typeof value === 'string' : Array.isArray(value));

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `words` begins with the program of `kept` and holds each of its words, in the same order. */
function keepsWords(kept: readonly unknown[], words: readonly unknown[]): boolean {
  let at = 0;
  for (const word of words) if (word === kept[at]) at += 1;
  return kept[0] === words[0] && at === kept.length;
}

/** The entries of a list; a key that is not there has none. */
const entriesOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const missing = (from: readonly unknown[], entries: readonly unknown[]) =>
  entries.some((entry) => !from.includes(entry));

/** The keys of `branch` that open what `main` closes, each by its path. */
export function openedKeys(
  decide: Decide,
  main: unknown,
  branch: unknown,
  path: readonly string[] = [],
): string[] {
  if (isObject(main) && isObject(branch))
    return [...new Set([...Object.keys(main), ...Object.keys(branch)])].flatMap((key) =>
      openedKeys(decide, main[key], branch[key], [...path, key]),
    );
  // A value of another shape says nothing that its kind can read: its key is to be the one of `main`.
  const known = kindOf(path);
  const kind = isShapedAs(known, main) && isShapedAs(known, branch) ? known : undefined;
  const [before, after] = [entriesOf(main), entriesOf(branch)];
  const answer = decide('bound', {
    is_text: kind === 'is_text',
    is_command: kind === 'is_command',
    allows: kind === 'allows',
    denies: kind === 'denies',
    gained: missing(before, after),
    lost: kind === 'is_command' ? !keepsWords(before, after) : missing(after, before),
    moved: JSON.stringify(main) !== JSON.stringify(branch),
  });
  return answer === 'kept' ? [] : [path.join(' > ')];
}

/** The sessions that a specimen lacks for a model. They do not depend on each other. */
export interface OwedReplay {
  readonly specimen: string;
  readonly model: string;
  readonly sessions: number;
}

/** What a branch gets: the sessions to play, and what no session would settle, by its reason. */
export interface BranchReplays {
  readonly plays: readonly OwedReplay[];
  readonly refused: readonly string[];
}

/** What a Markdown file has before its text, up to the line that closes it; the whole file when none does. */
const FRONT_MATTER = /^\s*---(?:[^]*?\n---\s*?(?=\n)|[^]*)/;
/** A command that Claude Code runs when it loads the text, in a line or in a block of its own. */
// source: https://code.claude.com/docs/en/skills#inject-dynamic-context
const SHELL = /!`|`{3,}\s*!/;
/**
 * What a Markdown file does beside instructing: its front matter gives an agent, a command or a skill its tools, its
 * hooks and its servers, and its text may run a command. Both are compared as they are written: what a parser of ours
 * would make of them is not what Claude Code makes of them.
 */
const boundsOfText = (text: string) => ({
  'front matter': FRONT_MATTER.exec(text)?.[0] ?? null,
  'shell commands': SHELL.test(text) ? text : null,
});
/** What a Markdown file that is not there does. */
const NO_BOUNDS = { 'front matter': null, 'shell commands': null };

/** What a file says: its keys if it is JSON, else its text; `undefined` for a file that `main` has not. */
function contentOf(file: string, read: () => string): unknown {
  const markdown = file.endsWith('.md');
  let text: string;
  try {
    text = read();
  } catch (error) {
    if (error instanceof SpecimenRefusal) return markdown ? NO_BOUNDS : undefined;
    throw error;
  }
  if (markdown) return boundsOfText(text);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The keys that the files of each specimen open, `<file>: <key>`, or `<file>` for one that is not of keys on `main`. */
function openedBy(
  decide: Decide,
  main: SpecimenSources,
  branch: SpecimenSources,
  { specimens }: VerifiedSpecimens['specimens'],
): Map<string, string[]> {
  return new Map(
    specimens.map((specimen) => [
      specimen.id,
      Object.entries(launcherFilesOf(specimen, branch.readLauncher))
        .filter(([file]) => !shapesAnswer(file))
        .flatMap(([file, text]) =>
          openedKeys(
            decide,
            contentOf(file, () => main.readLauncher(launcherPath(file))),
            contentOf(file, () => text),
          ).map((key) => (key === '' ? file : `${file}: ${key}`)),
        ),
    ]),
  );
}

/** The commits that the specimens of `branch` start from. */
export const basesOf = (branch: SpecimenSources): readonly string[] => [
  ...new Set(verifySpecimens(branch).specimens.specimens.map(({ base }) => base)),
];

/** `merged` holds the commits of `main` among those of `basesOf`. */
export function replaysOf(
  decide: Decide,
  main: SpecimenSources,
  branch: SpecimenSources,
  merged: ReadonlySet<string>,
): BranchReplays {
  const { specimens, statuses } = verifySpecimens(branch);
  const opened = openedBy(decide, main, branch, specimens);
  // A session works in the tree of its base, whose settings and programs `main` has reviewed.
  const strange = new Map(
    specimens.specimens.map(({ id, base }) => [
      id,
      merged.has(base) ? [] : [`${base} is not a commit of main`],
    ]),
  );
  const turnOf = ({ specimen, standing: { retired, missed, unproven, short } }: SpecimenStatus) =>
    decide('turn', {
      retired,
      missed,
      unproven,
      short: short > 0,
      opened: opened.get(specimen)!.length > 0,
      unmerged: strange.get(specimen)!.length > 0,
    });
  return {
    plays: statuses
      .filter((status) => turnOf(status) === 'plays')
      .map(({ specimen, model, standing }) => ({ specimen, model, sessions: standing.short })),
    refused: statuses
      .filter((status) => turnOf(status) === 'refused')
      .map(({ specimen, model, state, detail }) =>
        [
          `${specimen} ${model}: ${state} (${detail})`,
          ...opened.get(specimen)!,
          ...strange.get(specimen)!,
        ].join('; '),
      ),
  };
}

/** What a session left: its line of the register, and the text of its evidence. */
export interface PlayedReplay {
  readonly line: string;
  readonly evidence: string;
}

/** The register of the branch with the lines that `played` adds, and the evidence files they come with. */
export interface Delivery {
  readonly register: string;
  readonly evidence: Readonly<Record<string, string>>;
}

/** The file that the evidence of `replay` goes to, or why the register cannot take its line. */
function readReplay(
  { line, evidence }: PlayedReplay,
  { specimens, binding }: VerifiedSpecimens,
): { readonly file?: string; readonly refused?: string } {
  try {
    const record = parseRecord(line);
    validateRecords(specimens, { records: [record] });
    const { specimen: id, model } = record;
    if (record.state !== 'replayed') return { refused: `SPECIMEN_NOT_PLAYED ${id} ${model}` };
    const specimen = specimens.specimens.find((one) => one.id === id)!;
    verifyEvidence(record, specimen, binding(specimen), evidence);
    return { file: evidenceFile(record.run, id, model) };
  } catch (error) {
    // The words of a parser are not ours to print: they hold what it read.
    return { refused: error instanceof SpecimenRefusal ? error.message : 'SPECIMEN_NOT_A_LINE' };
  }
}

/**
 * The register once `played` is added to the one of `branch`, a line after the other: a session that missed is kept as
 * one that held. A line that is there already changes nothing; one that its evidence does not give back stops all.
 */
export function deliveryOf(
  decide: Decide,
  branch: SpecimenSources,
  played: readonly PlayedReplay[],
): Delivery {
  const verified = verifySpecimens(branch);
  const evidence: Record<string, string> = {};
  let register = branch.readResults();
  for (const replay of played) {
    const { file, refused } = readReplay(replay, verified);
    const fate = decide('fate', {
      held: register.split('\n').includes(replay.line),
      gives_back: file !== undefined,
    });
    if (fate === 'forged') throw new SpecimenRefusal(`SPECIMEN_LINE_REFUSED ${refused}: ${replay.line}`);
    if (fate === 'known') continue;
    register += `${replay.line}\n`;
    evidence[file!] = replay.evidence;
  }
  return { register, evidence };
}

/** `branch` once `delivery` is committed on it. */
export const delivered = (branch: SpecimenSources, delivery: Delivery): SpecimenSources => ({
  ...branch,
  readResults: () => delivery.register,
  readEvidence: (file) => delivery.evidence[file] ?? branch.readEvidence(file),
});
