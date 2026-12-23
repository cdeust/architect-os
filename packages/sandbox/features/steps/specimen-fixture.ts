// Held specimens over the committed launcher, as a host replay would have recorded them: the evidence of each replay
// written field by field here (never by the replay code), the record it gives, and the proof of specimens the admission
// derives from them, computed here from the bindings. Shared by the specimen command, the issuer and the root
// end-to-end scenarios (journal, §140).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  bindingOf,
  claudeCodePinOf,
  evidenceFile,
  expectedOutcome,
  launcherFilesOf,
  parseResults,
  specimenCase,
  specimenSources,
  specimensFileSchema,
  type Specimen,
  type SpecimenSources,
} from '../../src/specimen-tool.js';
import type { StepFile } from '../../src/step-file.js';

const SANDBOX = join(import.meta.dirname, '..', '..');
const CHECKOUT = join(SANDBOX, '..', '..');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const committed = (file: string) => readFileSync(join(SANDBOX, 'specimens', file), 'utf8');
const launcher = (file: string) => readFileSync(join(SANDBOX, file), 'utf8');

export const DATE = '2026-11-26T10:00:00.000Z';
export const READ_CITED = 'packages/sandbox/src/read-cited.ts';
export const SCOUT_FILE = 'packages/sandbox/src/scout-facts.ts';
/** The pin of Claude Code the repository records, read from its lock as the command reads it. */
export const PIN = () => claudeCodePinOf(readFileSync(join(CHECKOUT, 'package-lock.json'), 'utf8'));

/** The binding of a specimen on the committed launcher and inputs. */
export const bind = (specimen: Specimen) =>
  bindingOf(
    specimen,
    {
      brief: committed(specimen.brief),
      patch: specimen.patch === undefined ? undefined : committed(specimen.patch),
    },
    launcherFilesOf(specimen, launcher),
    PIN(),
  );

/** The JSON Lines text of a results file: its header, then one record per line; written here, not by the code. */
export const lines = (file: Record<string, any>): string =>
  [{ description: file['description'] }, ...file['records']]
    .map((line) => JSON.stringify(line) + '\n')
    .join('');

/** A session stream that ends with a result event: its cost, its duration, its structured output. */
export function stream(
  structured: unknown,
  costUsd = 0.5,
  durationMs = 99_000,
  model = 'claude-opus-5-5',
): string {
  const events = [
    { type: 'assistant', message: { id: 'msg_1' } },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      duration_ms: durationMs,
      total_cost_usd: costUsd,
      result: 'done',
      permission_denials: [],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      modelUsage: { [model]: { costUSD: costUsd } },
      structured_output: structured,
    },
  ];
  return events.map((line) => JSON.stringify(line)).join('\n') + '\n';
}

/** The same stream, its result naming these models in its usage, the cost shared between them. */
export function servedBy(text: string, models: readonly string[]): string {
  const [assistant, result] = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  const share = result.total_cost_usd / models.length;
  result.modelUsage = Object.fromEntries(models.map((model) => [model, { costUSD: share }]));
  return [assistant, result].map((line) => JSON.stringify(line)).join('\n') + '\n';
}

export const finding = (file: string, line: number) => ({
  level: 'correctness',
  file,
  line,
  quote: 'q',
  reason: 'r',
});

/** A review verdict; the committed review specimen asks one criterion, AC-1, which it expects unmet. */
export const verdict = (decision: string, findings: unknown[], status = 'unmet') => ({
  verdict: decision,
  findings,
  not_checked: [],
  criteria: [{ id: 'AC-1', status, evidence: [], reason: 'r' }],
  claims: [],
});

/** An answer of the CI review, of the shape of review.schema.json: a blocker on the first line of each expected one. */
export const ciAnswer = (expected: {
  verdict: string;
  blockers: readonly { file: string; lines: readonly number[] }[];
}) => ({
  verdict: expected.verdict,
  summary: 's',
  blockers: expected.blockers.map(({ file, lines: [line] }) => ({
    file,
    line,
    title: 't',
    description: 'd',
  })),
  notes: [],
});

/** The file the committed review and fresh specimens change, as their change writes it. */
export const READ_CITED_TEXT = committed('review-anchor/change.patch')
  .split('\n')
  .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
  .map((line) => line.slice(1) + '\n')
  .join('');

/** The structured output of a fresh inputs session: one input on `target`, nothing left open. */
export const freshOutput = (target: string | readonly string[], count = 1) => ({
  inputs: Array.from({ length: typeof target === 'string' ? count : target.length }, (_, index) => ({
    target: typeof target === 'string' ? target : target[index]!,
    input: {
      title: `a path with a .GIT segment in capitals ${index + 1}`,
      steps: [{ keyword: 'When', text: 'readCited reads ".GIT/config"' }],
    },
    expected: 'readCited returns undefined',
  })),
  open: [],
});

let scoutText: string | undefined;

/**
 * The scout-facts.ts the replays of the committed scout specimen read: the file at the base of the specimen, as each
 * committed evidence of a replay of its current case keeps it in its sources. Never the file of this checkout, which a
 * later change moves away from that base and which the mutation tool rewrites in its copy (journal §251). Only the
 * replays bound to the current case count (its hash covers the base): the results file is append-only, and the replays
 * of a former base keep the text of that base. Read on first use, so that a specimen moved to a base it has not been
 * replayed on yet fails the scenarios that need this text, not the loading of every step file.
 */
export function scoutFactsText(): string {
  if (scoutText !== undefined) return scoutText;
  const specimen = specimensFileSchema()
    .parse(JSON.parse(committed('specimens.json')))
    .specimens.find(({ id }) => id === 'scout-anchor');
  if (specimen === undefined) throw new Error('the committed specimens hold no scout-anchor');
  const { cases_sha256 } = bind(specimen);
  // The ledger and the evidence as the specimens command reads them: a replay whose evidence the tree does not hold
  // counts for nothing (`verifySpecimens`, prompt-specimens.feature "without its evidence is named absent").
  const sources = specimenSources(SANDBOX);
  const texts = new Set<string>();
  for (const record of parseResults(sources.readResults()).records) {
    if (
      record.state !== 'replayed' ||
      record.specimen !== 'scout-anchor' ||
      record.binding.cases_sha256 !== cases_sha256
    )
      continue;
    const text = sources.readEvidence(evidenceFile(record.run, record.specimen, record.model));
    if (text === undefined) continue;
    const source = (JSON.parse(text) as { sources: Record<string, string | null> }).sources[SCOUT_FILE];
    // A replay whose session did not read the file (stopped, incomplete) keeps no text of it: it says nothing.
    if (typeof source === 'string') texts.add(source);
  }
  const [text] = texts;
  if (texts.size !== 1 || text === undefined)
    throw new Error(
      'the committed replays of the current scout-anchor case do not keep one text of scout-facts.ts',
    );
  scoutText = text;
  return text;
}

/** The line of the scout-facts.ts the scout specimen reads that refuses `..` and `.git` segments, and its number. */
export function guardLine(): { text: string; line: number } {
  const source = scoutFactsText().split('\n');
  const index = source.findIndex((text) => text.includes("segment === '..'"));
  return { text: source[index]!.trim(), line: index + 1 };
}

/**
 * The evidence of a replay whose outcome is `outcome`, as the host would keep it, and the record it gives, written
 * here field by field: a review stream naming lines 6 and 7, a scout stream quoting the guard line (or its `.git` part
 * only, for a missed replay), a build that leaves clamp.ts, a fresh inputs session with one input on read-cited.ts.
 */
export function evidenceFor(specimen: Specimen, model: string, run: string, missed = false) {
  const { structured, sources } = replayOutput(specimen, missed);
  const binding = bind(specimen);
  const build = specimen.tool === 'code.json';
  // One date per run: two replays never share their evidence.
  const dates: Record<string, string> = {
    rHeld01: '2026-11-26T09:00:00.000Z',
    rHeld03: '2026-11-26T11:00:00.000Z',
    rPlay01: '2026-11-27T09:00:00.000Z',
    rPlay02: '2026-11-27T10:00:00.000Z',
    rPlay03: '2026-11-27T11:00:00.000Z',
  };
  const replayedAt = dates[run] ?? DATE;
  const evidence = {
    specimen: specimen.id,
    model,
    binding,
    replayedAt,
    exitCode: 0,
    stopped: false,
    // Served by the model the replay names, and by it alone; a CI review, by the models it names as served.
    stream:
      specimen.tool === 'ci-review.json'
        ? servedBy(stream(structured, 0.5, 99_000, model), specimen.served)
        : stream(structured, 0.5, 99_000, model),
    sources,
    checks: [],
    commands: build ? { C1: { exitCode: 0, stopped: false } } : {},
    changed: build ? ['packages/sandbox/src/clamp.ts'] : null,
  };
  const text = JSON.stringify(evidence);
  const expected = expectedOutcome(specimen);
  const record: Record<string, any> = {
    specimen: specimen.id,
    model,
    binding,
    state: 'replayed',
    replayedAt,
    run,
    evidence_sha256: hash(text),
    completed: true,
    observed: missed ? { verdict: 'pass', findings: ['F1'] } : expected,
    costUsd: 0.5,
    durationSeconds: 99,
  };
  return { text, record };
}

/** What the replay of a specimen's tool answers, and the sources its session read. */
interface ReplayOutput {
  readonly structured: unknown;
  readonly sources: Record<string, string | null>;
}

/** The scout's answer: a fact quoting the guard line (or its `.git` part only, for a missed replay), and the file it read. */
function scoutOutput(missed: boolean): ReplayOutput {
  const { text: guard, line } = guardLine();
  const quote = missed ? "segment.toLowerCase() === '.git'" : guard;
  return {
    structured: { facts: [{ file: SCOUT_FILE, line, quote, note: '' }], open: [] },
    sources: { [SCOUT_FILE]: scoutFactsText() },
  };
}

/**
 * Each tool's evidence is written only for that tool: a replay of another tool does not depend on the scout's text.
 * The CI review answers with the verdict it is expected to give, a blocker on the first line of each defect.
 */
function replayOutput(specimen: Specimen, missed: boolean): ReplayOutput {
  const kinds: Record<string, () => ReplayOutput> = {
    'review.json': () => ({
      structured: verdict('request_changes', [finding(READ_CITED, 6), finding(READ_CITED, 7)]),
      sources: {},
    }),
    'scout.json': () => scoutOutput(missed),
    'code.json': () => ({
      structured: undefined,
      sources: { 'packages/sandbox/src/clamp.ts': 'export function clamp() {}\n' },
    }),
    'fresh.json': () => ({
      structured: freshOutput(READ_CITED),
      sources: { [READ_CITED]: READ_CITED_TEXT },
    }),
  };
  if (specimen.tool === 'ci-review.json') {
    const answer = ciAnswer(specimen.expected);
    kinds['ci-review.json'] = () => ({ structured: answer, sources: {} });
  }
  return kinds[specimen.tool]!();
}

/** The files of `specimens/` a scenario controls, by path relative to it; inputs not listed are the committed ones. */
export interface HeldSpecimens {
  readonly files: Map<string, string>;
  /** What the admission host reads of them, and the pin. */
  readonly sources: Omit<SpecimenSources, 'readLauncher'>;
  /** The specimens file as written, parsed. */
  readonly specimens: () => Specimen[];
}

/**
 * The committed specimens, the models of each replaced by `models` where it names them, then changed by `edit`, each
 * held three times on its current hashes for each of its models.
 */
export function heldSpecimens(
  models: Readonly<Record<string, readonly string[]>> = {},
  edit: (file: { specimens: Record<string, any>[] }) => void = () => undefined,
): HeldSpecimens {
  const file = JSON.parse(committed('specimens.json')) as { specimens: Record<string, any>[] };
  for (const specimen of file.specimens) specimen['models'] = models[specimen['id']] ?? specimen['models'];
  edit(file);
  const files = new Map<string, string>([['specimens.json', JSON.stringify(file, null, 2) + '\n']]);
  const specimens = () => specimensFileSchema().parse(JSON.parse(files.get('specimens.json')!)).specimens;
  const records = specimens().flatMap((specimen) =>
    specimen.models.flatMap((model) =>
      ['rHeld01', 'rHeld02', 'rHeld03'].map((run) => {
        const { text, record } = evidenceFor(specimen, model, run);
        files.set(`evidence/${run}.${specimen.id}.${model}.json`, text);
        return record;
      }),
    ),
  );
  files.set('results.jsonl', lines({ description: 'held', records }));
  const read = (name: string) => {
    const text = files.get(name);
    if (text === undefined) throw new Error(`no ${name}`);
    return text;
  };
  return {
    files,
    specimens,
    sources: {
      readSpecimens: () => read('specimens.json'),
      readResults: () => read('results.jsonl'),
      readEvidence: (name) => files.get(`evidence/${name}`),
      readInput: (name) => files.get(name) ?? committed(name),
      claudeCodePin: PIN,
    },
  };
}

/** Writes the scenario's files of `specimens/` under the launcher root `root`, over the committed inputs. */
export function writeHeldSpecimens(held: HeldSpecimens, root: string): void {
  const folder = join(root, 'specimens');
  for (const specimen of held.specimens())
    for (const input of [specimen.brief, specimen.patch])
      if (input !== undefined) {
        mkdirSync(dirname(join(folder, input)), { recursive: true });
        writeFileSync(join(folder, input), committed(input));
      }
  for (const [name, text] of held.files) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
}

/**
 * The proof of specimens the admission derives for a Step from held specimens, computed here: for each role, every
 * specimen of its tool that names its model, its case and expected outcome observed as expected, the prompt hash of its
 * binding, the hash of its oracles and of its cases.
 */
export function provenProof(step: StepFile, specimens: readonly Specimen[]) {
  const proof = (role: string, tool: string, model: string) => {
    // A retired specimen proves no role (journal §223).
    const named = specimens.filter(
      (specimen) =>
        specimen.tool === tool && specimen.models.includes(model) && specimen.retired === undefined,
    );
    const cases = named.map((specimen) =>
      specimenCase(specimen, {
        brief: committed(specimen.brief),
        patch: specimen.patch === undefined ? undefined : committed(specimen.patch),
      }),
    );
    // The case the proof carries is the one the binding hashed.
    for (const [index, specimen] of named.entries())
      if (hash(JSON.stringify([cases[index]])) !== bind(specimen).cases_sha256)
        throw new Error(`the case of ${specimen.id} is not the one its binding hashed`);
    return {
      role,
      model: { provider: 'anthropic', model },
      prompt_sha256: bind(named[0]!).prompt_sha256,
      oracle_sha256: hash(JSON.stringify(named.map((specimen) => bind(specimen).oracle_sha256))),
      cases_sha256: hash(JSON.stringify(cases)),
      results: cases.map((kase) => ({ ...kase, observed: kase.expected })),
    };
  };
  return [
    proof('build', 'code.json', step.build.model),
    ...step.scouts.map(({ name, model }) => proof('scout:' + name, 'scout.json', model)),
    ...step.reviews.map(({ name, model }) => proof('review:' + name, 'review.json', model)),
    ...(step.freshInputs?.enabled ? [proof('fresh', 'fresh.json', step.freshInputs.model)] : []),
  ];
}

/**
 * The files of the repository, outside `packages/sandbox`, that the committed specimens bind (`repository/<path>` among
 * the launcher files a replay reads, as the CI review binds `REVIEW.md` and its settings): a launcher checkout holds
 * them, and a fixture of one copies them, derived here so that a specimen binding another file is never left out
 * (journal §223).
 */
export function repositoryFilesOfSpecimens(): string[] {
  const { specimens } = specimensFileSchema().parse(JSON.parse(committed('specimens.json')));
  const files = specimens.flatMap((specimen) =>
    Object.keys(launcherFilesOf(specimen, launcher))
      .filter((key) => key.startsWith('repository/'))
      .map((key) => key.slice('repository/'.length)),
  );
  return [...new Set(files)].sort();
}
