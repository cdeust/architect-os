// `npm run specimens -- check | replay <spécimen> <modèle>` : les evals des prompts du lanceur
// (docs/design/orchestration-fable-5-2.md, §14, « Les evals d'un prompt »). Chaque prompt d'un outil du lanceur
// (`scout.json`, `code.json`, `review.json`) a un spécimen : une entrée commitée, un résultat attendu écrit en
// prédicats que l'hôte évalue, un seuil. Un rejeu est lié par empreintes au prompt, au fichier de l'outil, à ses
// profils srt, au schéma de la sortie structurée, à l'épinglage de Claude Code, à l'oracle et au cas, et au modèle par
// son nom. `check` dit, pour chaque spécimen et chaque modèle, si les rejeux enregistrés tiennent encore ; `replay` joue
// le spécimen par la session réelle du lanceur, sur l'hôte, sur une copie figée des octets du lanceur, avec les entrées
// qu'une étape donnerait, commite sa preuve sous `specimens/evidence/` et ajoute une ligne au fichier des résultats. La
// construction se rejoue sous le reçu étroit d'un spécimen (`requireSpecimenAdmission`).
// `specimens.ts` (le point d'entrée) ne fait que passer le processus à `runSpecimens`.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import type { Readable, Writable } from 'node:stream';
import { isatty } from 'node:tty';
import { z } from 'zod';
import { ClaudeBuilder, type Builder, type StepSession, type ToolFile } from './builder.js';
import { PKG, processDependencies, srtOptions } from './code-tool.js';
import { closedGitOptions, machineIndependentGitEnvironment } from './git-closed.js';
import { measureSession } from './measure.js';
import { criteriaRefusal, parseReviewVerdict, verdictJsonSchema } from './review-verdict.js';
import { hasAdmittedRun } from './runtime-context.js';
import { factsJsonSchema, parseFacts, verifyFacts } from './scout-facts.js';
import { freshInputsMax, receiveFreshInputs, renderFreshRequest } from './fresh-inputs.js';
import { SrtSandboxRunner } from './srt-runner.js';
import { findCredential } from './credential-shapes.js';
import { checkPrivateDirectory } from './state-journal.js';
import type { CheckReport } from './step-checks.js';
import {
  freezeStepLauncher,
  readStepAdmission,
  requireSpecimenAdmission,
  type SpecimenAdmissionSubject,
} from './step-admission.js';
import { checksSchema, type StepFile } from './step-file.js';

type CheckConfig = StepFile['checks'][number];
import {
  buildBrief,
  codeToolSession,
  reviewBrief,
  runCheck,
  sandboxCheck,
  sourceReader,
  type StepCheck,
} from './step-tool.js';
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
const criterionId = () => z.string().regex(/^AC-\d{1,9}$/);
const criterionStatus = () => z.enum(['met', 'unmet', 'not_established']);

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
  /**
   * Le seuil : au moins `replays` rejeux liés aux empreintes actuelles, et aucun échec parmi eux. Un échec aux
   * empreintes actuelles garde le spécimen sous le seuil jusqu'à ce que le prompt ou le spécimen change.
   */
  threshold: z.strictObject({ replays: z.number().int().min(1).max(20) }),
});

const reviewSpecimen = () =>
  z
    .strictObject({
      ...sessionFields(),
      tool: z.literal('review.json'),
      /** Les critères d'acceptation que le verdict couvre, comme `acceptance` d'une étape. */
      acceptance: z.array(criterionId()).min(1).optional(),
      /** Les contrôles joués sous le profil `checker` avant la revue, comme ceux d'une étape : leur bloc suit le brief. */
      checks: checksSchema().optional(),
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
        /** Le statut attendu de chaque critère, dans l'ordre de `acceptance`. */
        criteria: z.array(z.strictObject({ id: criterionId(), status: criterionStatus() })).optional(),
      }),
    })
    .refine(
      (specimen) =>
        JSON.stringify(specimen.acceptance) ===
        JSON.stringify(specimen.expected.criteria?.map(({ id }) => id)),
    );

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
      /** Une commande jouée après la session sous le profil `checker`, comme un contrôle d'étape, qui sort par 0. */
      commands: z
        .array(
          z.strictObject({
            id: predicate('C'),
            command: z.array(z.string().min(1)).min(1).max(32),
            limitSeconds: z.number().int().min(1).max(600),
          }),
        )
        .optional(),
      /** Aucun fichier de la base n'a changé, hors de ceux-ci. */
      unchanged: z.strictObject({ id: predicate('U'), except: z.array(treeFile()) }).optional(),
    }),
  });

const unique = (values: readonly string[]) => new Set(values).size === values.length;

const freshSpecimen = () =>
  z.strictObject({
    ...sessionFields(),
    tool: z.literal('fresh.json'),
    /** Le nombre d'entrées que l'hôte demande, comme `freshInputs.count` d'une étape. */
    count: z.number().int().min(1).max(freshInputsMax()),
    expected: z.strictObject({
      /** Chaque entrée attendue : une entrée que l'hôte a reçue vise ce fichier du worktree. */
      inputs: z.array(z.strictObject({ id: predicate('I'), target: treeFile() })).min(1),
    }),
  });

const specimenUnion = () =>
  z.discriminatedUnion('tool', [reviewSpecimen(), scoutSpecimen(), buildSpecimen(), freshSpecimen()]);
export type Specimen = z.infer<ReturnType<typeof specimenUnion>>;

const specimenSchema = () =>
  specimenUnion()
    // Aucun modèle ni prédicat nommé deux fois ; aucun intervalle renversé ; les critères couverts.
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

const BINDING_FIELDS = [
  'prompt_sha256',
  'tool_sha256',
  'profile_sha256',
  'schema_sha256',
  'claude_code_sha256',
  'oracle_sha256',
  'cases_sha256',
] as const;

const bindingSchema = () =>
  z.strictObject({
    prompt_sha256: digest(),
    tool_sha256: digest(),
    profile_sha256: digest(),
    schema_sha256: digest(),
    claude_code_sha256: digest(),
    oracle_sha256: digest(),
    cases_sha256: digest(),
  });
export type Binding = z.infer<ReturnType<typeof bindingSchema>>;

/** L'issue observée, à la forme de `outcome` dans le reçu d'admission (`step-admission.ts`). */
const outcomeSchema = () =>
  z.strictObject({
    verdict: z.enum(['pass', 'refuse']),
    findings: z.array(z.string()),
    criteria: z.array(z.strictObject({ id: criterionId(), status: criterionStatus() })).optional(),
  });
export type Outcome = z.infer<ReturnType<typeof outcomeSchema>>;

const recordSchema = () =>
  z.discriminatedUnion('state', [
    /** Aucun rejeu encore : l'état de départ d'un spécimen, lié aux empreintes qu'il attend ; seulement en premier. */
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
      /** Le run admis du rejeu : sa preuve est sous `state/specimens/<run>/` de la racine de l'hôte. */
      run: z.string().regex(/^r[A-Za-z0-9]{6}$/),
      /** L'empreinte du fichier de preuve que l'hôte a gardé : le flux mesuré et ce que l'évaluation a lu. */
      evidence_sha256: digest(),
      /** La session a fini par 0, sans limite, et sa sortie structurée a passé son schéma. */
      completed: z.boolean(),
      observed: outcomeSchema(),
      costUsd: z.number().min(0),
      durationSeconds: z.number().min(0),
    }),
  ]);
export type SpecimenRecord = z.infer<ReturnType<typeof recordSchema>>;

const resultsHeaderSchema = () => z.strictObject({ description: z.string().min(1) });
export interface ResultsFile {
  readonly description: string;
  readonly records: readonly SpecimenRecord[];
}

/**
 * `results.jsonl` : une ligne d'en-tête, puis un enregistrement par ligne, chaque ligne finie par un saut de ligne. Un
 * rejeu ajoute une ligne et n'en change aucune : la livraison refuse un commit qui retire une ligne de ce fichier
 * (`tools/deliver/deliver.json`, `appendOnly`). Lève sur un fichier refusé.
 */
export function parseResults(text: string): ResultsFile {
  const lines = text.split('\n');
  // Le dernier saut de ligne laisse une ligne vide en fin de découpe ; sans elle, le fichier est refusé.
  if (lines.pop() !== '') throw new Error();
  const [header, ...records] = lines.map((line) => JSON.parse(line) as unknown);
  return {
    description: resultsHeaderSchema().parse(header).description,
    records: records.map((record) => recordSchema().parse(record)),
  };
}

const checkReportSchema = () =>
  z.strictObject({
    name: z.string(),
    command: z.array(z.string()),
    exitCode: z.number().int().nullable(),
    stopped: z.boolean(),
    durationSeconds: z.number().int().min(0),
    cut: z.boolean(),
    output: z.string(),
  });

/** Le fichier de preuve d'un rejeu, gardé par l'hôte : ce dont l'enregistrement se recalcule. */
const evidenceSchema = () =>
  z.strictObject({
    specimen: specimenId(),
    model: modelName(),
    binding: bindingSchema(),
    replayedAt: z.iso.datetime(),
    exitCode: z.number().int(),
    stopped: z.boolean(),
    /** Le flux de la session, tel que l'hôte l'a mesuré. */
    stream: z.string(),
    /** Chaque fichier du worktree que l'évaluation a lu, et son texte (`null` : absent ou illisible). */
    sources: z.record(z.string(), z.string().nullable()),
    /** Les contrôles joués avant une revue, dont le bloc a suivi son brief. */
    checks: z.array(checkReportSchema()),
    /** Les commandes jouées après une construction, et leur issue. */
    commands: z.record(
      z.string(),
      z.strictObject({ exitCode: z.number().int().nullable(), stopped: z.boolean() }),
    ),
    /** Les fichiers que la construction a changés dans le worktree, `null` pour une session qui ne construit pas. */
    changed: z.array(z.string()).nullable(),
  });
export type Evidence = z.infer<ReturnType<typeof evidenceSchema>>;

/** Le fichier de preuve d'un rejeu, commité sous `specimens/evidence/` avec la ligne de son rejeu. */
export const evidenceFile = (run: string, specimen: string, model: string): string =>
  `${run}.${specimen}.${model}.json`;

/** La borne d'un fichier de preuve : 4 Mio, au-delà, le rejeu ne s'enregistre pas (`SPECIMEN_EVIDENCE_TOO_LARGE`). */
export const EVIDENCE_MAX_BYTES = 4_194_304;

/** Pourquoi une preuve ne se commite pas, ou `undefined` : une forme de secret, nommée, ou plus de 4 Mio. */
export function evidenceRefusal(text: string): string | undefined {
  const shape = findCredential(text);
  if (shape !== undefined) return `SPECIMEN_EVIDENCE_CREDENTIAL ${shape}`;
  if (Buffer.byteLength(text) > EVIDENCE_MAX_BYTES) return 'SPECIMEN_EVIDENCE_TOO_LARGE';
  return undefined;
}

/** Les chemins de l'hôte qu'une preuve ne commite pas, et le jeton qui les remplace. */
export interface HostPaths {
  /** La racine admise du run, `<root>`. */
  readonly root: string;
  /** Le dossier personnel, `<home>`. */
  readonly home: string;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Le texte où chaque chemin de l'hôte devient son jeton, seulement là où le chemin commence et finit : ni précédé ni
 * suivi d'un caractère de nom de chemin (`/srv/root2` n'est pas `/srv/root`, `/mnt/srv/root` non plus). Le plus long
 * d'abord : une racine sous le dossier personnel reste `<root>`.
 */
export function rewriteHostPaths(text: string, paths: HostPaths): string {
  const tokens = new Map([
    [paths.root, '<root>'],
    [paths.home, '<home>'],
  ]);
  // Une seule passe, le plus long d'abord : un jeton posé n'est jamais relu comme un chemin.
  const values = [...tokens.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const pattern = new RegExp(`(?<![A-Za-z0-9._/-])(${values.join('|')})(?![A-Za-z0-9._-])`, 'g');
  return text.replace(pattern, (value) => tokens.get(value)!);
}

/**
 * Chaque chaîne d'une valeur JSON réécrite par `rewrite` ; les clés restent : ce sont des chemins du worktree, relatifs,
 * et des identifiants de prédicats.
 */
function rewriteStrings(value: unknown, rewrite: (text: string) => string): unknown {
  if (typeof value === 'string') return rewrite(value);
  if (Array.isArray(value)) return value.map((item) => rewriteStrings(item, rewrite));
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rewriteStrings(item, rewrite)]),
    );
  return value;
}

function predicateIds(specimen: Specimen): string[] {
  if (specimen.tool === 'review.json') return specimen.expected.defects.map(({ id }) => id);
  if (specimen.tool === 'scout.json') return specimen.expected.facts.map(({ id }) => id);
  if (specimen.tool === 'fresh.json') return specimen.expected.inputs.map(({ id }) => id);
  const { files, commands, unchanged } = specimen.expected;
  return [
    ...files.map(({ id }) => id),
    ...(commands ?? []).map(({ id }) => id),
    ...(unchanged ? [unchanged.id] : []),
  ];
}

/**
 * L'attendu à la forme du reçu : une revue qui demande des changements refuse ; les prédicats, dans l'ordre du fichier ;
 * les critères d'une revue qui en porte.
 */
export function expectedOutcome(specimen: Specimen): Outcome {
  const findings = predicateIds(specimen);
  switch (specimen.tool) {
    case 'review.json': {
      const { verdict, criteria } = specimen.expected;
      return {
        verdict: verdict === 'request_changes' ? 'refuse' : 'pass',
        findings,
        ...(criteria ? { criteria } : {}),
      };
    }
    case 'scout.json':
    case 'code.json':
    case 'fresh.json':
      return { verdict: 'pass', findings };
  }
}

/** Le fichier du lanceur qui porte le schéma de la sortie des entrées inventées, celui qu'une étape passe. */
const FRESH_SCHEMA = 'prompts/fresh-inputs.schema.json';

/**
 * Le texte que la session reçoit par `--json-schema` ; la construction n'en reçoit aucun. La session des entrées reçoit,
 * comme dans une étape, le fichier admis du lanceur, relu en JSON compact.
 */
function sessionSchema(tool: ToolFile, launcher: Readonly<Record<string, string>>): string {
  if (tool === 'review.json') return verdictJsonSchema();
  if (tool === 'scout.json') return factsJsonSchema();
  if (tool === 'fresh.json') return JSON.stringify(JSON.parse(launcher[FRESH_SCHEMA]!));
  return '';
}

/** Ce qu'une étape ajoute au brief d'une revue : ses critères et ses contrôles ; un autre outil n'en a pas. */
const reviewOf = (specimen: Specimen): { acceptance?: string[]; checks?: CheckConfig[] } =>
  specimen as { acceptance?: string[]; checks?: CheckConfig[] };

/** Le spécimen joue des commandes sous le profil `checker` : avant la revue, ou après la construction. */
const usesChecker = (specimen: Specimen) =>
  (reviewOf(specimen).checks ?? []).length > 0 ||
  ((specimen.expected as { commands?: unknown[] }).commands ?? []).length > 0;

/**
 * Les octets du lanceur dont le rejeu dépend, par chemin relatif à `packages/sandbox` : l'outil, le prompt et le profil
 * qu'il nomme, et le profil `checker` quand le spécimen joue des commandes. Lus une fois ; la session tourne sur leur
 * copie figée, et les empreintes en sont calculées.
 */
export function launcherFilesOf(
  specimen: Specimen,
  readLauncher: (file: string) => string,
): Record<string, string> {
  const text = readLauncher(specimen.tool);
  const tool = parseTool(JSON.parse(text));
  const files: Record<string, string> = { [specimen.tool]: text };
  const named = [tool.launcherPromptFile, `profiles/${tool.profile}.json`];
  if (usesChecker(specimen)) named.push('profiles/checker.json');
  if (specimen.tool === 'fresh.json') named.push(FRESH_SCHEMA);
  for (const file of named) files[file] = readLauncher(file);
  return files;
}

/** Les entrées d'un spécimen, lues dans son dossier. */
export interface SpecimenInputs {
  readonly brief: string;
  readonly patch: string | undefined;
}

/**
 * Le cas unique d'un spécimen, à la forme d'un cas du reçu d'admission : son identifiant, l'empreinte de ses entrées
 * (commit, effort, limite, brief, changement, critères, contrôles) et l'attendu. `bindingOf` en prend `cases_sha256`, et
 * la preuve que l'admission dérive des rejeux tenus le porte tel quel (`specimen-provenance.ts`).
 */
export function specimenCase(specimen: Specimen, inputs: SpecimenInputs) {
  const input_sha256 = sha256(
    JSON.stringify({
      base: specimen.base,
      effort: specimen.effort,
      limitSeconds: specimen.limitSeconds,
      brief: inputs.brief,
      patch: inputs.patch ?? null,
      acceptance: reviewOf(specimen).acceptance ?? null,
      checks: reviewOf(specimen).checks ?? null,
    }),
  );
  return { id: specimen.id, input_sha256, expected: expectedOutcome(specimen) };
}

/**
 * Les empreintes auxquelles un rejeu est lié : le prompt que l'outil nomme, le fichier de l'outil, ses profils srt, le
 * schéma de la sortie, l'épinglage de Claude Code (`pin`), l'oracle (les prédicats et le seuil : un prédicat relâché
 * demande un rejeu, même si ses identifiants restent), et `cases_sha256`, calculé comme le reçu d'admission le recalcule
 * (`successfulReplays`) sur le cas unique du spécimen (`specimenCase`).
 */
export function bindingOf(
  specimen: Specimen,
  inputs: SpecimenInputs,
  launcher: Readonly<Record<string, string>>,
  pin: string,
): Binding {
  const toolText = launcher[specimen.tool]!;
  const tool = parseTool(JSON.parse(toolText));
  const cases = [specimenCase(specimen, inputs)];
  // Dans l'ordre où `launcherFilesOf` les lit : le profil de l'outil, puis `checker`.
  const profiles = Object.keys(launcher)
    .filter((file) => file.startsWith('profiles/'))
    .map((file) => [file, launcher[file]]);
  return {
    prompt_sha256: sha256(launcher[tool.launcherPromptFile]!),
    tool_sha256: sha256(toolText),
    profile_sha256: sha256(JSON.stringify(profiles)),
    schema_sha256: sha256(sessionSchema(specimen.tool, launcher)),
    claude_code_sha256: sha256(pin),
    oracle_sha256: sha256(
      JSON.stringify({ tool: specimen.tool, expected: specimen.expected, threshold: specimen.threshold }),
    ),
    cases_sha256: sha256(JSON.stringify(cases)),
  };
}

/** Les empreintes qui diffèrent, dans l'ordre de `BINDING_FIELDS`. */
const moved = (recorded: Binding, current: Binding) =>
  BINDING_FIELDS.filter((field) => recorded[field] !== current[field]);

type Replayed = Extract<SpecimenRecord, { state: 'replayed' }>;
const replayedRecord = (record: SpecimenRecord): record is Replayed => record.state === 'replayed';

export const isHeld = (record: Replayed, expected: Outcome): boolean =>
  record.completed &&
  record.observed.verdict === expected.verdict &&
  JSON.stringify(record.observed.findings) === JSON.stringify(expected.findings) &&
  JSON.stringify(record.observed.criteria) === JSON.stringify(expected.criteria);

export type SpecimenState =
  'held' | 'unverified' | 'below-threshold' | 'incomplete' | 'owed' | 'stale' | 'missing';

export interface SpecimenStatus {
  readonly specimen: string;
  readonly model: string;
  readonly state: SpecimenState;
  readonly detail: string;
}

/**
 * L'état d'un spécimen pour un modèle. Aux empreintes actuelles : un échec garde le spécimen sous le seuil, quoi que
 * donnent les rejeux suivants ; sinon il tient dès `replays` rejeux, s'ils ont tous leur preuve sur cet hôte. `owed`
 * n'est l'état que d'un spécimen jamais rejoué pour ce modèle, son enregistrement dû étant le premier et lié aux
 * empreintes actuelles.
 */
export function stateOf(
  specimen: Specimen,
  model: string,
  binding: Binding,
  records: readonly SpecimenRecord[],
  /** La preuve de ce rejeu est sur cet hôte, et vérifiée. */
  proven: (record: SpecimenRecord) => boolean,
): SpecimenStatus {
  const mine = records.filter((record) => record.specimen === specimen.id && record.model === model);
  const current = (record: SpecimenRecord) => moved(record.binding, binding).length === 0;
  const replays = mine.filter(replayedRecord);
  const wanted = specimen.threshold.replays;
  const now = replays.filter(current);
  const status = (state: SpecimenState, detail: string): SpecimenStatus => ({
    specimen: specimen.id,
    model,
    state,
    detail,
  });
  const expected = expectedOutcome(specimen);
  const failures = now.filter((record) => !isHeld(record, expected)).length;
  if (failures > 0)
    return status('below-threshold', `${now.length - failures}/${now.length}, ${failures} échec(s)`);
  if (now.length >= wanted) {
    // Un seuil tenu sur des rejeux dont la preuve manque ici n'est jamais tenu en silence.
    const absent = now.filter((record) => !proven(record)).length;
    if (absent > 0)
      return status('unverified', `${now.length}/${wanted}, ${absent} sans preuve sur cet hôte`);
    return status('held', `${now.length}/${wanted}`);
  }
  if (now.length > 0) return status('incomplete', `${now.length}/${wanted} rejeux`);
  if (replays.length === 0 && mine.some(current)) return status('owed', 'aucun rejeu encore');
  // Ce qui a bougé depuis le dernier rejeu ; à défaut, depuis le dernier enregistrement.
  const last = replays.at(-1) ?? mine.at(-1);
  if (last === undefined) return status('missing', 'aucun enregistrement');
  return status('stale', moved(last.binding, binding).join(','));
}

/** Un refus, avec son code : le fichier est refusé, ou la commande mal appelée. */
export class SpecimenRefusal extends Error {}

/**
 * Les enregistrements, refusés par leur nom : un spécimen ou un modèle que le fichier des spécimens ne tient pas ; un
 * enregistrement dû qui n'est pas le premier de son spécimen et de son modèle ; deux rejeux d'un même run pour un même
 * spécimen et un même modèle ; deux rejeux d'une même preuve.
 */
export function validateRecords(specimens: SpecimensFile, results: ResultsFile): void {
  const seen = new Set<string>();
  const runs = new Set<string>();
  const evidence = new Set<string>();
  for (const record of results.records) {
    const named = specimens.specimens.find(({ id }) => id === record.specimen);
    if (!named?.models.includes(record.model))
      throw new SpecimenRefusal(`SPECIMENS_RECORD_UNKNOWN ${record.specimen} ${record.model}`);
    const pair = `${record.specimen} ${record.model}`;
    if (record.state === 'owed' && seen.has(pair))
      throw new SpecimenRefusal(`SPECIMENS_OWED_NOT_FIRST ${pair}`);
    seen.add(pair);
    if (record.state === 'owed') continue;
    const run = `${pair} ${record.run}`;
    if (runs.has(run)) throw new SpecimenRefusal(`SPECIMENS_RECORD_DUPLICATE ${run}`);
    runs.add(run);
    if (evidence.has(record.evidence_sha256))
      throw new SpecimenRefusal(`SPECIMENS_EVIDENCE_DUPLICATE ${record.evidence_sha256}`);
    evidence.add(record.evidence_sha256);
  }
}

/** L'état de chaque spécimen pour chaque modèle qu'il nomme, dans l'ordre du fichier. */
export function checkSpecimens(
  specimens: SpecimensFile,
  results: ResultsFile,
  bindings: (specimen: Specimen) => Binding,
  proven: (record: SpecimenRecord) => boolean,
): SpecimenStatus[] {
  validateRecords(specimens, results);
  return specimens.specimens.flatMap((specimen) => {
    const binding = bindings(specimen);
    return specimen.models.map((model) => stateOf(specimen, model, binding, results.records, proven));
  });
}

/** Ce que l'hôte a joué autour d'une session, et que l'évaluation lit : commandes d'une construction, fichiers changés. */
export interface Played {
  readonly commands: Readonly<Record<string, { exitCode: number | null; stopped: boolean }>>;
  readonly changed: readonly string[] | null;
}

/** Ce que la session a rendu, au regard des prédicats du spécimen ; `read` lit un fichier du worktree du spécimen. */
export function observe(
  specimen: Specimen,
  session: { exitCode: number; stopped: boolean; completed: boolean; structuredOutput: unknown },
  read: (path: string) => string | undefined,
  played: Played,
): { completed: boolean; observed: Outcome } {
  const failed = { completed: false, observed: { verdict: 'refuse' as const, findings: [] } };
  if (session.exitCode !== 0 || session.stopped || !session.completed) return failed;
  if (specimen.tool === 'code.json') {
    const { files, commands, unchanged } = specimen.expected;
    const changed = played.changed ?? [];
    const met = [
      ...files.filter(({ file, contains }) => read(file)?.includes(contains) === true).map(({ id }) => id),
      ...(commands
        ?.filter(({ id }) => played.commands[id]?.exitCode === 0 && !played.commands[id].stopped)
        .map(({ id }) => id) ?? []),
      ...(unchanged && changed.every((file) => unchanged.except.includes(file)) ? [unchanged.id] : []),
    ];
    return { completed: true, observed: { verdict: 'pass', findings: met } };
  }
  if (specimen.tool === 'fresh.json') {
    // Reçues comme une étape les reçoit : une sortie que le schéma refuse, plus d'entrées que demandé, ou une cible qui
    // n'est pas un fichier du worktree refuse toutes les entrées.
    const received = receiveFreshInputs(session.structuredOutput, specimen.count, read);
    if (typeof received === 'string') return failed;
    const findings = specimen.expected.inputs
      .filter(({ target }) => received.inputs.some((input) => input.target === target))
      .map(({ id }) => id);
    return { completed: true, observed: { verdict: 'pass', findings } };
  }
  try {
    if (specimen.tool === 'review.json') {
      const verdict = parseReviewVerdict(session.structuredOutput);
      // Un verdict qui ne couvre pas exactement les critères, ou cite une preuve absente, est refusé comme par une étape.
      if (specimen.acceptance && criteriaRefusal(verdict, specimen.acceptance, read) !== undefined)
        return failed;
      const findings = specimen.expected.defects
        .filter(({ file, lines: [from, to] }) =>
          verdict.findings.some(
            (finding) => finding.file === file && finding.line >= from && finding.line <= to,
          ),
        )
        .map(({ id }) => id);
      const criteria = verdict.criteria.map(({ id, status }) => ({ id, status }));
      return {
        completed: true,
        observed: {
          verdict: verdict.verdict === 'request_changes' ? 'refuse' : 'pass',
          findings,
          ...(specimen.acceptance ? { criteria } : {}),
        },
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
 * Ce que la preuve d'un rejeu donne de l'enregistrement : la mesure de son flux, et l'évaluation des prédicats rejouée
 * sur ce qu'elle a lu et joué.
 */
export function recordFromEvidence(
  specimen: Specimen,
  evidence: Evidence,
  run: string,
  evidence_sha256: string,
): Replayed {
  const measure = measureSession(evidence.stream);
  const { exitCode, stopped, sources, commands, changed } = evidence;
  // Le rejeu ne vaut que pour le modèle qu'il nomme : une session que l'amont a servie, même en partie, par un autre
  // modèle n'a pas rejoué le spécimen sur celui-ci.
  const served = JSON.stringify(measure.models) === JSON.stringify([evidence.model]);
  const outcome = observe(
    specimen,
    { exitCode, stopped, ...measure, completed: served && measure.completed },
    (path) => sources[path] ?? undefined,
    { commands, changed },
  );
  return {
    specimen: evidence.specimen,
    model: evidence.model,
    binding: evidence.binding,
    state: 'replayed',
    replayedAt: evidence.replayedAt,
    run,
    evidence_sha256,
    ...outcome,
    costUsd: measure.costUsd,
    durationSeconds: measure.durationSeconds,
  };
}

/**
 * La vérification d'un rejeu par sa preuve : `true` si elle est sur cet hôte et redonne l'enregistrement, `false` si
 * elle n'y est pas ; un refus nommé si elle y est et ne le redonne pas. L'évaluation n'est comparée que pour un rejeu
 * lié aux empreintes actuelles : un spécimen changé depuis évalue autrement la même preuve.
 */
export function verifyEvidence(
  record: Replayed,
  specimen: Specimen,
  current: Binding,
  text: string | undefined,
): boolean {
  if (text === undefined) return false;
  const refuse = () =>
    new SpecimenRefusal(
      `SPECIMENS_EVIDENCE_MISMATCH ${record.specimen} ${record.model} ${record.replayedAt}`,
    );
  if (sha256(text) !== record.evidence_sha256) throw refuse();
  let evidence: Evidence;
  try {
    evidence = evidenceSchema().parse(JSON.parse(text));
  } catch {
    throw refuse();
  }
  const given = recordFromEvidence(specimen, evidence, record.run, record.evidence_sha256);
  const evaluated = moved(record.binding, current).length === 0;
  const compared = (value: Replayed) =>
    JSON.stringify([
      value.specimen,
      value.model,
      BINDING_FIELDS.map((field) => value.binding[field]),
      value.replayedAt,
      value.costUsd,
      value.durationSeconds,
    ]);
  if (compared(given) !== compared(record)) throw refuse();
  const observation = (value: Replayed) =>
    JSON.stringify([
      value.completed,
      value.observed.verdict,
      value.observed.findings,
      value.observed.criteria ?? null,
    ]);
  if (evaluated && observation(given) !== observation(record)) throw refuse();
  return true;
}

/**
 * Le worktree d'un spécimen : extrait à `base`, le changement appliqué sans commit ; `changes` liste les fichiers que
 * la session y a changés depuis ; `dispose` le retire. `id` nomme le spécimen.
 */
export interface SpecimenWorkspace {
  open(
    id: string,
    base: string,
    patch: string | undefined,
  ): { readonly root: string; readonly commit: string; changes(): string[]; dispose(): void };
}

export interface SpecimenDependencies {
  /** Les arguments après le nom du script. */
  readonly arguments: readonly string[];
  readonly readSpecimens: () => string;
  readonly readResults: () => string;
  readonly writeResults: (text: string) => void;
  /** L'identifiant du run admis ; lève hors d'un run admis. */
  readonly run: () => string;
  /** Les chemins de l'hôte qu'une preuve ne commite pas. */
  readonly hostPaths: () => HostPaths;
  /** Écrit la preuve d'un rejeu sous `specimens/evidence/`, en création seule. */
  readonly writeEvidence: (file: string, text: string) => void;
  /** La preuve commitée d'un rejeu, `undefined` si l'arbre ne la tient pas. */
  readonly readEvidence: (file: string) => string | undefined;
  /** Un fichier d'entrée, relatif au dossier `specimens/` ; lève s'il manque. */
  readonly readInput: (file: string) => string;
  /** Un fichier du lanceur, relatif à `packages/sandbox` ; lève s'il manque. */
  readonly readLauncher: (file: string) => string;
  /** L'épinglage de Claude Code que le dépôt enregistre ; lève s'il manque. */
  readonly claudeCodePin: () => string;
  readonly workspace: SpecimenWorkspace;
  /** La session d'un outil en lecture seule (revue, éclaireur), dans le worktree `root`, sur ces octets du lanceur. */
  readonly session: (root: string, launcher: Readonly<Record<string, string>>) => StepSession;
  /** Un contrôle sous le profil `checker`, dans le worktree `root`, sur ces octets du lanceur. */
  readonly check: (root: string, launcher: Readonly<Record<string, string>>) => StepCheck;
  /** Le reçu du spécimen de la construction, revalidé ; lève `SPECIMEN_ADMISSION_REQUIRED` ou `_MISMATCH`. */
  readonly admitSpecimen: (subject: SpecimenAdmissionSubject) => string;
  /** Le constructeur, dans le worktree `root`, sur les octets admis du lanceur. */
  readonly builder: (root: string, launcher: Readonly<Record<string, string>>) => Builder;
  /** La lecture des fichiers du worktree `root`, pour vérifier les citations et les fichiers construits. */
  readonly readSource: (root: string) => (path: string) => string | undefined;
  /** L'heure, en millisecondes : la durée d'un contrôle. */
  readonly now: () => number;
  readonly date: () => Date;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** Un fichier illisible, ou un programme qui échoue : l'issue 3. */
class Unreadable extends Error {}

/** Ce que la vérification des rejeux lit : les fichiers des spécimens, ceux du lanceur, et l'épinglage. */
export type SpecimenSources = Pick<
  SpecimenDependencies,
  'readSpecimens' | 'readResults' | 'readEvidence' | 'readInput' | 'readLauncher' | 'claudeCodePin'
>;

function loaded(deps: SpecimenSources) {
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
  let resultsSource: string;
  try {
    resultsSource = deps.readResults();
  } catch {
    throw new Unreadable('SPECIMENS_UNREADABLE results.jsonl');
  }
  let results: ResultsFile;
  try {
    results = parseResults(resultsSource);
  } catch {
    throw new SpecimenRefusal('SPECIMENS_REFUSED results.jsonl');
  }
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
  let pin: string | undefined;
  const claudeCode = () => {
    try {
      pin ??= deps.claudeCodePin();
      return pin;
    } catch {
      throw new Unreadable('SPECIMENS_UNREADABLE claude-code');
    }
  };
  const launcher = (specimen: Specimen) => {
    try {
      return launcherFilesOf(specimen, deps.readLauncher);
    } catch {
      throw new Unreadable(`SPECIMENS_UNREADABLE ${specimen.tool}`);
    }
  };
  const binding = (specimen: Specimen, files = launcher(specimen)) =>
    bindingOf(specimen, inputs(specimen), files, claudeCode());
  return { specimens, results, resultsSource, inputs, launcher, binding };
}

const line = (status: SpecimenStatus) =>
  `${status.state} ${status.specimen} ${status.model} (${status.detail})\n`;

/** Ce que la vérification établit : l'état de chaque spécimen pour chaque modèle, et ce dont il se calcule. */
export interface VerifiedSpecimens {
  readonly specimens: SpecimensFile;
  readonly statuses: readonly SpecimenStatus[];
  readonly binding: (specimen: Specimen) => Binding;
  readonly inputs: (specimen: Specimen) => SpecimenInputs;
}

/**
 * La vérification de `check`, sans rien écrire : chaque rejeu reconstruit de sa preuve, puis l'état de chaque spécimen
 * pour chaque modèle. Lève un `SpecimenRefusal` pour un fichier refusé, une ligne forgée ou une preuve qui ne redonne
 * pas son enregistrement, une autre erreur pour un fichier illisible. L'admission dérive sa preuve de ce résultat.
 * `absent` reçoit, dans l'ordre et avant tout refus qui suit, chaque rejeu dont la preuve manque à l'arbre :
 * `<spécimen> <modèle> (evidence/<fichier>)`.
 */
export function verifySpecimens(
  sources: SpecimenSources,
  absent: (missing: string) => void = () => undefined,
): VerifiedSpecimens {
  const { specimens, results, binding, inputs } = loaded(sources);
  validateRecords(specimens, results);
  const verified = new Set<SpecimenRecord>();
  const byId = new Map(specimens.specimens.map((specimen) => [specimen.id, specimen]));
  for (const record of results.records) {
    if (record.state !== 'replayed') continue;
    // Chaque enregistrement nomme un spécimen connu : `validateRecords` l'a établi.
    const specimen = byId.get(record.specimen)!;
    const file = evidenceFile(record.run, record.specimen, record.model);
    if (verifyEvidence(record, specimen, binding(specimen), sources.readEvidence(file))) verified.add(record);
    else absent(`${record.specimen} ${record.model} (evidence/${file})`);
  }
  const statuses = checkSpecimens(specimens, results, binding, (record) => verified.has(record));
  return { specimens, statuses, binding: (specimen) => binding(specimen), inputs };
}

function check(deps: SpecimenDependencies): number {
  const { statuses } = verifySpecimens(deps, (missing) => deps.stdout.write(`evidence-absent ${missing}\n`));
  for (const status of statuses) deps.stdout.write(line(status));
  return statuses.every(({ state }) => state === 'held') ? 0 : 1;
}

type Session = { exitCode: number; stopped: boolean; stream: string };

/** La construction du spécimen, après son reçu : le port Builder, dans le worktree, sur les octets admis du lanceur. */
async function playBuild(
  deps: SpecimenDependencies,
  specimen: Specimen,
  model: string,
  given: SpecimenInputs,
  launcher: Readonly<Record<string, string>>,
  root: string,
): Promise<Session> {
  const tool = parseTool(JSON.parse(launcher['code.json']!));
  const config = { model, effort: specimen.effort, limitSeconds: specimen.limitSeconds };
  const chunks: Buffer[] = [];
  const outcome = await deps.builder(root, launcher).build({
    config: config as Parameters<Builder['build']>[0]['config'],
    worktree: root,
    systemPrompt: launcher[tool.launcherPromptFile]!,
    // Le brief qu'une étape donne à la construction, sans éclaireur.
    brief: buildBrief(given.brief, []),
    maxBytes: tool.authProxy.policy.maxBodyBytes,
    onOutput: (chunk) => void chunks.push(Buffer.from(chunk)),
  });
  return { exitCode: outcome.exitCode, stopped: outcome.stopped, stream: Buffer.concat(chunks).toString() };
}

/** Une session en lecture seule : la revue ou l'éclaireur, avec le schéma de sa sortie. */
async function playSession(
  deps: SpecimenDependencies,
  specimen: Specimen,
  model: string,
  brief: string,
  launcher: Readonly<Record<string, string>>,
  root: string,
): Promise<Session> {
  const argv = ['-p', '--verbose', '--output-format', 'stream-json', '--model', model];
  argv.push('--effort', specimen.effort, '--json-schema', sessionSchema(specimen.tool, launcher));
  const chunks: Buffer[] = [];
  const { exitCode, stopped } = await deps.session(root, launcher)(
    specimen.tool,
    argv,
    brief,
    specimen.limitSeconds,
    (chunk) => void chunks.push(Buffer.from(chunk)),
  );
  return { exitCode, stopped, stream: Buffer.concat(chunks).toString() };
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

/** Ce que l'hôte joue dans le worktree, la session comprise : les contrôles d'une revue, les commandes d'une construction. */
async function playAll(
  deps: SpecimenDependencies,
  specimen: Specimen,
  model: string,
  given: SpecimenInputs,
  launcher: Readonly<Record<string, string>>,
  workspace: { readonly root: string; readonly commit: string; changes(): string[] },
): Promise<{ session: Session; checks: CheckReport[] } & Played> {
  const { root } = workspace;
  const checker = () => deps.check(root, launcher);
  if (specimen.tool === 'code.json') {
    const session = await playBuild(deps, specimen, model, given, launcher, root);
    const commands: Record<string, { exitCode: number | null; stopped: boolean }> = {};
    for (const { id, command, limitSeconds } of specimen.expected.commands ?? []) {
      const { exitCode, stopped } = await checker()(command, limitSeconds);
      commands[id] = { exitCode, stopped };
    }
    return { session, checks: [], commands, changed: workspace.changes() };
  }
  if (specimen.tool === 'fresh.json') {
    // Le brief qu'une étape donne à la session des entrées : le sien, suivi de la demande de l'hôte, liée au commit dont
    // le changement part.
    const brief = `${given.brief.trimEnd()}\n\n${renderFreshRequest(specimen.count, workspace.commit)}`;
    const session = await playSession(deps, specimen, model, brief, launcher, root);
    return { session, checks: [], commands: {}, changed: null };
  }
  const checks: CheckReport[] = [];
  const { acceptance, checks: configs } = reviewOf(specimen);
  for (const config of configs ?? []) checks.push(await runCheck(checker(), deps.now, config));
  // Les entrées qu'une étape donne : à la revue, son brief, ses critères et le bloc des contrôles ; à l'éclaireur, sa
  // question, que `reviewBrief` rend telle quelle sans critère ni contrôle.
  const brief = reviewBrief(given.brief, acceptance, checks);
  const session = await playSession(deps, specimen, model, brief, launcher, root);
  return { session, checks, commands: {}, changed: null };
}

async function replay(deps: SpecimenDependencies, id: string, model: string): Promise<number> {
  const { specimens, resultsSource, inputs, launcher: launcherOf, binding } = loaded(deps);
  const specimen = specimens.specimens.find((candidate) => candidate.id === id);
  if (specimen === undefined) throw new SpecimenRefusal(`SPECIMEN_UNKNOWN ${id}`);
  if (!specimen.models.includes(model)) throw new SpecimenRefusal(`SPECIMEN_MODEL_UNKNOWN ${model}`);
  const given = inputs(specimen);
  // Lus une fois : la session tourne sur leur copie figée, et l'empreinte du rejeu en est calculée.
  const launcher = launcherOf(specimen);
  const bound = binding(specimen, launcher);
  // Une session de construction ne démarre que sous un reçu : celui, étroit, de ce spécimen, avant tout worktree.
  if (specimen.tool === 'code.json')
    admitBuild(deps, { specimen: id, base: specimen.base, brief: given.brief, patch: given.patch, launcher });
  // Le run admis nomme la preuve : sans lui, aucun rejeu ne commence.
  let run: string;
  try {
    run = deps.run();
  } catch {
    throw new SpecimenRefusal('RUNTIME_ENTRY_REQUIRED');
  }
  let workspace: ReturnType<SpecimenWorkspace['open']>;
  try {
    workspace = deps.workspace.open(specimen.id, specimen.base, given.patch);
  } catch {
    throw new Unreadable('SPECIMEN_WORKSPACE_FAILED');
  }
  let played: Awaited<ReturnType<typeof playAll>>;
  const sources: Record<string, string | null> = {};
  try {
    played = await playAll(deps, specimen, model, given, launcher, workspace).catch(() => {
      throw new Unreadable('SPECIMEN_SESSION_FAILED');
    });
    // L'évaluation lit le worktree avant son retrait ; la preuve garde chaque lecture, pour la rejouer sans lui.
    const read = deps.readSource(workspace.root);
    const { exitCode, stopped, stream } = played.session;
    observe(
      specimen,
      { exitCode, stopped, ...measureSession(stream) },
      (path) => {
        const text = read(path);
        sources[path] = text ?? null;
        return text;
      },
      played,
    );
  } finally {
    workspace.dispose();
  }
  const raw: Evidence = {
    specimen: specimen.id,
    model,
    binding: bound,
    replayedAt: deps.date().toISOString(),
    exitCode: played.session.exitCode,
    stopped: played.session.stopped,
    stream: played.session.stream,
    sources,
    checks: played.checks.map((report) => ({ ...report, command: [...report.command] })),
    commands: played.commands,
    changed: played.changed === null ? null : [...played.changed],
  };
  // La preuve est commitée : les chemins de l'hôte y deviennent leur jeton, et une forme de secret ou une taille hors
  // de la borne l'arrêtent, avant toute écriture.
  const paths = deps.hostPaths();
  const evidence = rewriteStrings(raw, (text) => rewriteHostPaths(text, paths)) as Evidence;
  const text = JSON.stringify(evidence);
  const refused = evidenceRefusal(text);
  if (refused !== undefined) throw new SpecimenRefusal(refused);
  const file = evidenceFile(run, specimen.id, model);
  try {
    deps.writeEvidence(file, text);
  } catch {
    throw new Unreadable('SPECIMEN_EVIDENCE_FAILED');
  }
  const record = recordFromEvidence(specimen, evidence, run, sha256(text));
  const held = isHeld(record, expectedOutcome(specimen));
  // Une ligne de plus, aucune changée : le fichier est en ajout seul.
  deps.writeResults(resultsSource + JSON.stringify(record) + '\n');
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
function gitBytes(
  cwd: string,
  call: readonly string[],
  own: Readonly<Record<string, string>> = {},
  input?: string,
): Buffer {
  const result = spawnSync('git', [...closedGitOptions(), ...call], {
    cwd,
    env: machineIndependentGitEnvironment(own),
    input,
    timeout: 300_000,
    maxBuffer: 1 << 30,
  });
  if (result.status !== 0) throw new Error(`git ${call.join(' ')}`);
  return result.stdout;
}

const git = (...args: Parameters<typeof gitBytes>): string => gitBytes(...args).toString();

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
        // No background maintenance may race removal of this disposable object store.
        git(repo, ['config', '--local', 'maintenance.auto', 'false']);
        git(repo, ['add', '-A', '-f']);
        const identity = ['-c', 'user.name=architect-os', '-c', 'user.email=specimen@localhost'];
        git(repo, [...identity, 'commit', '-q', '-m', `specimen ${id} at ${base}`]);
        const root = join(repo, '.claude', 'worktrees', 'specimen');
        git(repo, ['worktree', 'add', '-q', '--detach', root, 'HEAD']);
        if (patch !== undefined) git(root, ['apply', '-'], {}, patch);
        // Ce que la session change ensuite : les chemins que git voit changés ou nouveaux, sans renommage.
        const changes = () =>
          git(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames'])
            .split('\0')
            .map((entry) => entry.slice(3));
        // Ce que le changement donné a déjà changé n'est pas de la session, ni l'entrée vide après le dernier NUL.
        const baseline = changes();
        return {
          root: realpathSync(root),
          commit: git(root, ['rev-parse', 'HEAD']).trim(),
          changes: () => changes().filter((file) => !baseline.includes(file)),
          dispose,
        };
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

/** L'épinglage de Claude Code que le dépôt enregistre : le paquet qui porte son binaire, au verrou des dépendances. */
export function claudeCodePinOf(lockText: string): string {
  const lock = JSON.parse(lockText) as {
    packages?: Record<string, { version?: string; integrity?: string }>;
  };
  const entry = lock.packages?.['node_modules/@anthropic-ai/claude-agent-sdk'];
  if (!entry?.version || !entry.integrity) throw new Error('claude-agent-sdk absent du verrou');
  return `@anthropic-ai/claude-agent-sdk@${entry.version} ${entry.integrity}`;
}

/** Une fonction sur une copie figée des octets du lanceur, retirée à sa fin. */
async function onFrozen<T>(
  launcher: Readonly<Record<string, string>>,
  worktree: string,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const frozen = freezeStepLauncher(launcher, worktree);
  try {
    return await run(frozen.dir);
  } finally {
    frozen.dispose();
  }
}

/**
 * Les fichiers que la vérification lit sous la racine du lanceur `root` (`packages/sandbox`) : `specimens/`, ses
 * entrées et ses preuves commitées, lues sans rien de l'hôte ; les fichiers du lanceur ; l'épinglage de Claude Code au
 * verrou du checkout.
 */
export function specimenSources(root = PKG): SpecimenSources {
  const folder = join(root, 'specimens');
  const evidence = join(folder, 'evidence');
  return {
    readSpecimens: () => readFileSync(join(folder, 'specimens.json'), 'utf8'),
    readResults: () => readFileSync(join(folder, 'results.jsonl'), 'utf8'),
    readEvidence: (file) => {
      const path = join(evidence, file);
      return existsSync(path) && lstatSync(path).isFile() ? readFileSync(path, 'utf8') : undefined;
    },
    readInput: (file) => readFileSync(join(folder, file), 'utf8'),
    readLauncher: (file) => readFileSync(join(root, file), 'utf8'),
    claudeCodePin: () =>
      claudeCodePinOf(String(readFileSync(join(resolve(root, '..', '..'), 'package-lock.json')))),
  };
}

/**
 * Les fichiers de `specimens/` que l'admission lit : ceux du commit `HEAD` du checkout du lanceur, pris dans son magasin
 * d'objets et jamais sur le disque. Une seule liste de l'arbre du commit (`ls-tree`), puis chaque blob par son
 * empreinte : rien de ce qui change sur le disque pendant l'admission, ni un fichier que git ne regarde plus
 * (`--assume-unchanged`, `--skip-worktree`), n'y entre. Seuls des fichiers ordinaires sont lus : un lien symbolique, un
 * sous-module ou un fichier de plus de 4 Mio (la borne d'une preuve, `EVIDENCE_MAX_BYTES`) lève, comme un texte qui
 * n'est pas de l'UTF-8 ou un dépôt absent. L'épinglage de Claude Code reste celui du verrou installé.
 */
export function committedSpecimenSources(root = PKG): Omit<SpecimenSources, 'readLauncher'> {
  const files = new Map<string, string>();
  // Une entrée par chemin : son mode, sa taille sans remplissage, son objet, une tabulation, son chemin. Un mode de
  // fichier ordinaire n'est porté que par un blob : un lien (120000) et un sous-module (160000) sont refusés par lui.
  const format = '--format=%(objectmode) %(objectsize) %(objectname)%x09%(path)';
  const listing = git(root, ['ls-tree', '-r', '-z', format, 'HEAD', '--', 'specimens']);
  for (const entry of listing.split('\0').filter((line) => line !== '')) {
    const tab = entry.indexOf('\t');
    const path = entry.slice(tab + 1);
    const [mode, size, object] = entry.slice(0, tab).split(' ');
    if (!(mode === '100644' || mode === '100755') || Number(size) > EVIDENCE_MAX_BYTES)
      throw new Error(`specimens: ${path} is not a file admission reads`);
    const bytes = gitBytes(root, ['cat-file', 'blob', object!]);
    files.set(path, new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  }
  const read = (path: string) => {
    const text = files.get(`specimens/${path}`);
    if (text === undefined) throw new Error(`specimens: ${path} is not committed`);
    return text;
  };
  return {
    readSpecimens: () => read('specimens.json'),
    readResults: () => read('results.jsonl'),
    readEvidence: (file) => files.get(`specimens/evidence/${file}`),
    readInput: read,
    claudeCodePin: specimenSources(root).claudeCodePin,
  };
}

/**
 * Les fichiers de `specimens/` sur le disque sont ceux du commit du checkout du lanceur : aucun changé, nouveau, ni
 * écarté par une règle d'exclusion. L'admission lit le commit (`committedSpecimenSources`) ; ce contrôle dit à
 * l'opérateur qu'il croit admettre autre chose que ce qui est commité. Faux hors d'un dépôt git, ou si git échoue.
 */
export function specimensCommitted(root = PKG): boolean {
  try {
    // Ce qui compte est un changement, un fichier écarté par une règle compris (`--ignored=matching`). Git n'entre dans
    // aucun dépôt imbriqué (`--ignore-submodules=all` sur la ligne de commande, comme chaque `status` de l'hôte, qu'un
    // `.gitmodules` de l'arbre ne change pas) : un sous-module enregistré est refusé par la lecture du commit, qui ne
    // lit que des fichiers ordinaires, et un dépôt imbriqué non suivi reste visible ici comme non suivi.
    const status = ['status', '--porcelain', '--ignored=matching', '--ignore-submodules=all'];
    return git(root, [...status, '--', 'specimens']) === '';
  } catch {
    return false;
  }
}

/**
 * Les dépendances réelles : les fichiers du lanceur, un worktree sous le run admis, chaque session et chaque contrôle
 * sous srt sur une copie figée des octets lus (`freezeStepLauncher`), comme une étape ; la preuve commitée sous
 * `specimens/evidence/`, lue sans rien de l'hôte, comme en CI. Un rejeu demande un run admis (`RUNTIME_ENTRY_REQUIRED`).
 */
export function specimenDependencies(proc: SpecimenProcess, root = PKG): SpecimenDependencies {
  const folder = join(root, 'specimens');
  const results = join(folder, 'results.jsonl');
  const checkout = resolve(root, '..', '..');
  const evidence = join(folder, 'evidence');
  return {
    ...specimenSources(root),
    arguments: proc.argv.slice(2),
    writeResults: (text) => writeFileSync(results, text),
    run: () => {
      if (!hasAdmittedRun(proc.env)) throw new Error('RUNTIME_ENTRY_REQUIRED');
      return basename(proc.env.ARCHITECT_OS_RUN_DIR!);
    },
    hostPaths: () => ({ root: proc.env.ARCHITECT_OS_RUNTIME_ROOT!, home: homedir() }),
    writeEvidence: (file, text) => {
      mkdirSync(evidence, { recursive: true });
      writeFileSync(join(evidence, file), text, { flag: 'wx' });
    },
    workspace: gitSpecimenWorkspace(checkout, proc.env),
    session: (cwd, launcher) => (tool, argv, brief, limitSeconds, onOutput) =>
      onFrozen(launcher, cwd, (dir) =>
        codeToolSession((name) => ({ ...processDependencies(proc, isatty, name, dir), cwd }))(
          tool,
          argv,
          brief,
          limitSeconds,
          onOutput,
        ),
      ),
    check: (cwd, launcher) => (command, limitSeconds) =>
      onFrozen(launcher, cwd, (dir) =>
        sandboxCheck(new SrtSandboxRunner(srtOptions(proc, {}, dir)), cwd)(command, limitSeconds),
      ),
    admitSpecimen: (subject) =>
      requireSpecimenAdmission(readStepAdmission(proc.env.ARCHITECT_OS_SPECIMEN_EVIDENCE, checkout), subject),
    builder: (cwd, launcher) => ({
      build: (request) =>
        onFrozen(launcher, cwd, (dir) =>
          new ClaudeBuilder(
            codeToolSession((tool) => ({ ...processDependencies(proc, isatty, tool, dir), cwd })),
          ).build(request),
        ),
    }),
    readSource: sourceReader,
    now: () => Date.now(),
    date: () => new Date(),
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}
