import { outcomeViolations, PASSED, type CucumberRun, type ExecutedPickle, type StepOutcome } from './run.js';
import type { ReadFailure } from './violation.js';

// What one part of the functional suite says of itself on GitHub: each scenario that rule 2 refuses, its place, and the
// first thing that refused it. It decides nothing: gate-linux reads the same report and judges it (journal §427).

/** A step summary holds 1 MiB, and GitHub shows none of a longer one (docs.github.com, « Workflow commands »). */
const SUMMARY_BYTES = 1024 * 1024;
/** A step has 10 error annotations (docs.github.com, REST, « Create a check run », `annotations`). */
const ANNOTATIONS = 10;
/** The runner cuts a longer message (actions/runner, ExecutionContext.cs, `_maxIssueMessageLength`). */
const ANNOTATION_BYTES = 4096;

/** A scenario, or a hook of the run, that rule 2 refuses. */
export interface Failing {
  /** `<path>:<line>`; null for a hook, whose name says it. */
  readonly at: string | null;
  readonly name: string;
  /** The first step that did not pass, or what is wrong with a scenario whose steps all did. */
  readonly first: StepOutcome;
}

/** What to write on GitHub of a part of the suite: the lines of the text, whole, and the workflow commands. */
export interface Told {
  readonly lines: readonly string[];
  readonly annotations: readonly string[];
}

const size = (line: string): number => Buffer.byteLength(line) + 1;

/** The lines that `bytes` holds: all of them, or as many as leave room for `rest`, which says where the others are. */
function fitted(lines: readonly string[], bytes: number, rest: string): readonly string[] {
  let room = bytes - lines.reduce((sum, line) => sum + size(line), 0);
  if (room >= 0) return lines;
  room = bytes - size(rest);
  const end = lines.findIndex((line) => (room -= size(line)) < 0);
  return [...lines.slice(0, end), rest];
}

/** A text for the step summary, whole when it holds; `file` is where it is whole. */
export function summaryOf(lines: readonly string[], file: string): string {
  const rest = `\nUn résumé contient 1 Mio : la suite est dans ${file}, dans l’artefact de ce job.\n`;
  return fitted(lines, SUMMARY_BYTES, rest).join('\n');
}

function failingOf(pickle: ExecutedPickle): Failing[] {
  const [violation] = outcomeViolations({ pickles: [pickle], runHooks: [] });
  if (violation === undefined) return [];
  const steps = pickle.attempts.flatMap(({ steps }) => steps);
  const first = steps.find(({ status }) => status !== PASSED) ?? { name: violation.text, status: 'REFUSÉ' };
  return [{ at: pickle.at, name: pickle.name, first }];
}

/** The lines of a text a test wrote, its control characters written as escapes: none acts on the page that shows it. */
const shown = (text: string): string[] =>
  text
    .split(/\r\n|\r|\n/)
    .map((line) =>
      line.replace(/[^\P{C}\t]/gu, (control) => `\\u{${(control.codePointAt(0) as number).toString(16)}}`),
    );

const placeOf = ({ at, name }: Failing): string => shown(at === null ? name : `${at} ${name}`).join(' ');

const errorOf = ({ first: { name, status, message } }: Failing): string[] =>
  [`${name} : ${status}`, ...(message === undefined ? [] : [message])].flatMap(shown);

/** An error annotation, on the line of the scenario when it has one (docs.github.com, « Workflow commands »). */
function annotation(at: string | null, lines: readonly string[]): string {
  const data = (text: string) => text.replaceAll('%', '%25').replaceAll('\n', '%0A');
  const [, path, line] = /^(.*):(\d+)$/.exec(String(at)) ?? [];
  const place =
    path === undefined
      ? ''
      : `file=${data(path).replaceAll(':', '%3A').replaceAll(',', '%2C')},line=${line},`;
  const message = fitted(lines, ANNOTATION_BYTES, 'La suite est dans le résumé de ce job.').join('\n');
  return `::error ${place}title=Suite::${data(message)}`;
}

function annotationsOf(failing: readonly Failing[]): string[] {
  const alone = failing.length > ANNOTATIONS ? failing.slice(0, ANNOTATIONS - 1) : failing;
  const others = failing.slice(alone.length);
  return [
    ...alone.map((one) => annotation(one.at, [placeOf(one), ...errorOf(one)])),
    ...(others.length === 0
      ? []
      : [annotation(null, [`${others.length} autres en échec :`, ...others.map(placeOf)])]),
  ];
}

/** A block of Markdown code by its indentation: nothing in it is markup, and it holds wherever it stops. */
const code = (lines: readonly string[]): string[] => lines.map((line) => `    ${line}`);

/** What a part of the suite says of the report it left, or that it left none to read. */
export function toldOf(run: CucumberRun | ReadFailure): Told {
  if ('failure' in run) {
    const lines = shown(run.failure);
    return {
      lines: ['## Suite : rapport illisible', '', ...code(lines), ''],
      annotations: [annotation(null, ['Rapport illisible :', ...lines])],
    };
  }
  const failing = [
    ...run.runHooks
      .filter(({ status }) => status !== PASSED)
      .map((first) => ({ at: null, name: first.name, first })),
    ...run.pickles.flatMap(failingOf),
  ];
  const title = `## Suite : ${failing.length} en échec, ${run.pickles.length} scénario(s) joué(s)`;
  if (failing.length === 0) return { lines: [title, ''], annotations: [] };
  const counts = new Map<string, number>();
  for (const { first } of failing) counts.set(first.status, (counts.get(first.status) ?? 0) + 1);
  return {
    lines: [
      title,
      '',
      [...counts].map(([status, count]) => `${status} : ${count}`).join(', '),
      '',
      ...code(failing.map(placeOf)),
      '',
      '### La première erreur de chacun',
      ...failing.flatMap((one) => ['', ...code([placeOf(one), ...errorOf(one).map((line) => `  ${line}`)])]),
      '',
    ],
    annotations: annotationsOf(failing),
  };
}
