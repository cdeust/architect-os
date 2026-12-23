// Where the host finds a line a review cites (journal, §287). A review reads the change the build left in the
// worktree, which may remove a line: a review that speaks of it quotes it as it stood. The host looks each quoted line
// up in the worktree the build left first, then at the commit the pass started from, which its admission binds; a
// line in neither is refused. The page of the step says in which of the two each line was found.
//
// A session writes the citations, as many as it likes and all of one file if it likes. All that one answer cites is
// looked up together, one file at a time, each file read once in each tree however often it is cited (journal 427): the
// work is that of the bytes of the files cited and of the citations, never their product.
import { unseenCharacters } from '@architect-os/contracts';
import { ask, readCitedFile, type Asked, type ReadFile } from './cited-file.js';

/** The files of a tree, as a citation reads them. */
export interface SourceFiles {
  /** The one name of the file a path leads to, the same for every path that does; `undefined` if there is none to quote. */
  readonly file: (path: string) => string | undefined;
  /**
   * The bytes of a file `file` named, in order, each piece valid until the next is asked for; `undefined` if what they
   * hold is not text.
   */
  readonly pieces: (file: string) => Iterable<Uint8Array> | undefined;
}

/** The two trees a quoted line may stand in: the worktree the build left, and the commit the pass started from. */
export interface CitedTrees {
  readonly built: SourceFiles;
  readonly base: SourceFiles;
}

/** A line a session quotes: a file, a line of it from 1, and the text the host looks for on that line. */
export interface CitedLine {
  readonly file: string;
  readonly line: number;
  readonly quote: string;
}

/** A scenario a finding cites: a file, the line of its title, and one of its steps as it is written. */
export interface CitedScenario {
  readonly file: string;
  readonly line: number;
  readonly step: string;
}

/** Why the host rejects a citation, in the order it looks; the file of the facts repeats them. */
export const rejections = () =>
  ['chemin refusé', 'fichier absent', 'ligne absente', 'citation absente de la ligne'] as const;
export type Rejection = ReturnType<typeof rejections>[number];

/**
 * A path the host does not read: absolute, with a backslash, a NUL or a line break, with a character a person does not
 * see (a path is written as it is in a brief, journal §285), or with a segment that goes up (`..`) or names the data of
 * git (`.git` in any case, since the volume of a macOS workstation does not tell cases apart; at any depth: `./.git`, a
 * submodule).
 */
export function refusedPath(path: string): boolean {
  return (
    path.startsWith('/') ||
    ['\\', '\0', '\n', '\r'].some((forbidden) => path.includes(forbidden)) ||
    unseenCharacters().test(path) ||
    path.split('/').some((segment) => segment === '..' || segment.toLowerCase() === '.git')
  );
}

/** The files whose text `read` gives: a path is the name of its file, whose text is one piece. */
export const textFiles = (read: (path: string) => string | undefined): SourceFiles => ({
  file: (path) => (read(path) === undefined ? undefined : path),
  pieces: (file) => [Buffer.from(read(file)!)],
});

/** A tree that holds no file: the trees of a reading that knows only the worktree. */
export const noTree: SourceFiles = { file: () => undefined, pieces: () => undefined };

/** What a tree answers about the citations it was read for. */
export interface TreeAnswers {
  /** Why the host rejects a quoted line, `undefined` if it stands as quoted at its line. */
  readonly line: (cited: CitedLine) => Rejection | undefined;
  /** The name of the file that holds a cited scenario, or why the host does not find the scenario. */
  readonly scenario: (cited: CitedScenario) => { file: string } | { refused: string };
}

/** Why a scenario is refused whatever its file holds. */
function scenarioForm({ file, step }: CitedScenario): string | undefined {
  if (!file.endsWith('.feature')) return 'pas un fichier .feature';
  return /^(Given|When|Then|And|But|\*) \S/.test(step) ? undefined : 'pas une étape Gherkin';
}

/**
 * Reads a tree for the citations of one answer: the citations are gathered by file, whatever the path that leads to it,
 * and one file is read at a time, once. A refused path is never looked at.
 */
export function readCitations(
  lines: readonly CitedLine[],
  scenarios: readonly CitedScenario[],
  files: SourceFiles,
): TreeAnswers {
  const names = new Map<string, string | undefined>();
  const asked = new Map<string, { quotes: Asked; steps: Asked }>();
  const askedOf = (path: string) => {
    if (refusedPath(path)) return undefined;
    if (!names.has(path)) names.set(path, files.file(path));
    const name = names.get(path);
    if (name === undefined) return undefined;
    const of = asked.get(name) ?? { quotes: new Map(), steps: new Map() };
    asked.set(name, of);
    return of;
  };
  for (const { file, line, quote } of lines) {
    const of = askedOf(file);
    if (of) ask(of.quotes, line, quote);
  }
  for (const scenario of scenarios) {
    const of = scenarioForm(scenario) === undefined ? askedOf(scenario.file) : undefined;
    if (of) ask(of.steps, scenario.line, scenario.step);
  }
  const read = new Map<string, ReadFile>();
  for (const [name, { quotes, steps }] of asked) {
    const pieces = files.pieces(name);
    if (pieces !== undefined) read.set(name, readCitedFile(pieces, quotes, steps));
  }
  /** The file a citation was read in, or why there is no such line. */
  const at = (path: string, line: number): ReadFile | Rejection => {
    if (refusedPath(path)) return 'chemin refusé';
    const file = read.get(names.get(path)!);
    if (file === undefined) return 'fichier absent';
    return line >= 1 && line <= file.lines ? file : 'ligne absente';
  };
  const scenarioRefusal = (cited: CitedScenario): string | undefined => {
    const form = scenarioForm(cited);
    if (form !== undefined) return form;
    const found = at(cited.file, cited.line);
    if (typeof found === 'string') return found;
    const steps = found.steps.get(cited.line);
    if (steps === undefined) return 'pas un titre de scénario à cette ligne';
    return steps.has(cited.step) ? undefined : 'étape absente du scénario';
  };
  return {
    line({ file, line, quote }) {
      const found = at(file, line);
      if (typeof found === 'string') return found;
      return found.quotes.get(line)?.has(quote) ? undefined : 'citation absente de la ligne';
    },
    // Judging that the step fails is the reviewer's; the host establishes that the scenario exists, with that step.
    scenario(cited) {
      const refused = scenarioRefusal(cited);
      return refused === undefined ? { file: names.get(cited.file)! } : { refused };
    },
  };
}

/** Where the host finds what one verdict cites. */
export interface CitedPlaces {
  /**
   * The tree in which it finds a quoted line: `built` when the worktree the build left holds it, `base` when only the
   * commit the pass started from does; otherwise why the worktree does not hold it.
   */
  readonly line: (cited: CitedLine) => 'built' | 'base' | { refused: Rejection };
  /** The file of the worktree that holds a cited scenario, where it is replayed, or why the host does not find it. */
  readonly scenario: TreeAnswers['scenario'];
}

/** `make`, called once, when its answer is first asked for. */
function once<Answer>(make: () => Answer): () => Answer {
  let made: { answer: Answer } | undefined;
  return () => (made ??= { answer: make() }).answer;
}

/**
 * The places of what one verdict cites. No file is read before a place is asked for: a verdict refused for its form
 * costs no reading. The commit the pass started from is read only for the lines the worktree does not hold.
 */
export function citedPlaces(
  lines: readonly CitedLine[],
  scenarios: readonly CitedScenario[],
  trees: CitedTrees,
): CitedPlaces {
  const built = once(() => readCitations(lines, scenarios, trees.built));
  const base = once(() =>
    readCitations(
      lines.filter((cited) => built().line(cited) !== undefined),
      [],
      trees.base,
    ),
  );
  return {
    line(cited) {
      const refused = built().line(cited);
      if (refused === undefined) return 'built';
      return base().line(cited) === undefined ? 'base' : { refused };
    },
    scenario: (cited) => built().scenario(cited),
  };
}

/** Whether two quoted lines are the same: the same file, line and quote. */
export const sameLine = (one: CitedLine, other: CitedLine): boolean =>
  one.file === other.file && one.line === other.line && one.quote === other.quote;
