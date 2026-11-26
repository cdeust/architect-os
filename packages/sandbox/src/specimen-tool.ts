// `npm run specimens -- check | replay <spécimen> <modèle>` : les evals des prompts du lanceur
// (docs/design/orchestration-fable-5-2.md, §14, « Les evals d'un prompt »). Chaque prompt d'un outil du lanceur
// (`scout.json`, `code.json`, `review.json`) a un spécimen : une entrée commitée, un résultat attendu écrit en
// prédicats que l'hôte évalue, un seuil. Un rejeu est lié par empreintes au prompt, au fichier de l'outil, au schéma de
// la sortie structurée et au cas (entrée et attendu), et au modèle nommé. `check` dit, pour chaque spécimen et chaque
// modèle, si le rejeu enregistré tient encore : un prompt ou un attendu changé sans rejeu neuf est `stale`. `replay`
// joue le spécimen par la session réelle du lanceur, sur l'hôte, et ajoute son issue au fichier des résultats.
// La construction se rejoue sous le reçu étroit d'un spécimen (`requireSpecimenAdmission`).
// `specimens.ts` (le point d'entrée) ne fait que passer le processus à `runSpecimens`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { isatty } from 'node:tty';
import { z } from 'zod';
import { ClaudeBuilder, type Builder, type StepSession, type ToolFile } from './builder.js';
import { PKG, processDependencies } from './code-tool.js';
import { closedGitOptions, machineIndependentGitEnvironment } from './git-closed.js';
import { measureSession } from './measure.js';
import { parseReviewVerdict, verdictJsonSchema } from './review-verdict.js';
import { hasAdmittedRun } from './runtime-context.js';
import { factsJsonSchema, parseFacts, verifyFacts } from './scout-facts.js';
import { checkPrivateDirectory } from './state-journal.js';
import {
  freezeStepLauncher,
  readStepAdmission,
  requireSpecimenAdmission,
  type SpecimenAdmissionSubject,
} from './step-admission.js';
import { codeToolSession, sourceReader } from './step-tool.js';
import { sha256 } from './step-record.js';
import { parseTool } from './tool.js';

// Les schémas sont construits dans des fonctions : un littéral au niveau du module ferait rejouer toute la suite pour
// chacun de ses mutants (Stryker).
const digest = () => z.string().regex(/^[a-f0-9]{64}$/);
const specimenId = () => z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const modelName = () => z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/);
/** Un fichier d'entrée, relatif au dossier `specimens/` : un dossier, puis un nom ; ni `..`, ni chemin absolu. */
const inputFile = () => z.string().regex(/^[a-z0-9-]+\/[a-z0-9][a-z0-9.-]{0,63}$/);
/** Un fichier du worktree du spécimen, tel qu'une session le cite. */
const treeFile = () =>
  z
    .string()
    .min(1)
    .max(300)
    .refine((file) => !file.startsWith('/') && !file.split('/').includes('..'));
const predicate = (prefix: string) => z.string().regex(new RegExp(`^${prefix}\\d{1,3}$`));

const sessionFields = () => ({
  id: specimenId(),
  models: z.array(modelName()).min(1),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
  limitSeconds: z.number().int().min(1).max(3600),
  /** Le commit du dépôt où le worktree du spécimen est extrait. */
  base: z.string().regex(/^[a-f0-9]{40}$/),
  brief: inputFile(),
  /** Le changement appliqué, non commité, sur `base` : ce que la revue lit par `git diff HEAD` et `git status`. */
  patch: inputFile().optional(),
  /** Sur les `replays` derniers rejeux liés aux empreintes actuelles, au moins `held` tiennent l'attendu. */
  threshold: z.strictObject({ replays: z.number().int().min(1).max(20), held: z.number().int().min(1) }),
});

const reviewSpecimen = () =>
  z.strictObject({
    ...sessionFields(),
    tool: z.literal('review.json'),
    expected: z.strictObject({
      verdict: z.enum(['accept', 'request_changes']),
      /** Chaque défaut est nommé par un constat de la revue sur son fichier, à une ligne de l'intervalle. */
      defects: z
        .array(
          z.strictObject({
            id: predicate('D'),
            file: treeFile(),
            lines: z.tuple([z.number().int().min(1), z.number().int().min(1)]),
          }),
        )
        .min(1),
    }),
  });

const scoutSpecimen = () =>
  z.strictObject({
    ...sessionFields(),
    tool: z.literal('scout.json'),
    expected: z.strictObject({
      /** Chaque fait attendu est un fait que l'hôte a vérifié, sur ce fichier, dont la citation contient ce texte. */
      facts: z
        .array(z.strictObject({ id: predicate('F'), file: treeFile(), quote: z.string().min(1) }))
        .min(1),
    }),
  });

const buildSpecimen = () =>
  z.strictObject({
    ...sessionFields(),
    tool: z.literal('code.json'),
    expected: z.strictObject({
      /** Après la session, ce fichier du worktree contient ce texte. */
      files: z
        .array(z.strictObject({ id: predicate('B'), file: treeFile(), contains: z.string().min(1) }))
        .min(1),
    }),
  });

const unique = (values: readonly string[]) => new Set(values).size === values.length;

const specimenUnion = () =>
  z.discriminatedUnion('tool', [reviewSpecimen(), scoutSpecimen(), buildSpecimen()]);
export type Specimen = z.infer<ReturnType<typeof specimenUnion>>;

const specimenSchema = () =>
  specimenUnion()
    // `held` au plus `replays` ; aucun modèle ni prédicat nommé deux fois ; aucun intervalle renversé.
    .refine((specimen) => specimen.threshold.held <= specimen.threshold.replays)
    .refine((specimen) => unique(specimen.models))
    .refine((specimen) => unique(predicateIds(specimen)))
    .refine(
      (specimen) =>
        specimen.tool !== 'review.json' || specimen.expected.defects.every(({ lines: [a, b] }) => a <= b),
    );

export const specimensFileSchema = () =>
  z
    .strictObject({ description: z.string().min(1), specimens: z.array(specimenSchema()).min(1) })
    .refine(({ specimens }) => unique(specimens.map(({ id }) => id)));

export type SpecimensFile = z.infer<ReturnType<typeof specimensFileSchema>>;

const bindingSchema = () =>
  z.strictObject({
    prompt_sha256: digest(),
    tool_sha256: digest(),
    schema_sha256: digest(),
    oracle_sha256: digest(),
    cases_sha256: digest(),
  });
export type Binding = z.infer<ReturnType<typeof bindingSchema>>;

/** L'issue observée, à la forme de `outcome` dans le reçu d'admission (`step-admission.ts`). */
const outcomeSchema = () =>
  z.strictObject({ verdict: z.enum(['pass', 'refuse']), findings: z.array(z.string()) });
export type Outcome = z.infer<ReturnType<typeof outcomeSchema>>;

const recordSchema = () =>
  z.discriminatedUnion('state', [
    /** Aucun rejeu encore : l'état de départ d'un spécimen, lié aux empreintes qu'il attend. */
    z.strictObject({
      specimen: specimenId(),
      model: modelName(),
      binding: bindingSchema(),
      state: z.literal('owed'),
    }),
    z.strictObject({
      specimen: specimenId(),
      model: modelName(),
      binding: bindingSchema(),
      state: z.literal('replayed'),
      replayedAt: z.iso.datetime(),
      /** La session a fini par 0, sans limite, et sa sortie structurée a passé son schéma. */
      completed: z.boolean(),
      observed: outcomeSchema(),
      costUsd: z.number().min(0),
      durationSeconds: z.number().min(0),
    }),
  ]);
export type SpecimenRecord = z.infer<ReturnType<typeof recordSchema>>;

export const resultsFileSchema = () =>
  z.strictObject({ description: z.string().min(1), records: z.array(recordSchema()) });
export type ResultsFile = z.infer<ReturnType<typeof resultsFileSchema>>;

function predicateIds(specimen: Specimen): string[] {
  if (specimen.tool === 'review.json') return specimen.expected.defects.map(({ id }) => id);
  if (specimen.tool === 'scout.json') return specimen.expected.facts.map(({ id }) => id);
  return specimen.expected.files.map(({ id }) => id);
}

/** L'attendu à la forme du reçu : une revue qui demande des changements refuse ; les prédicats, dans l'ordre du fichier. */
export function expectedOutcome(specimen: Specimen): Outcome {
  // Stryker disable next-line ConditionalExpression: équivalent: l'attendu d'un autre outil n'a pas de verdict.
  const refuses = specimen.tool === 'review.json' && specimen.expected.verdict === 'request_changes';
  return { verdict: refuses ? 'refuse' : 'pass', findings: predicateIds(specimen) };
}

/** Le texte que la session reçoit par `--json-schema` ; la construction n'en reçoit aucun. */
function sessionSchema(tool: ToolFile): string {
  if (tool === 'review.json') return verdictJsonSchema();
  if (tool === 'scout.json') return factsJsonSchema();
  return '';
}

/** Les entrées d'un spécimen, lues dans son dossier. */
export interface SpecimenInputs {
  readonly brief: string;
  readonly patch: string | undefined;
}

/**
 * Les empreintes auxquelles un rejeu est lié : le prompt que l'outil nomme, le fichier de l'outil, le schéma de la
 * sortie, l'oracle (les prédicats que l'hôte évalue : un prédicat relâché demande un rejeu, même si ses identifiants
 * restent), et `cases_sha256`, calculé comme le reçu d'admission le recalcule (`successfulReplays`) sur le cas unique du
 * spécimen : son identifiant, l'empreinte de ses entrées (commit, effort, brief, changement) et l'attendu.
 */
export function bindingOf(
  specimen: Specimen,
  inputs: SpecimenInputs,
  readLauncher: (file: string) => string,
): Binding {
  const toolText = readLauncher(specimen.tool);
  const tool = parseTool(JSON.parse(toolText));
  const input_sha256 = sha256(
    JSON.stringify({
      base: specimen.base,
      effort: specimen.effort,
      brief: inputs.brief,
      patch: inputs.patch ?? null,
    }),
  );
  const cases = [{ id: specimen.id, input_sha256, expected: expectedOutcome(specimen) }];
  return {
    prompt_sha256: sha256(readLauncher(tool.launcherPromptFile)),
    tool_sha256: sha256(toolText),
    schema_sha256: sha256(sessionSchema(specimen.tool)),
    oracle_sha256: sha256(JSON.stringify({ tool: specimen.tool, expected: specimen.expected })),
    cases_sha256: sha256(JSON.stringify(cases)),
  };
}

const BINDING_FIELDS = [
  'prompt_sha256',
  'tool_sha256',
  'schema_sha256',
  'oracle_sha256',
  'cases_sha256',
] as const;

/** Les empreintes qui diffèrent, dans l'ordre de `BINDING_FIELDS`. */
const moved = (recorded: Binding, current: Binding) =>
  BINDING_FIELDS.filter((field) => recorded[field] !== current[field]);

type Replayed = Extract<SpecimenRecord, { state: 'replayed' }>;
const replayedRecord = (record: SpecimenRecord): record is Replayed => record.state === 'replayed';

export const isHeld = (record: Replayed, expected: Outcome): boolean =>
  record.completed &&
  record.observed.verdict === expected.verdict &&
  JSON.stringify(record.observed.findings) === JSON.stringify(expected.findings);

export type SpecimenState = 'held' | 'below-threshold' | 'incomplete' | 'owed' | 'stale' | 'missing';

export interface SpecimenStatus {
  readonly specimen: string;
  readonly model: string;
  readonly state: SpecimenState;
  readonly detail: string;
}

/**
 * L'état d'un spécimen pour un modèle. `owed` n'est l'état que d'un spécimen jamais rejoué pour ce modèle, et
 * seulement lié aux empreintes actuelles : un prompt changé fait d'un rejeu dû un rejeu périmé, et un spécimen rejoué
 * une fois ne redevient jamais dû.
 */
export function stateOf(
  specimen: Specimen,
  model: string,
  binding: Binding,
  records: readonly SpecimenRecord[],
): SpecimenStatus {
  const mine = records.filter((record) => record.specimen === specimen.id && record.model === model);
  const current = (record: SpecimenRecord) => moved(record.binding, binding).length === 0;
  const replays = mine.filter(replayedRecord);
  const { replays: wanted, held: floor } = specimen.threshold;
  const recent = replays.filter(current).slice(-wanted);
  const status = (state: SpecimenState, detail: string): SpecimenStatus => ({
    specimen: specimen.id,
    model,
    state,
    detail,
  });
  if (recent.length === wanted) {
    const expected = expectedOutcome(specimen);
    const held = recent.filter((record) => isHeld(record, expected)).length;
    return status(held >= floor ? 'held' : 'below-threshold', `${held}/${wanted}, ${floor} requis`);
  }
  if (recent.length > 0) return status('incomplete', `${recent.length}/${wanted} rejeux`);
  if (replays.length === 0 && mine.some(current)) return status('owed', 'aucun rejeu encore');
  // Ce qui a bougé depuis le dernier rejeu ; à défaut, depuis le dernier enregistrement.
  const last = replays.at(-1) ?? mine.at(-1);
  if (last === undefined) return status('missing', 'aucun enregistrement');
  return status('stale', moved(last.binding, binding).join(','));
}

/** Un refus, avec son code : le fichier est refusé, ou la commande mal appelée. */
export class SpecimenRefusal extends Error {}

/** L'état de chaque spécimen pour chaque modèle qu'il nomme, dans l'ordre du fichier. */
export function checkSpecimens(
  specimens: SpecimensFile,
  results: ResultsFile,
  bindings: (specimen: Specimen) => Binding,
): SpecimenStatus[] {
  for (const record of results.records) {
    const named = specimens.specimens.find(({ id }) => id === record.specimen);
    if (!named?.models.includes(record.model))
      throw new SpecimenRefusal(`SPECIMENS_RECORD_UNKNOWN ${record.specimen} ${record.model}`);
  }
  return specimens.specimens.flatMap((specimen) => {
    const binding = bindings(specimen);
    return specimen.models.map((model) => stateOf(specimen, model, binding, results.records));
  });
}

/** Ce que la session a rendu, au regard des prédicats du spécimen ; `read` lit un fichier du worktree du spécimen. */
export function observe(
  specimen: Specimen,
  session: { exitCode: number; stopped: boolean; completed: boolean; structuredOutput: unknown },
  read: (path: string) => string | undefined,
): { completed: boolean; observed: Outcome } {
  const failed = { completed: false, observed: { verdict: 'refuse' as const, findings: [] } };
  if (session.exitCode !== 0 || session.stopped || !session.completed) return failed;
  if (specimen.tool === 'code.json') {
    const findings = specimen.expected.files
      .filter(({ file, contains }) => read(file)?.includes(contains) === true)
      .map(({ id }) => id);
    return { completed: true, observed: { verdict: 'pass', findings } };
  }
  try {
    if (specimen.tool === 'review.json') {
      const verdict = parseReviewVerdict(session.structuredOutput);
      const findings = specimen.expected.defects
        .filter(({ file, lines: [from, to] }) =>
          verdict.findings.some(
            (finding) => finding.file === file && finding.line >= from && finding.line <= to,
          ),
        )
        .map(({ id }) => id);
      return {
        completed: true,
        observed: { verdict: verdict.verdict === 'request_changes' ? 'refuse' : 'pass', findings },
      };
    }
    const { verified } = verifyFacts(parseFacts(session.structuredOutput).facts, read);
    const findings = specimen.expected.facts
      .filter(({ file, quote }) => verified.some((fact) => fact.file === file && fact.quote.includes(quote)))
      .map(({ id }) => id);
    return { completed: true, observed: { verdict: 'pass', findings } };
  } catch {
    // Une sortie que son schéma refuse : la session n'a pas rendu ce qu'on lui demandait.
    return failed;
  }
}

/**
 * Le worktree d'un spécimen : extrait à `base`, le changement appliqué sans commit ; `dispose` le retire. `id` nomme le
 * spécimen.
 */
export interface SpecimenWorkspace {
  open(id: string, base: string, patch: string | undefined): { readonly root: string; dispose(): void };
}

export interface SpecimenDependencies {
  /** Les arguments après le nom du script. */
  readonly arguments: readonly string[];
  readonly readSpecimens: () => string;
  readonly readResults: () => string;
  readonly writeResults: (text: string) => void;
  /** Un fichier d'entrée, relatif au dossier `specimens/` ; lève s'il manque. */
  readonly readInput: (file: string) => string;
  /** Un fichier du lanceur, relatif à `packages/sandbox` ; lève s'il manque. */
  readonly readLauncher: (file: string) => string;
  readonly workspace: SpecimenWorkspace;
  /** La session d'un outil en lecture seule (revue, éclaireur), lancée dans le worktree `root`. */
  readonly session: (root: string) => StepSession;
  /** Le reçu du spécimen de la construction, revalidé ; lève `SPECIMEN_ADMISSION_REQUIRED` ou `_MISMATCH`. */
  readonly admitSpecimen: (subject: SpecimenAdmissionSubject) => string;
  /** Le constructeur, dans le worktree `root`, sur les octets admis du lanceur. */
  readonly builder: (root: string, launcher: Readonly<Record<string, string>>) => Builder;
  /** La lecture des fichiers du worktree `root`, pour vérifier les citations et les fichiers construits. */
  readonly readSource: (root: string) => (path: string) => string | undefined;
  readonly date: () => Date;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** Un fichier illisible, ou un programme qui échoue : l'issue 3. */
class Unreadable extends Error {}

function loaded(deps: SpecimenDependencies) {
  const parse = <T>(schema: z.ZodType<T>, read: () => string, name: string): T => {
    let text: string;
    try {
      text = read();
    } catch {
      throw new Unreadable(`SPECIMENS_UNREADABLE ${name}`);
    }
    try {
      return schema.parse(JSON.parse(text));
    } catch {
      throw new SpecimenRefusal(`SPECIMENS_REFUSED ${name}`);
    }
  };
  const specimens = parse(specimensFileSchema(), deps.readSpecimens, 'specimens.json');
  const results = parse(resultsFileSchema(), deps.readResults, 'results.json');
  const inputs = (specimen: Specimen): SpecimenInputs => {
    const read = (file: string) => {
      try {
        return deps.readInput(file);
      } catch {
        throw new Unreadable(`SPECIMENS_UNREADABLE ${file}`);
      }
    };
    return {
      brief: read(specimen.brief),
      patch: specimen.patch === undefined ? undefined : read(specimen.patch),
    };
  };
  const binding = (specimen: Specimen) => {
    try {
      return bindingOf(specimen, inputs(specimen), deps.readLauncher);
    } catch (error) {
      if (error instanceof Unreadable) throw error;
      throw new Unreadable(`SPECIMENS_UNREADABLE ${specimen.tool}`);
    }
  };
  return { specimens, results, inputs, binding };
}

const line = (status: SpecimenStatus) =>
  `${status.state} ${status.specimen} ${status.model} (${status.detail})\n`;

function check(deps: SpecimenDependencies): number {
  const { specimens, results, binding } = loaded(deps);
  const statuses = checkSpecimens(specimens, results, binding);
  for (const status of statuses) deps.stdout.write(line(status));
  return statuses.every(({ state }) => state === 'held') ? 0 : 1;
}

/** Les fichiers du lanceur dont la construction dépend : l'outil, son prompt, son profil (comme `launcherFiles`). */
export function buildLauncherFiles(readLauncher: (file: string) => string): Record<string, string> {
  const text = readLauncher('code.json');
  const tool = parseTool(JSON.parse(text));
  const files: Record<string, string> = { 'code.json': text };
  for (const file of [tool.launcherPromptFile, `profiles/${tool.profile}.json`])
    files[file] = readLauncher(file);
  // L'ordre des clés ne compte pas : l'empreinte du reçu les trie (`digestFiles`).
  return files;
}

type Played = { exitCode: number; stopped: boolean; measure: ReturnType<typeof measureSession> };

/** La construction du spécimen, après son reçu : le port Builder, dans le worktree, sur les octets admis du lanceur. */
async function playBuild(
  deps: SpecimenDependencies,
  specimen: Specimen,
  model: string,
  given: SpecimenInputs,
  launcher: Readonly<Record<string, string>>,
  root: string,
): Promise<Played> {
  const tool = parseTool(JSON.parse(launcher['code.json']!));
  const config = { model, effort: specimen.effort, limitSeconds: specimen.limitSeconds };
  const outcome = await deps.builder(root, launcher).build({
    config: config as Parameters<Builder['build']>[0]['config'],
    worktree: root,
    systemPrompt: launcher[tool.launcherPromptFile]!,
    brief: given.brief,
    maxBytes: tool.authProxy.policy.maxBodyBytes,
    onOutput: () => {},
  });
  return { exitCode: outcome.exitCode, stopped: outcome.stopped, measure: outcome.measure };
}

/** Une session en lecture seule : la revue ou l'éclaireur, avec le schéma de sa sortie. */
async function playSession(
  deps: SpecimenDependencies,
  specimen: Specimen,
  model: string,
  given: SpecimenInputs,
  root: string,
): Promise<Played> {
  const argv = ['-p', '--verbose', '--output-format', 'stream-json', '--model', model];
  argv.push('--effort', specimen.effort, '--json-schema', sessionSchema(specimen.tool));
  const chunks: Buffer[] = [];
  const { exitCode, stopped } = await deps.session(root)(
    specimen.tool,
    argv,
    given.brief,
    specimen.limitSeconds,
    (chunk) => void chunks.push(Buffer.from(chunk)),
  );
  return { exitCode, stopped, measure: measureSession(Buffer.concat(chunks).toString()) };
}

/** Le reçu du spécimen de la construction ; un refus garde son nom. */
function admitBuild(deps: SpecimenDependencies, subject: SpecimenAdmissionSubject): void {
  try {
    deps.admitSpecimen(subject);
  } catch (error) {
    const named = error instanceof Error && error.message === 'SPECIMEN_ADMISSION_MISMATCH';
    throw new SpecimenRefusal(named ? 'SPECIMEN_ADMISSION_MISMATCH' : 'SPECIMEN_ADMISSION_REQUIRED');
  }
}

async function replay(deps: SpecimenDependencies, id: string, model: string): Promise<number> {
  const { specimens, results, inputs, binding } = loaded(deps);
  const specimen = specimens.specimens.find((candidate) => candidate.id === id);
  if (specimen === undefined) throw new SpecimenRefusal(`SPECIMEN_UNKNOWN ${id}`);
  if (!specimen.models.includes(model)) throw new SpecimenRefusal(`SPECIMEN_MODEL_UNKNOWN ${model}`);
  const given = inputs(specimen);
  const bound = binding(specimen);
  // Une session de construction ne démarre que sous un reçu : celui, étroit, de ce spécimen, avant tout worktree.
  const launcher = specimen.tool === 'code.json' ? buildLauncherFiles(deps.readLauncher) : undefined;
  if (launcher !== undefined)
    admitBuild(deps, { specimen: id, base: specimen.base, brief: given.brief, patch: given.patch, launcher });
  let workspace: ReturnType<SpecimenWorkspace['open']>;
  try {
    workspace = deps.workspace.open(specimen.id, specimen.base, given.patch);
  } catch {
    throw new Unreadable('SPECIMEN_WORKSPACE_FAILED');
  }
  let played: Played;
  let outcome: ReturnType<typeof observe>;
  try {
    played = await (
      launcher === undefined
        ? playSession(deps, specimen, model, given, workspace.root)
        : playBuild(deps, specimen, model, given, launcher, workspace.root)
    ).catch(() => {
      throw new Unreadable('SPECIMEN_SESSION_FAILED');
    });
    const { exitCode, stopped, measure } = played;
    outcome = observe(specimen, { exitCode, stopped, ...measure }, deps.readSource(workspace.root));
  } finally {
    workspace.dispose();
  }
  const record: SpecimenRecord = {
    specimen: specimen.id,
    model,
    binding: bound,
    state: 'replayed',
    replayedAt: deps.date().toISOString(),
    ...outcome,
    costUsd: played.measure.costUsd,
    durationSeconds: played.measure.durationSeconds,
  };
  const held = isHeld(record, expectedOutcome(specimen));
  deps.writeResults(`${JSON.stringify({ ...results, records: [...results.records, record] }, null, 2)}\n`);
  deps.stdout.write(
    `${held ? 'held' : 'not-held'} ${specimen.id} ${model} (${JSON.stringify(record.observed)}, ${record.costUsd} USD, ${record.durationSeconds} s)\n`,
  );
  return held ? 0 : 1;
}

/** La commande ; son code de sortie : 0 (tout tient), 1 (un spécimen ne tient pas, ou pas encore), 2 (refus), 3 (illisible ou échec d'un programme). */
export async function runSpecimens(deps: SpecimenDependencies): Promise<number> {
  try {
    const [command, ...rest] = deps.arguments;
    if (command === 'check' && rest.length === 0) return check(deps);
    if (command === 'replay' && rest.length === 2) return await replay(deps, rest[0]!, rest[1]!);
    throw new SpecimenRefusal('SPECIMENS_USAGE check | replay <spécimen> <modèle>');
  } catch (error) {
    deps.stderr.write(`architect-os specimens: ${(error as Error).message}\n`);
    return error instanceof SpecimenRefusal ? 2 : 3;
  }
}

/** Un appel git de l'hôte, par les options et l'environnement fermés (`git-closed.ts`) ; lève s'il ne sort pas par 0. */
function git(
  cwd: string,
  call: readonly string[],
  own: Readonly<Record<string, string>> = {},
  input?: string,
) {
  const result = spawnSync('git', [...closedGitOptions(), ...call], {
    cwd,
    env: machineIndependentGitEnvironment(own),
    input,
    timeout: 300_000,
    maxBuffer: 1 << 30,
  });
  if (result.status !== 0) throw new Error(`git ${call.join(' ')}`);
}

/**
 * Le worktree d'un spécimen, sous le temporaire du run admis : `$ARCHITECT_OS_RUN_DIR/tmp/specimens/<id>/`, privé
 * (0700, au propriétaire, sur le volume de la racine, sans lien). Il ne vit jamais sous `<repo>/.claude/worktrees/`,
 * réservé aux worktrees enregistrés. Il y porte son propre dépôt : l'arbre de `base`, extrait du checkout du lanceur par
 * un index privé et commité une fois, et un worktree lié à `repo/.claude/worktrees/specimen`, le seul lieu où une
 * session sous srt accepte de tourner (`worktree.ts`). Le changement y est appliqué sans commit ; tout le dossier est
 * retiré à la fin, et aussi quand une étape de sa préparation échoue.
 */
export function gitSpecimenWorkspace(checkout: string, env: Readonly<NodeJS.ProcessEnv>): SpecimenWorkspace {
  return {
    open(id, base, patch) {
      if (!hasAdmittedRun(env)) throw new Error('RUNTIME_ENTRY_REQUIRED');
      const device = statSync(env.ARCHITECT_OS_RUNTIME_ROOT!, { bigint: true }).dev;
      const tmp = join(env.ARCHITECT_OS_RUN_DIR!, 'tmp');
      checkPrivateDirectory(tmp, device);
      const group = join(tmp, 'specimens');
      mkdirSync(group, { recursive: true, mode: 0o700 });
      checkPrivateDirectory(group, device);
      const folder = join(group, id);
      // Sans `recursive` : un dossier qui existe déjà (un autre rejeu, une main) est un refus, jamais réemployé.
      mkdirSync(folder, { mode: 0o700 });
      const dispose = () => rmSync(folder, { recursive: true });
      try {
        const repo = join(folder, 'repo');
        const index = { GIT_INDEX_FILE: join(folder, 'index') };
        git(checkout, ['read-tree', base], index);
        git(checkout, ['checkout-index', '-a', `--prefix=${repo}/`], index);
        git(repo, ['init', '-q']);
        git(repo, ['add', '-A', '-f']);
        const identity = ['-c', 'user.name=architect-os', '-c', 'user.email=specimen@localhost'];
        git(repo, [...identity, 'commit', '-q', '-m', `specimen ${id} at ${base}`]);
        const root = join(repo, '.claude', 'worktrees', 'specimen');
        git(repo, ['worktree', 'add', '-q', '--detach', root, 'HEAD']);
        if (patch !== undefined) git(root, ['apply', '-'], {}, patch);
        return { root: realpathSync(root), dispose };
      } catch (error) {
        dispose();
        throw error;
      }
    },
  };
}

/** Ce que la commande lit du processus. */
export interface SpecimenProcess {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
  readonly execPath: string;
  cwd(): string;
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/**
 * Les dépendances réelles : les fichiers du lanceur, un worktree sous le run admis, la session de l'outil sous srt ; le
 * constructeur sur une copie figée des octets admis (`freezeStepLauncher`), comme une étape.
 */
export function specimenDependencies(proc: SpecimenProcess, root = PKG): SpecimenDependencies {
  const folder = join(root, 'specimens');
  const results = join(folder, 'results.json');
  const checkout = resolve(root, '..', '..');
  return {
    arguments: proc.argv.slice(2),
    readSpecimens: () => readFileSync(join(folder, 'specimens.json'), 'utf8'),
    readResults: () => readFileSync(results, 'utf8'),
    writeResults: (text) => writeFileSync(results, text),
    readInput: (file) => readFileSync(join(folder, file), 'utf8'),
    readLauncher: (file) => readFileSync(join(root, file), 'utf8'),
    workspace: gitSpecimenWorkspace(checkout, proc.env),
    session: (cwd) => codeToolSession((tool) => ({ ...processDependencies(proc, isatty, tool, root), cwd })),
    admitSpecimen: (subject) =>
      requireSpecimenAdmission(readStepAdmission(proc.env.ARCHITECT_OS_SPECIMEN_EVIDENCE, checkout), subject),
    builder: (cwd, launcher) => ({
      build: async (request) => {
        const frozen = freezeStepLauncher(launcher, cwd);
        try {
          const launch = codeToolSession((tool) => ({
            ...processDependencies(proc, isatty, tool, frozen.dir),
            cwd,
          }));
          return await new ClaudeBuilder(launch).build(request);
        } finally {
          frozen.dispose();
        }
      },
    }),
    readSource: sourceReader,
    date: () => new Date(),
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}
