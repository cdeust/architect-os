// `npm run step -- <dossier>` : une étape de la boucle d'orchestration (docs/design/orchestration-fable-5-2.md, §4).
// Les éclaireurs (au plus `parallel` à la fois), dont l'hôte vérifie chaque citation en lisant le fichier ; la session de
// construction avec le brief et les faits vérifiés, puis les contrôles sans modèle (§13, O.3c), un à la fois, sous srt
// par le profil `checker`, puis les sessions de revue (au plus `parallel` à la fois), chacune sous srt par l'outil de
// code ; l'état de l'étape reste sous la racine admise, les flux dans le temporaire du run. À la fin, l'hôte publie
// `steps/<nom>/` et commite la passe sur la branche de travail du worktree (pass-commit.ts). Ni rejeu sur l'hôte, ni
// porte : ils restent à l'orchestrateur. `step.ts` ne fait que lui passer le processus.
import {
  appendFileSync,
  closeSync,
  constants,
  openSync,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { isatty } from 'node:tty';
import { z } from 'zod';
import {
  failureReporter,
  processDependencies,
  runCodeTool,
  srtOptions,
  timer,
  type CodeProcess,
  type CodeToolDependencies,
} from './code-tool.js';
import { PKG } from './package-root.js';
import { buildSbxStep } from './sbx-step.js';
import {
  buildOutcomeSchema,
  ClaudeBuilder,
  type Builder,
  type BuildOutcome,
  type StepSession,
  type ToolFile,
} from './builder.js';
import {
  measureSession,
  sessionCost,
  sessionMeasureSchema,
  totalCost,
  type SessionMeasure,
} from './measure.js';
import {
  once,
  passIdentity,
  pausing,
  renderCutBuild,
  StepPaused,
  type PassJournal,
  type PassJournals,
} from './paused-pass.js';
import { filePassJournals } from './pass-journal-file.js';
import { claimLine, claimsBlock, parseClaims, renderClaims, type GivenClaim } from './build-claims.js';
import {
  blocks,
  baseLines,
  claimsRefusal,
  criteriaRefusal,
  findingLevels,
  findingsReplays,
  replayRefusal,
  verdictPlaces,
  parseReviewVerdict,
  renderAcceptance,
  verdictJsonSchema,
  type FindingLevel,
} from './review-verdict.js';
import { parseRubric, renderRubric, rubricDimension, rubricFile, type Rubric } from './review-rubric.js';
import {
  readReviewPolicy,
  recordedReviewPolicy,
  renderReviewPolicy,
  ReviewPolicyRefusal,
  type ReviewPolicy,
} from './review-policy.js';
import { admittedTargetRefs, boundTargetSkills, gitDestinationTree } from './git-destination-tree.js';
import {
  recordedTargetSkills,
  renderTargetSkills,
  TargetSkillRefusal,
  type TargetSkills,
} from './target-skills.js';
import {
  ERROR_BASE_PATH,
  readErrorBase,
  renderErrors,
  selectEntries,
  type ErrorBase,
  type Phase,
} from './error-base.js';
import {
  factsJsonSchema,
  fullFacts,
  parseFacts,
  renderFacts,
  renderGivenFacts,
  verifyFacts,
  type Fact,
} from './scout-facts.js';
import {
  addFreshInputs,
  changedRunnerFiles,
  freshInputId,
  freshInputsMax,
  freshReasons,
  receiveFreshInputs,
  renderFreshOutcomes,
  renderFreshRequest,
  renderFreshScenario,
  runOutcome,
  validationOutcome,
  type FreshInputOutcome,
  type FreshInputs,
} from './fresh-inputs.js';
import { freshStage, type FreshStage } from './fresh-stage.js';
import { SrtSandboxRunner } from './srt-runner.js';
import type { SandboxRunner } from './port.js';
import {
  checkOutcomeSchema,
  checkReportSchema,
  outputTail,
  passed,
  renderChecks,
  type CheckOutcome,
  type CheckReport,
  type StepCheck,
} from './step-checks.js';
import { ranOutcome, tellParts, type Part } from './step-progress.js';
import { DEFAULT_SESSION_PROVIDER, parseStepFile, type StepFile } from './step-file.js';
import {
  observedTokens,
  buildRecord,
  cutSession,
  isStepName,
  sha256,
  stepRecordSchema,
  type RecordedSession,
  type RecordParts,
  type StepRecord,
} from './step-record.js';
import {
  admitPass,
  bringWorkBack,
  commitPass,
  PassRefusal,
  setWorkAside,
  type PassRepository,
} from './pass-commit.js';
import { gitPassRepository } from './pass-repository.js';
import { fileStepStore } from './step-store-file.js';
import {
  artifactFile,
  StepStoreError,
  type StepArtifactKind,
  type StepRecorder,
  type StepStore,
} from './step-store.js';
import {
  PLAN_DOCUMENT,
  REPORT_DOCUMENT,
  SPEC_DOCUMENT,
  STEP_ARTIFACT_MAX_BYTES,
} from '@architect-os/contracts';
import { findWrittenCredential } from './credential-shapes.js';
import { stepsFolder, type StepsFolder } from './steps-folder.js';
import { parseTool } from './tool.js';
import {
  freezeStepLauncher,
  parseStepAdmissionPayload,
  readStepAdmission,
  requireStepAdmission,
  type AdmittedTarget,
  type StepAdmissionSubject,
} from './step-admission.js';
import {
  fingerprintTree,
  fingerprintWork,
  writeTreeFingerprint,
  type TreeFingerprint,
} from './tree-fingerprint.js';
import { quoted } from './quoted.js';
import { resolveWorktree } from './worktree.js';
import { readPlanFormText } from './intent-source.js';
import type { KeptVerdict } from './review-report.js';
import { reportedRecord, reportInputs, type ReportReaders } from './step-report.js';
import { committedFiles } from './committed-source.js';
import type { CitedLine, CitedPlaces, CitedTrees, SourceFiles } from './cited-trees.js';
import { worktreeFiles } from './worktree-files.js';
import { admittedDemands } from './admitted-target.js';

export type { StepSession, ToolFile } from './builder.js';

export interface StepDependencies {
  /** Les arguments après le nom du script. */
  readonly folderArguments: readonly string[];
  /** Le contenu d'un fichier, `undefined` s'il manque. */
  readonly readFile: (path: string) => string | undefined;
  /** Le texte entier d'un fichier du worktree où l'étape tourne, `undefined` s'il n'en est pas un (fichier ordinaire dans ce worktree). */
  readonly readSource: (path: string) => string | undefined;
  /**
   * Les fichiers du worktree où l'étape tourne, tels qu'une citation les lit (`worktreeFiles`) : `file` donne le chemin,
   * relatif à la racine, tel que le système de fichiers le nomme (liens suivis, casse du disque).
   */
  readonly sourceFiles: SourceFiles;
  /** Les fichiers d'un commit du worktree, de même (`committedFiles`) ; lève si git ne peut pas lister ce commit. */
  readonly committedFiles: (commit: string) => SourceFiles;
  /** Le texte d'un fichier de configuration de l'exécuteur (`runnerFiles`), sans suivre aucun lien symbolique. */
  readonly readRunnerFile: (path: string) => string | undefined;
  /** Crée un fichier des flux bruts, qui ne sont pas de l'état de l'étape. */
  readonly writeFile: (path: string, content: string) => void;
  readonly appendFile: (path: string, content: Uint8Array) => void;
  /** L'état retenu de l'étape : tout ce qu'elle garde passe par lui (docs/design/orchestration-fable-5-2.md, §15, A). */
  readonly store: StepStore;
  /** Le répertoire des flux bruts d'une étape réservée dans `store`. */
  readonly streams: (name: string) => string;
  /** Le nom du run admis d'une étape réservée dans `store`, écrit dans `record.kept.run`. */
  readonly run: (name: string) => string;
  /** Le journal d'une passe réservée dans `store` : ce qu'elle a fini, pour la reprendre après une pause. */
  readonly journal: PassJournals;
  readonly session: StepSession;
  readonly builder: Builder;
  readonly check: StepCheck;
  /** L'heure, en millisecondes : la durée d'un contrôle est mesurée par l'étape. */
  readonly now: () => number;
  /** La date de départ de l'étape, pour `startedAt` de son enregistrement. */
  readonly date: () => Date;
  /** La racine du worktree où l'étape tourne ; lève si le répertoire de lancement n'est pas cette racine. */
  readonly root: () => string;
  /**
   * L'empreinte du worktree où l'étape tourne ; lève un message fixe si git échoue. En lecture seule par défaut ;
   * `writeObjects: true` écrit les objets dans le magasin du dépôt pour le commit de la passe.
   */
  readonly fingerprint: (writeObjects?: boolean) => TreeFingerprint;
  /** L'arbre du worktree sans `steps/`, en lecture seule (`fingerprintWork`) : le travail que la passe laisse. */
  readonly work: () => string;
  /** Le texte d'un fichier du lanceur, chemin relatif à `packages/sandbox` ; lève s'il manque. */
  readonly readLauncher: (file: string) => string;
  /** Le texte du formulaire du Plan et ce que la cible admise demande à la livraison, pour le rapport (journal, §287). */
  readonly planForm: ReportReaders['planForm'];
  readonly deliveryDemands: ReportReaders['deliveryDemands'];
  readonly admit: (subject: StepAdmissionSubject) => string;
  /**
   * La politique de revue du dépôt, lue dans le commit de la destination de la cible admise et jamais dans le worktree
   * (`review-policy.ts`) ; lève un `ReviewPolicyRefusal` nommé quand elle ne se lit pas. Appelée après `admit`.
   */
  readonly reviewPolicy: () => ReviewPolicy;
  /**
   * Les skills que la cible admise déclare, lues dans le commit de sa destination et jamais dans le worktree
   * (`target-skills.ts`, journal 222) ; `"none"` sans déclaration ; lève un `TargetSkillRefusal` ou un
   * `ReviewPolicyRefusal` (la description relue) nommé quand elles ne se lisent pas. Appelée après `admit`.
   */
  readonly targetSkills: () => TargetSkills;
  readonly dispose?: () => void;
  /** Le dossier `steps/` du worktree. */
  readonly steps: StepsFolder;
  /** La pose des scénarios des entrées inventées d'une étape, hors du worktree, le temps de les jouer. */
  readonly stage: (step: string) => FreshStage;
  /** Le dépôt du worktree, où l'hôte commite la passe. */
  readonly repository: PassRepository;
  readonly stdout: Writable;
  readonly stderr: Writable;
  /** Une ligne de l'avancement de l'étape (`step-progress.ts`), écrite dès qu'elle est connue. */
  readonly progress: (line: string) => void;
}

/** Le refus d'une étape avant toute session. */
class Refusal extends Error {}

export const SESSION_ARGUMENTS = ['-p', '--verbose', '--output-format', 'stream-json'];

const issues = (error: z.ZodError): string =>
  error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');

/**
 * Un fichier JSON gardé pour l'opérateur : ce qu'un modèle a écrit ou une commande imprimé y passe par `quoted`, le
 * relais unique (journal §285), donc aucun caractère qu'une personne ne voit pas n'y reste brut.
 */
const json = (value: unknown): string => `${quoted(value, 2)}\n`;

/** Lit le dossier ; refuse avant toute session. */
function readStep(deps: StepDependencies): ReturnType<typeof readStepFolder> & { folder: string } {
  const [folder, ...others] = deps.folderArguments;
  if (folder === undefined || others.length > 0) throw new Refusal('un seul dossier est attendu');
  if (!isAbsolute(folder)) throw new Refusal(`le dossier doit être un chemin absolu : ${folder}`);
  return { folder, ...readStepFolder(deps.readFile, folder) };
}

/** Règle de routes commune au pré-vol, à l’admission et à l’entrée Step. */
export function requireStepReviewProvider(step: StepFile): void {
  if (
    (step.build.provider ?? DEFAULT_SESSION_PROVIDER) === 'anthropic' &&
    step.reviews.some(
      (r) => r.name === 'correctness' || r.name === 'justesse' || r.dimension === 'correctness',
    )
  )
    throw new Refusal('STEP_CORRECTNESS_PROVIDER');
}

/**
 * Le dossier d'une étape tel que Step le lit avant toute session : `step.json` validé, le refus
 * `STEP_CORRECTNESS_PROVIDER`, un brief et une question par éclaireur, non vides, et les deux documents qu'un Plan y
 * met pour une personne (`spec.md`, `plan.md`, journal §282), lus s'ils sont là : le reçu dit s'ils doivent l'être.
 * `inputs` est le dossier entier, celui que l'hôte hache, admet et publie. Lève une erreur dont le message dit le refus.
 * L'émetteur du reçu d'admission l'applique tel quel : il n'atteste pas un dossier que Step refuserait.
 */
export function readStepFolder(
  readFile: StepDependencies['readFile'],
  folder: string,
): { step: StepFile; raw: string; brief: string; questions: string[]; inputs: Record<string, string> } {
  const raw = readFile(join(folder, 'step.json'));
  if (raw === undefined) throw new Refusal(`step.json introuvable dans ${folder}`);
  let step: StepFile;
  try {
    step = parseStepFile(JSON.parse(raw));
  } catch (error) {
    throw new Refusal(
      error instanceof z.ZodError ? `step.json refusé : ${issues(error)}` : "step.json n'est pas du JSON",
    );
  }
  requireStepReviewProvider(step);
  const brief = readFile(join(folder, 'brief.md'));
  if (brief === undefined || brief.trim() === '') throw new Refusal('brief.md absent ou vide');
  // La question d'un éclaireur est son fichier ; il en faut un, non vide, avant toute session.
  const questions = step.scouts.map((scout) => {
    const file = `scout.${scout.name}.md`;
    const question = readFile(join(folder, file));
    if (question === undefined || question.trim() === '') throw new Refusal(`${file} absent ou vide`);
    return question;
  });
  const documents = [SPEC_DOCUMENT, PLAN_DOCUMENT].flatMap((file): [string, string][] => {
    const text = readFile(join(folder, file));
    return text === undefined ? [] : [[file, text]];
  });
  const inputs: Record<string, string> = {
    'brief.md': brief,
    'step.json': raw,
    ...Object.fromEntries(
      step.scouts.map(({ name }, index) => [`scout.${name}.md`, questions[index] as string]),
    ),
    ...Object.fromEntries(documents),
  };
  // Un texte de l'étape qui porte une forme de secret est refusé avant toute session : aucune ne sera payée pour une
  // étape que le port refuserait de garder (docs/design/orchestration-fable-5-2.md, §15, A).
  for (const [file, text] of Object.entries(inputs)) {
    const shape = findWrittenCredential(text);
    if (shape !== undefined) throw new Refusal(`STEP_INPUT_CREDENTIAL: ${file} contient la forme ${shape}`);
  }
  return { step, raw, brief, questions, inputs };
}

type PlayedSession = Awaited<ReturnType<StepSession>> & { measure: SessionMeasure };

/** Le fichier du lanceur qui porte le schéma de la sortie des entrées inventées, passé tel qu'admis à `--json-schema`. */
function freshSchemaFile(): string {
  return 'prompts/fresh-inputs.schema.json';
}

/** Où une étape écrit : son état par le port, ses flux bruts dans leur répertoire, ce qu'elle a fini dans son journal. */
interface StepOutputs {
  state: StepRecorder;
  streams: string;
  journal: PassJournal;
  /** Les sessions que les pauses de la passe ont coupées, celles d'avant la reprise d'abord. */
  cut: StepRecord['sessions'];
  /**
   * Ce que la prochaine session ou le prochain contrôle va lire, et que son résultat gardé nomme : rien avant la
   * construction, où c'est l'arbre de départ, déjà dans l'identité de la passe ; après elle, le lancement qui l'a jouée
   * et l'arbre du worktree. Un résultat d'un autre arbre, ou d'une autre construction, n'est jamais repris.
   */
  judged: () => readonly string[];
  /** Joue une partie de l'étape en disant quand elle démarre et finit. */
  part: Part;
}

/** Joue une session ; celle qu'une pause coupe est comptée, et la pause continue d'arrêter la passe. */
async function counted<Outcome>(
  outputs: StepOutputs,
  session: Pick<RecordedSession, 'role' | 'config' | 'provider' | 'name'>,
  run: () => Promise<Outcome>,
): Promise<Outcome> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof StepPaused && error.session !== undefined)
      outputs.cut.push(
        cutSession(
          { ...session, ...recorded(session.role, session.config, error.session, session.name) },
          error.code,
        ),
      );
    throw error;
  }
}

/**
 * Garde un artefact par le port. Un artefact que le port refuse (taille, forme de secret, schéma) n'est pas perdu : son
 * texte est écrit, tel quel, dans un fichier privé des flux bruts du run, `<fichier>.refused`, puis le refus remonte et
 * l'étape s'arrête en 2 sans rien publier. Une erreur du système de fichiers n'est pas un refus du port : elle remonte
 * seule.
 */
function retain(
  deps: StepDependencies,
  outputs: StepOutputs,
  kind: StepArtifactKind,
  name: string | undefined,
  text: string,
): void {
  try {
    outputs.state.record(kind, name, text);
  } catch (error) {
    if (error instanceof StepStoreError)
      deps.writeFile(join(outputs.streams, `${artifactFile(kind, name)}.refused`), text);
    throw error;
  }
}

/** Le résultat structuré ne peut servir qu'après la réussite du processus et du flux. */
function sessionSucceeded(session: PlayedSession): boolean {
  return passed(session) && session.measure.completed;
}

/** Ce que les sessions d'un même travail ont coûté, inconnu si l'une l'est. */
const sessionsCost = (sessions: readonly PlayedSession[]) => ({
  costUsd: totalCost(sessions.map(({ measure }) => sessionCost(measure))),
  costByModel: sumByModel(sessions.map(({ measure }) => measure.costByModel)),
});

/** Une session jouée, et le temps qu'elle a pris à l'étape, en secondes. */
interface PlayedPage extends PlayedSession {
  seconds: number;
}

const playedPageSchema = (): z.ZodType<PlayedPage> =>
  z.strictObject({
    exitCode: z.number(),
    stopped: z.boolean(),
    seconds: z.number(),
    measure: sessionMeasureSchema(),
  });

/**
 * Joue une session et garde son flux brut, ou rend celle qu'un lancement d'avant une pause a finie. `page` est son rang quand l'hôte en ouvre plusieurs pour un même travail
 * (`scout`, `inventedInputs`) : la première écrit `<rôle>.stream.jsonl`, la deuxième `<rôle>.2.stream.jsonl`.
 */
async function play(
  deps: StepDependencies,
  outputs: StepOutputs,
  session: { role: 'scout' | 'review'; name: string } | { role: 'fresh'; name?: undefined },
  tool: ToolFile,
  config: StepSessionConfig,
  extra: readonly string[],
  brief: string,
  start: () => void,
  page = 1,
): Promise<PlayedPage> {
  const prefix = session.name === undefined ? session.role : `${session.role}.${session.name}`;
  const effect = `${prefix}${page === 1 ? '' : `.${page}`}`;
  const argv = [...SESSION_ARGUMENTS, '--model', config.model, '--effort', config.effort, ...extra];
  const given = [outputs.judged(), tool, argv, brief];
  return once(outputs.journal, effect, given, playedPageSchema, async () => {
    start();
    const streamFile = join(outputs.streams, `${effect}.stream.jsonl`);
    deps.writeFile(streamFile, '');
    const chunks: Buffer[] = [];
    const before = deps.now();
    const { exitCode, stopped } = await counted(outputs, { ...session, config }, () =>
      deps.session(tool, argv, brief, config.limitSeconds, (chunk) => {
        chunks.push(Buffer.from(chunk));
        deps.appendFile(streamFile, chunk);
      }),
    );
    const seconds = (deps.now() - before) / 1000;
    return { exitCode, stopped, seconds, measure: measureSession(Buffer.concat(chunks).toString()) };
  });
}

/** Une construction finie, et le lancement de la passe qui l'a jouée : ce qui suit ne vaut que pour elle. */
const playedBuildSchema = (): z.ZodType<{ build: BuildOutcome; run: string }> =>
  z.strictObject({ build: buildOutcomeSchema(), run: z.string() });

/** Ce que `<rôle>.measure` garde d'une session : ses mesures et son issue vue par le lanceur, jamais ce qu'elle a écrit. */
function keptMeasure({ measure, exitCode, stopped }: PlayedPage): Record<string, unknown> {
  const { report: _report, structuredOutput: _structured, ...measured } = measure;
  return { ...measured, costUsd: sessionCost(measure), exitCode, stopped };
}

/** Garde la mesure des sessions d'un même travail : celle de la session s'il y en a une, sinon `pages`, dans l'ordre. */
function retainMeasure(
  deps: StepDependencies,
  outputs: StepOutputs,
  kind: 'scout.measure' | 'fresh.measure' | 'review.measure',
  name: string | undefined,
  pages: readonly PlayedPage[],
): void {
  const kept = pages.map(keptMeasure);
  retain(deps, outputs, kind, name, json(kept.length === 1 ? kept[0] : { pages: kept }));
}

/**
 * Ce qu'une revue reçoit : le brief, puis les critères d'acceptation que son verdict couvre, puis le bloc des contrôles
 * joués, puis, pour une étape, la politique de revue du dépôt lue à sa destination. Une étape et le rejeu d'un spécimen
 * le composent par cette seule fonction ; un spécimen a son propre dépôt, sans destination, et ne donne pas de politique.
 */
export function reviewBrief(
  brief: string,
  acceptance: readonly string[] | undefined,
  played: readonly CheckReport[],
  claims?: readonly GivenClaim[],
  fresh?: Parameters<typeof renderFreshOutcomes>[0],
  errors?: string,
  policy?: ReviewPolicy,
): string {
  return withBlocks(brief, [
    errors,
    acceptance ? renderAcceptance(acceptance) : undefined,
    claims && claims.length > 0 ? renderClaims(claims) : undefined,
    played.length > 0 ? renderChecks(played, outputBound()) : undefined,
    fresh === undefined ? undefined : renderFreshOutcomes(fresh),
    policy === undefined ? undefined : renderReviewPolicy(policy),
  ]);
}

/** La borne, en octets, de la sortie gardée d'un contrôle ; celle de `outputTail` et celle que le bloc des revues annonce. */
const outputBound = () => 4000;

type CheckConfig = StepFile['checks'][number];

/**
 * Un contrôle : joué, sa durée mesurée en secondes entières, son résultat gardé par le port (`check` pour un contrôle
 * de l'étape, `fresh.validate` ou `fresh` pour une entrée inventée). `fresh` est une entrée inventée : le dossier que le
 * profil `checker` ouvre en lecture par `${inputs}`, sa pose, et le texte de son scénario ; sans elle, la variable vaut
 * le worktree. Un contrôle qu'un lancement d'avant une pause a joué n'est pas rejoué sur le même arbre (`judged`) ; le
 * texte du scénario tient lieu de son chemin, qui change avec la pose.
 */
async function playCheck(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: CheckConfig,
  start: () => void,
  kind: 'check' | 'fresh' | 'fresh.validate' = 'check',
  fresh?: { readonly folder: string; readonly command: readonly string[]; readonly text: string },
): Promise<CheckReport> {
  const asked = fresh === undefined ? [config.command] : [fresh.command, fresh.text];
  const given = [outputs.judged(), ...asked];
  const report = await once(outputs.journal, `${kind}.${config.name}`, given, checkReportSchema, () => {
    start();
    return runCheck(deps.check, deps.now, config, fresh?.folder);
  });
  const { command, exitCode, stopped, durationSeconds, cut, output } = report;
  retain(
    deps,
    outputs,
    kind,
    config.name,
    json({ command, exitCode, stopped, durationSeconds, cut, output }),
  );
  return report;
}

/**
 * Un contrôle joué, sa durée mesurée en secondes entières : ce qu'une étape et le rejeu d'un spécimen en gardent, et
 * ce que le bloc des revues rend (`renderChecks`).
 */
export async function runCheck(
  check: StepCheck,
  now: () => number,
  config: CheckConfig,
  inputs?: string,
): Promise<CheckReport> {
  const before = now();
  const { exitCode, stopped, cut, output } = await check(config.command, config.limitSeconds, inputs);
  const durationSeconds = Math.round((now() - before) / 1000);
  return { name: config.name, command: config.command, exitCode, stopped, durationSeconds, cut, output };
}

type StepSessionConfig = Pick<StepFile['build'], 'model' | 'effort' | 'limitSeconds'>;
type ReviewConfig = StepFile['reviews'][number];
type ScoutConfig = StepFile['scouts'][number];

interface ReviewOutcome extends PlayedSession {
  config: ReviewConfig;
  verdict: Awaited<ReturnType<typeof verdictOf>>;
}

/** Le rejeu d'un scénario cité : l'argv de `target` (`fichier:ligne`), et ce que cet argv, joué, a rendu. */
interface Replayer {
  readonly command: (target: string) => readonly string[];
  readonly play: (command: readonly string[]) => Promise<CheckOutcome>;
}

/**
 * Ce qui juge le verdict d'une revue : les critères de l'étape, les écarts déclarés par la construction, la lecture du
 * worktree et celle du commit de départ de la passe, le nombre de scénarios que l'hôte rejoue par revue, et le rejeu d'un
 * scénario cité (`undefined` quand l'étape ne nomme pas de lanceur).
 */
interface VerdictContext {
  readonly acceptance: readonly string[];
  readonly claims: readonly string[];
  /** Le worktree que la construction a laissé, et le commit de départ de la passe. */
  readonly trees: CitedTrees;
  readonly cap: number;
  readonly replay: Replayer | undefined;
}

/**
 * Une revue : sa session, puis son verdict écrit dans son fichier. Une revue qui a une grille la reçoit à la fin du
 * brief commun, gardé dans `review.<nom>.brief.md`, et ne peut rendre que les niveaux qu'elle admet.
 */
async function review(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: ReviewConfig,
  common: string,
  rubric: Rubric | undefined,
  context: VerdictContext,
  start: () => void,
): Promise<ReviewOutcome> {
  const brief = rubric === undefined ? common : `${common.trimEnd()}\n\n${renderRubric(rubric)}`;
  if (rubric !== undefined) retain(deps, outputs, 'review.dimension', config.name, brief);
  const session = await play(
    deps,
    outputs,
    { role: 'review', name: config.name },
    'review.json',
    config,
    ['--json-schema', verdictJsonSchema()],
    brief,
    start,
  );
  retainMeasure(deps, outputs, 'review.measure', config.name, [session]);
  const recordedReplays: {
    finding: number;
    command: readonly string[];
    exitCode: number | null;
    stopped: boolean;
    cut: boolean;
    output: string;
  }[] = [];
  const verdict = sessionSucceeded(session)
    ? await verdictOf(session.measure.structuredOutput, {
        ...context,
        levels: rubric?.levels ?? findingLevels(),
        replay:
          context.replay &&
          (async (finding, target) => {
            const command = context.replay!.command(target);
            const effect = `review.${config.name}.replay.${finding}`;
            const given = [outputs.judged(), command];
            const outcome = await once(outputs.journal, effect, given, checkOutcomeSchema, () => {
              start();
              return context.replay!.play(command);
            });
            const { exitCode, stopped, cut, output } = outcome;
            recordedReplays.push({ finding, command, exitCode, stopped, cut, output });
            return outcome;
          }),
      })
    : invalid('la session n’a pas abouti');
  if (recordedReplays.length > 0) retain(deps, outputs, 'review.replay', config.name, json(recordedReplays));
  retain(deps, outputs, 'review.verdict', config.name, json(verdict.file));
  return { config, verdict, ...session };
}

/**
 * Les sessions d'une phase, au plus `parallel` en même temps, démarrées dans l'ordre du fichier dès qu'une place se
 * libère. Toutes sont attendues, quoi qu'il arrive aux autres ; l'échec rendu est celui de la première en échec, dans
 * l'ordre du fichier.
 */
async function playBounded<Config, Outcome>(
  configs: readonly Config[],
  parallel: number,
  session: (config: Config, index: number) => Promise<Outcome>,
): Promise<Outcome[]> {
  // Les places prises : chacune se libère quand sa session a fini, qu'elle ait abouti ou non.
  const places = new Set<Promise<unknown>>();
  const started: Promise<PromiseSettledResult<Outcome>>[] = [];
  for (const [index, config] of configs.entries()) {
    if (places.size >= parallel) await Promise.race(places);
    const ended = Promise.allSettled([session(config, index)]).then(
      ([outcome]) => outcome as PromiseSettledResult<Outcome>,
    );
    const place: Promise<unknown> = ended.then(() => places.delete(place));
    places.add(place);
    started.push(ended);
  }
  return (await Promise.all(started)).map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}

type FreshConfig = NonNullable<StepFile['freshInputs']>;

interface FreshOutcome {
  config: FreshConfig;
  /** Les sessions qui ont inventé les entrées, dans l'ordre ; aucune quand la configuration de l'exécuteur avait changé. */
  sessions: readonly PlayedSession[];
  /** Un fichier de `runnerFiles` n'était plus celui du départ : ni session ni entrée. */
  runnerChanged: boolean;
  /** La sortie de chaque session a passé le schéma et les vérifications de l'hôte. */
  received: boolean;
  /** Chaque entrée jouée, dans l'ordre des sorties. */
  played: PlayedInput[];
}

/**
 * Une entrée jouée : l'identifiant que l'hôte lui a donné, son issue, la durée du validateur et de l'exécuteur ensemble,
 * et, pour le brief des revues seulement, son titre et le comportement attendu, textes de la session.
 */
interface PlayedInput {
  id: string;
  outcome: FreshInputOutcome;
  durationSeconds: number;
  title: string;
  expected: string;
}

/** Les raisons de la phase (`freshReasons`) : vides quand elle passe. */
function reasonsOf({ runnerChanged, received, played }: FreshOutcome) {
  return freshReasons({ runnerChanged, received, outcomes: played.map(({ outcome }) => outcome) });
}

/**
 * Les entrées que les sessions neuves inventent, ou pourquoi l'hôte les refuse toutes. Une session en rend au plus une
 * page (`freshInputsMax`) : l'hôte en ouvre une autre, qui reçoit celles d'avant, tant que la dernière a rendu tout ce
 * qu'il lui demandait et qu'il en manque. Ce qui manque est un entier que l'hôte tient et que chaque session de plus
 * fait décroître d'au moins un : une session qui n'apporte aucune entrée nouvelle est la dernière.
 */
async function inventedInputs(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: FreshConfig,
  brief: string,
  commit: string,
  schema: string,
  start: () => void,
): Promise<{ sessions: PlayedPage[]; received: FreshInputs | string }> {
  const sessions: PlayedPage[] = [];
  let received: FreshInputs = { inputs: [], open: [] };
  for (;;) {
    const asked = Math.min(freshInputsMax(), config.count - received.inputs.length);
    const request = `${brief.trimEnd()}\n\n${renderFreshRequest(asked, commit, received.inputs)}`;
    if (sessions.length === 0) retain(deps, outputs, 'fresh.brief', undefined, request);
    const session = await play(
      deps,
      outputs,
      { role: 'fresh' },
      'fresh.json',
      config,
      ['--json-schema', JSON.stringify(JSON.parse(schema))],
      request,
      start,
      sessions.length + 1,
    );
    sessions.push(session);
    const page = sessionSucceeded(session)
      ? receiveFreshInputs(
          session.measure.structuredOutput,
          asked,
          (path) => deps.sourceFiles.file(path) !== undefined,
        )
      : 'la session n’a pas abouti';
    if (typeof page === 'string') return { sessions, received: page };
    const before = received.inputs.length;
    received = addFreshInputs(received, page);
    const full = page.inputs.length === asked;
    if (!full || received.inputs.length === before || received.inputs.length === config.count)
      return { sessions, received };
  }
}

/**
 * Les entrées inventées (§4). D'abord, les fichiers de configuration de l'exécuteur (`runnerFiles`) sont relus et
 * comparés au texte lu au départ de l'étape : si la construction en a changé un, rien n'est joué, pas même la session.
 * Sinon des sessions neuves, sous le profil en lecture seule, reçoivent le brief de l'étape suivi de la demande de l'hôte
 * et rendent leurs entrées (`inventedInputs`) ; l'hôte écrit le scénario de chacune dans son gabarit, les pose
 * hors du worktree (`FreshStage`) et joue chacune, toutes, sous le profil `checker` qui lit la pose par sa variable
 * `${inputs}` : le validateur s'il y en a un, puis l'exécuteur si le validateur l'a acceptée, chacun par son argv fixe
 * suivi du chemin absolu du scénario. La pose est retirée quoi qu'il arrive. Une sortie refusée ne fait jouer aucune
 * entrée.
 */
async function freshInputs(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: FreshConfig,
  step: string,
  brief: string,
  commit: string,
  schema: string,
  frozen: Readonly<Record<string, string>>,
): Promise<FreshOutcome> {
  const changed = changedRunnerFiles(frozen, deps.readRunnerFile);
  if (changed.length > 0) {
    retain(deps, outputs, 'fresh.runner', undefined, json({ changed }));
    return { config, sessions: [], runnerChanged: true, received: false, played: [] };
  }
  const { sessions, received } = await outputs.part(
    'fresh inputs',
    (start) => inventedInputs(deps, outputs, config, brief, commit, schema, start),
    (invented) => (typeof invented.received === 'string' ? 'refused' : 'done'),
  );
  retainMeasure(deps, outputs, 'fresh.measure', undefined, sessions);
  if (typeof received === 'string') {
    retain(deps, outputs, 'fresh.inputs', undefined, json({ invalid: received }));
    return { config, sessions, runnerChanged: false, received: false, played: [] };
  }
  retain(deps, outputs, 'fresh.inputs', undefined, json(received));
  const scenarios = received.inputs.map(({ input }, index) => {
    const id = freshInputId(index);
    const text = renderFreshScenario(step, id, input);
    retain(deps, outputs, 'fresh.feature', id, text);
    return [`${id}.feature`, text] as const;
  });
  const stage = deps.stage(step);
  const played: PlayedInput[] = [];
  try {
    const paths = stage.write(Object.fromEntries(scenarios));
    for (const [index, path] of paths.entries()) {
      const id = freshInputId(index);
      const posed = (command: readonly string[]) => ({
        folder: stage.folder,
        command,
        text: scenarios[index]![1],
      });
      const command = ({ command, limitSeconds }: { command: readonly string[]; limitSeconds: number }) => ({
        name: id,
        command: [...command, path],
        limitSeconds,
      });
      const { input, expected } = received.inputs[index]!;
      played.push(
        await outputs.part(
          `fresh input ${id}`,
          async (start) => {
            // Le validateur d'abord, s'il y en a un : une entrée qu'il ne laisse pas passer n'est pas jouée.
            const check = (kind: 'fresh' | 'fresh.validate', config: Parameters<typeof command>[0]) =>
              playCheck(deps, outputs, command(config), start, kind, posed(config.command));
            const validation =
              config.validate === undefined ? undefined : await check('fresh.validate', config.validate);
            const refused = validation === undefined ? undefined : validationOutcome(validation);
            const run = refused === undefined ? await check('fresh', config.runner) : undefined;
            return {
              id,
              outcome: run === undefined ? refused! : runOutcome(run),
              durationSeconds: (validation?.durationSeconds ?? 0) + (run?.durationSeconds ?? 0),
              title: input.title,
              expected,
            };
          },
          ({ outcome }) => outcome,
        ),
      );
    }
  } finally {
    stage.remove();
  }
  return { config, sessions, runnerChanged: false, received: true, played };
}

interface ScoutOutcome {
  config: ScoutConfig;
  /** Les sessions de l'éclaireur, dans l'ordre : une par page de faits. */
  sessions: readonly PlayedSession[];
  /** Chaque session a abouti et son processus s'est terminé normalement avec le code 0. */
  completed: boolean;
  verified: Fact[];
  rejected: number;
  open: number;
  /** Pourquoi la dernière session n'a pas fini la réponse : il peut manquer des faits. */
  incomplete?: string;
}

/** Une page de faits qu'une session a rendue, ou pourquoi l'hôte n'en reçoit aucun. */
function factsOf(session: PlayedSession): ReturnType<typeof parseFacts> | string {
  if (!sessionSucceeded(session)) return 'la session n’a pas abouti';
  const { structuredOutput } = session.measure;
  return structuredOutput === undefined
    ? 'la session n’a donné aucune sortie structurée'
    : factsSchemaResult(structuredOutput);
}

/**
 * Un éclaireur : ses faits, que l'hôte vérifie en lisant les fichiers. Une session rend au plus une page de faits
 * (`fullFacts`) : tant qu'elle est pleine, l'hôte en ouvre une autre, qui reçoit la place de chaque fait déjà donné.
 * `limitSeconds` de `step.json` vaut pour l'éclaireur entier, quel que soit le nombre de ses sessions : chacune reçoit
 * ce que les autres en ont laissé, qu'une pause les sépare ou non, et une page qui n'ajoute aucun fait vérifié est la dernière. Une première session qui n'a pas abouti,
 * arrêtée à sa limite, sans sortie structurée ou à la sortie refusée par le schéma ne donne aucun fait ; une suivante
 * laisse ceux d'avant, et la réponse est dite incomplète.
 */
async function scout(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: ScoutConfig,
  question: string,
  start: () => void,
): Promise<ScoutOutcome> {
  let left = config.limitSeconds;
  const sessions: PlayedPage[] = [];
  const open: string[] = [];
  let checked: ReturnType<typeof verifyFacts> = { verified: [], rejected: [] };
  let incomplete: string | undefined;
  for (;;) {
    const { verified } = checked;
    const session = await play(
      deps,
      outputs,
      { role: 'scout', name: config.name },
      'scout.json',
      { ...config, limitSeconds: Math.ceil(left) },
      ['--json-schema', factsJsonSchema()],
      withBlocks(question, [verified.length === 0 ? undefined : renderGivenFacts(verified)]),
      start,
      sessions.length + 1,
    );
    sessions.push(session);
    left -= session.seconds;
    const page = factsOf(session);
    if (typeof page === 'string') {
      incomplete = page;
      break;
    }
    const next = verifyFacts(page.facts, deps.sourceFiles, verified);
    checked = { verified: next.verified, rejected: [...checked.rejected, ...next.rejected] };
    open.push(...page.open);
    if (!fullFacts(page)) break;
    if (next.verified.length === verified.length)
      incomplete = 'une page pleine n’a ajouté aucun fait vérifié';
    else if (left <= 0) incomplete = 'la limite de l’éclaireur est atteinte';
    if (incomplete !== undefined) break;
  }
  retainMeasure(deps, outputs, 'scout.measure', config.name, sessions);
  const { verified, rejected } = checked;
  // Une seule session, sans page reçue : ce n'est pas une réponse à finir, c'est un éclaireur qui n'a rien rendu.
  const only = sessions.length === 1 ? factsOf(sessions[0]!) : undefined;
  const kept = typeof only === 'string' ? { invalid: only } : { verified, rejected, open, incomplete };
  retain(deps, outputs, 'scout.facts', config.name, json(kept));
  return {
    config,
    sessions,
    completed: sessions.every(sessionSucceeded),
    verified,
    rejected: rejected.length,
    open: open.length,
    ...(incomplete === undefined ? {} : { incomplete }),
  };
}

/** Les faits de la sortie structurée, ou ce que le schéma en refuse. */
function factsSchemaResult(output: unknown): ReturnType<typeof parseFacts> | string {
  try {
    return parseFacts(output);
  } catch (error) {
    return issues(error as z.ZodError);
  }
}

/**
 * Le verdict de la revue, ou ce qui l'invalide. Les critères, les revendications et les constats sont jugés d'abord,
 * sans processus ; puis les scénarios cités sont rejoués, l'un après l'autre, jusqu'au nombre que `step.json` admet, et le
 * premier qui n'a pas échoué invalide le verdict. Un constat dont le scénario n'est pas rejoué est gardé et bloque comme
 * les autres : l'hôte dit seulement combien il en a laissé (`unplayed`).
 */
async function verdictOf(
  output: unknown,
  context: Omit<VerdictContext, 'replay'> & {
    levels: readonly FindingLevel[];
    replay: ((finding: number, target: string) => Promise<CheckOutcome>) | undefined;
  },
): Promise<{
  file: KeptVerdict;
  verdict: 'accept' | 'request_changes' | 'invalid';
  blocks: boolean;
  findings: number;
  criteria: { id: string; status: 'met' | 'unmet' | 'not_established' }[];
  claims: { id: string; status: 'verified' | 'refuted' | 'not_checked' }[];
  levels?: Record<FindingLevel, number>;
  scenarios?: number;
  unplayed?: number;
  /** The lines it cites that the host found only at the commit the build started from (`baseLines`); none if refused. */
  base?: CitedLine[];
}> {
  if (output === undefined) return invalid('la session n’a donné aucune sortie structurée');
  let verdict: ReturnType<typeof parseReviewVerdict>;
  try {
    verdict = parseReviewVerdict(output);
  } catch (error) {
    return invalid(issues(error as z.ZodError));
  }
  // Un verdict qui ne rend pas exactement les critères de l'étape ou les écarts déclarés, ou qui cite une preuve absente, est invalide.
  const places: CitedPlaces = verdictPlaces(verdict, context.trees);
  const refused =
    criteriaRefusal(verdict, context.acceptance, places) ?? claimsRefusal(verdict, context.claims, places);
  if (refused !== undefined) return invalid(refused);
  const planned = findingsReplays(verdict, { levels: context.levels, places });
  if ('refused' in planned) return invalid(planned.refused);
  const played = planned.replays.slice(0, context.cap);
  for (const { finding, target } of played) {
    const outcome = await context.replay?.(finding, target);
    const why = replayRefusal(finding, outcome);
    if (why !== undefined) return invalid(why);
  }
  return {
    file: verdict,
    verdict: verdict.verdict,
    blocks: blocks(verdict),
    findings: verdict.findings.length,
    criteria: verdict.criteria.map(({ id, status }) => ({ id, status })),
    claims: verdict.claims.map(({ id, status }) => ({ id, status })),
    levels: Object.fromEntries(
      findingLevels().map((level) => [level, verdict.findings.filter((f) => f.level === level).length]),
    ) as Record<FindingLevel, number>,
    scenarios: played.length,
    unplayed: planned.replays.length - played.length,
    base: baseLines(verdict, places),
  };
}
// Une déclaration, et non une fonction fléchée au niveau du module : un mutant statique rejoue toute la suite.
function invalid(why: string) {
  return {
    file: { invalid: why },
    verdict: 'invalid' as const,
    blocks: true,
    findings: 0,
    criteria: [],
    claims: [],
  };
}

// Le résumé et l’enregistrement ne reprennent que les identifiants et statuts validés par verdictOf.
function reviewStatuses({ criteria, claims }: Awaited<ReturnType<typeof verdictOf>>) {
  return {
    ...(criteria.length > 0 ? { criteria } : {}),
    ...(claims.length > 0 ? { claims } : {}),
  };
}

/** Les écarts déclarés dans le rapport de la construction : aucun bloc, un bloc refusé, ou les revendications validées. */
type Claims =
  { state: 'absent' } | { state: 'invalid'; reason: string } | { state: 'valid'; claims: GivenClaim[] };

function claimsOf(report: string): Claims {
  const block = claimsBlock(report);
  if (block.state !== 'found') return block;
  try {
    return { state: 'valid', claims: parseClaims(block.raw) };
  } catch (error) {
    return { state: 'invalid', reason: issues(error as z.ZodError) };
  }
}

/**
 * La somme par modèle, les modèles dans l'ordre alphabétique ; les dollars sont additionnés tels quels. Une Map et non
 * un objet : un nom de modèle vient du flux d'une session, et `constructor` ou `__proto__` liraient une valeur héritée.
 */
function sumByModel(parts: readonly Record<string, number>[]): Record<string, number> {
  const total = new Map<string, number>();
  for (const part of parts) {
    for (const [model, cost] of Object.entries(part)) total.set(model, (total.get(model) ?? 0) + cost);
  }
  // Les clés viennent de la Map : chacune y a sa somme.
  return Object.fromEntries([...total.keys()].sort().map((model) => [model, total.get(model) as number]));
}

/** Un brief suivi de ses blocs, chacun après une ligne vide ; sans bloc, le brief tel quel. */
const withBlocks = (brief: string, blocks: readonly (string | undefined)[]): string => {
  const kept = blocks.filter((block) => block !== undefined);
  return kept.length === 0 ? brief : `${brief.trimEnd()}\n\n${kept.join('\n')}`;
};

/**
 * La base d'erreurs du worktree, lue une fois avant toute session : l'empreinte de l'arbre, prise juste avant, la lie à
 * l'admission. Absente ou refusée, l'étape se refuse : une base qu'on ne lit pas n'est pas une base vide.
 */
function readBase(deps: StepDependencies): { base: ErrorBase; text: string } {
  const text = deps.readSource(ERROR_BASE_PATH);
  if (text === undefined) throw new Refusal(`${ERROR_BASE_PATH} absent du worktree`);
  const base = readErrorBase(text);
  if (typeof base === 'string') throw new Refusal(`${ERROR_BASE_PATH} refusé : ${base}`);
  return { base, text };
}

/**
 * La politique de revue que les revues de l'étape recevront, lue avant toute session ; `undefined` pour une étape sans
 * revue, qui n'a aucun lecteur à qui la donner. Une politique qui ne se lit pas lève un `ReviewPolicyRefusal`, que
 * `runStep` rend comme tout refus d'avant session : son nom sur la sortie d'erreur, code 2.
 */
function readPolicy(deps: StepDependencies, step: StepFile): ReviewPolicy | undefined {
  return step.reviews.length === 0 ? undefined : deps.reviewPolicy();
}

/**
 * Le brief de la construction, les erreurs de sa phase, les skills de la cible lues à sa destination, puis les faits
 * vérifiés, avec les éclaireurs dont la réponse n'est pas finie, et, quand une pause a coupé une session de cette
 * construction (`cut`), que son travail est là. Sans skill, le brief est celui d'avant elles, octet pour octet (le rejeu d'un spécimen n'en donne pas).
 */
export const buildBrief = (
  brief: string,
  verified: readonly Fact[],
  errors?: string,
  skills: TargetSkills = 'none',
  incomplete: readonly string[] = [],
  cut = false,
): string =>
  withBlocks(brief, [
    errors,
    renderTargetSkills(skills),
    verified.length === 0 ? undefined : renderFacts(verified, incomplete),
    cut ? renderCutBuild() : undefined,
  ]);

/** Ce qu'une session laisse à l'enregistrement : ses mesures, et ni son rapport ni sa sortie. */
function recorded(
  role: RecordedSession['role'],
  config: RecordedSession['config'],
  { measure, exitCode, stopped }: Pick<PlayedSession, 'measure' | 'exitCode' | 'stopped'>,
  name?: string,
): RecordedSession {
  const { completed, durationSeconds, costByModel, tokensByModel } = measure;
  return {
    role,
    name,
    config,
    completed,
    exitCode,
    stopped,
    durationSeconds,
    costUsd: sessionCost(measure),
    costByModel,
    tokensByModel,
  };
}

/**
 * Les fichiers du lanceur dont l'étape dépend, par chemin relatif à `packages/sandbox` : le fichier de chaque outil
 * qu'elle emploie, avec le prompt et le profil qu'il nomme. Lus ici, avant toute session.
 */
export function launcherFiles(
  readLauncher: StepDependencies['readLauncher'],
  step: StepFile,
): Record<string, string> {
  const fresh = step.freshInputs?.enabled === true;
  const tools: ToolFile[] = [
    'code.json',
    ...(step.reviews.length > 0 ? (['review.json'] as const) : []),
    ...(step.scouts.length > 0 ? (['scout.json'] as const) : []),
    ...(fresh ? (['fresh.json'] as const) : []),
  ];
  const files = new Map<string, string>();
  for (const toolFile of tools) {
    const text = readLauncher(toolFile);
    files.set(toolFile, text);
    const tool = parseTool(JSON.parse(text));
    for (const file of [tool.launcherPromptFile, `profiles/${tool.profile}.json`]) {
      files.set(file, readLauncher(file));
    }
  }
  if (step.build.provider === 'openai') {
    for (const asset of ['sbx/isolation.json', 'sbx/codex-guest.py']) files.set(asset, readLauncher(asset));
  }
  // La grille de chaque dimension que les revues nomment (O.3d).
  for (const { dimension } of step.reviews) {
    const rubric = rubricDimension(dimension);
    if (rubric !== undefined) files.set(rubricFile(rubric), readLauncher(rubricFile(rubric)));
  }
  if (fresh) files.set(freshSchemaFile(), readLauncher(freshSchemaFile()));
  // Les contrôles, les rejeux et les entrées inventées tournent sous le profil `checker`, qu'aucun fichier d'outil ne nomme.
  const checker = 'profiles/checker.json';
  if (step.checks.length > 0 || step.replay !== undefined || fresh) files.set(checker, readLauncher(checker));
  return Object.fromEntries([...files.keys()].sort().map((file) => [file, files.get(file) as string]));
}

/**
 * La grille de chaque revue qui en a une, par nom de revue, lue dans les fichiers du lanceur que l'étape a pris ; une
 * grille que son schéma refuse, ou qui porte une autre dimension que son fichier, refuse l'étape avant toute session.
 */
function readRubrics(launcher: Readonly<Record<string, string>>, step: StepFile): Map<string, Rubric> {
  const rubrics = new Map<string, Rubric>();
  for (const { name, dimension } of step.reviews) {
    const rubric = rubricDimension(dimension);
    if (rubric === undefined) continue;
    try {
      rubrics.set(name, parseRubric(launcher[rubricFile(rubric)] as string, rubric));
    } catch {
      throw new Refusal(`STEP_RUBRIC_INVALID: ${rubricFile(rubric)}`);
    }
  }
  return rubrics;
}

/**
 * Le rejeu d'un scénario cité, sous le profil `checker` comme un contrôle : l'argv du lanceur de l'étape suivi du seul
 * `fichier:ligne`, que l'hôte a formé depuis le chemin nommé par le disque et un entier. Les rejeux de toutes les revues
 * passent un à un, comme les contrôles.
 */
function replayer(deps: StepDependencies, policy: NonNullable<StepFile['replay']>): Replayer {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    command: (target) => [...policy.command, target],
    play(command) {
      const run = queue.then(() => deps.check(command, policy.limitSeconds));
      queue = run.catch(() => undefined);
      return run;
    },
  };
}

/**
 * Le texte, lu dans le worktree au départ de l'étape, de chaque fichier de configuration de l'exécuteur des entrées
 * inventées (`runnerFiles`), par chemin ; vide quand l'étape n'en joue pas. Un fichier que l'hôte ne lit pas refuse
 * l'étape avant toute session.
 */
/**
 * La lecture du commit d'où la passe part, que l'empreinte a fixé, pour les lignes qu'une revue cite (journal, §287) :
 * son arbre est listé ici, avant toute session, pour qu'un échec de git ne coûte aucune session payée.
 */
function readStartingTree(deps: StepDependencies, commit: string): SourceFiles {
  try {
    return deps.committedFiles(commit);
  } catch (error) {
    // Ce que git a dit (`cause` de `hostGit`), sur une ligne de JSON où tout caractère invisible est échappé.
    const said = String((error as Error).cause);
    throw new Refusal(`STEP_START_COMMIT_UNREADABLE: ${quoted(said)}`);
  }
}

function frozenRunnerFiles(deps: StepDependencies, step: StepFile): Record<string, string> {
  const fresh = step.freshInputs;
  if (fresh?.enabled !== true) return {};
  return Object.fromEntries(
    fresh.runnerFiles.map((path) => {
      const text = deps.readRunnerFile(path);
      if (text === undefined)
        throw new Refusal(`freshInputs.runnerFiles : ${path} n'est pas un fichier du worktree`);
      return [path, text];
    }),
  );
}

const always =
  <Word>(word: Word) =>
  () =>
    word;

/** Une étape ; son code de sortie : 0, 1 (l'étape ne passe pas) ou 2 (refus, échec de l'outil). */
export async function runStep(deps: StepDependencies): Promise<number> {
  // Ce que la passe fait d'une pause, dès qu'elle a un journal où la garder.
  let wait = (_paused: StepPaused): Promise<void> => Promise.resolve();
  try {
    const { folder, step, raw, brief, questions, inputs } = readStep(deps);
    // Avant le nom de l'étape et avant toute session : une étape se lance de la racine de son worktree, ou se refuse.
    const worktree = deps.root();
    // `resolve` : le dossier `/x/demo/.` est le dossier `demo`.
    const name = basename(resolve(folder));
    if (!isStepName(name))
      throw new Refusal(`le nom de l'étape doit suivre ^[a-z][a-z0-9-]{0,31}$ : ${name}`);
    if (deps.steps.exists(name)) throw new Refusal(`l'étape ${name} a déjà un dossier dans steps/`);
    // Pris avant toute session, et les textes lus ici sont ceux que l'hôte publiera : jamais relus à la fin.
    const tree = deps.fingerprint();
    const workBefore = deps.work();
    // La branche que la passe avancera, et un départ propre : refusés avant toute session.
    const branch = admitPass(deps.repository, tree);
    const { base, text: baseText } = readBase(deps);
    // Stryker disable next-line ArrayDeclaration: équivalent: « Stryker was here » ne suit pas l'expression d'une étiquette, aucune entrée ne la porte.
    const tags = step.tags ?? [];
    const errors = (phase: Phase) => renderErrors(base, phase, tags);
    const shown = (phase: Phase) => selectEntries(base, phase, tags).map(({ id }) => id);
    const launcher = launcherFiles(deps.readLauncher, step);
    const rubrics = readRubrics(launcher, step);
    const now = deps.date();
    // Les fichiers de configuration de l'exécuteur des entrées inventées, lus avant toute session : la construction ne
    // pourra pas changer la façon dont elles sont jouées.
    const frozen = frozenRunnerFiles(deps, step);
    let admission_sha256: string;
    try {
      admission_sha256 = deps.admit({ name, worktree, tree, inputs, step, launcher });
    } catch (error) {
      // Un reçu de spécimen est refusé par son nom ; tout autre refus de l'admission reste STEP_ADMISSION_REQUIRED.
      const kind = error instanceof Error && error.message === 'STEP_ADMISSION_SPECIMEN_KIND';
      throw new Refusal(kind ? 'STEP_ADMISSION_SPECIMEN_KIND' : 'STEP_ADMISSION_REQUIRED');
    }
    // Après l'admission, qui lie la cible, et avant toute session : la barre des revues ne vient jamais d'un arbre que
    // la construction a écrit.
    const policy = readPolicy(deps, step);
    // Lues pour la construction, qu'il y ait des revues ou non ; jamais dans l'arbre que la construction écrira.
    const skills = deps.targetSkills();
    const reporting = reportInputs(deps);
    if (typeof reporting === 'string') throw new Refusal(reporting);
    const startingTree = readStartingTree(deps, tree.commit);
    const part = tellParts(deps.progress, deps.now);
    const state = await part(
      'reservation',
      async (start) => {
        start();
        deps.steps.prepare();
        return deps.store.reserve(name, { intake: folder, worktree });
      },
      always('done'),
    );
    const held = deps.repository.pausedWork(name);
    const journal = deps.journal(name, passIdentity({ step: name, start: tree, inputs, launcher }), held);
    const { earlier } = journal;
    // Le travail gardé pour une passe qui n'est plus celle-ci : ses entrées ou son départ ont changé, rien ne le reprendra.
    if (earlier === undefined && held !== undefined) deps.repository.keepPausedWork(name, undefined);
    const startedAt = earlier === undefined ? now : new Date(earlier.startedAt);
    const seconds = Math.floor(startedAt.getTime() / 1000);
    const cut = [...(earlier?.cut ?? [])];
    const outputs: StepOutputs = { state, streams: deps.streams(name), journal, cut, judged: () => [], part };
    // Le travail d'avant la pause, tant qu'il n'est pas revenu dans le worktree.
    let aside = earlier?.work;
    wait = ({ code }) =>
      part(
        'pause',
        async (start) => {
          start();
          const pass = { name, branch, start: tree, seconds };
          aside ??= setWorkAside(deps.repository, { ...pass, end: deps.fingerprint(true) });
          journal.pause({ code, startedAt: startedAt.toISOString(), work: aside, cut });
        },
        always('kept'),
      );
    const scoutOutcomes = await playBounded(step.scouts, step.parallel, (config, index) => {
      const question = withBlocks(questions[index] as string, [errors('scout')]);
      return part(
        `scout ${config.name}`,
        (start) => scout(deps, outputs, config, question, start),
        ({ sessions, completed }) => ranOutcome(sessions.at(-1)!, completed, 'done'),
      );
    });
    const scouts = Object.fromEntries(
      scoutOutcomes.map(({ config, sessions, completed, verified, rejected, open, incomplete }) => [
        config.name,
        {
          model: config.model,
          completed,
          exitCode: sessions.at(-1)!.exitCode,
          verified: verified.length,
          rejected,
          open,
          // Absent quand la réponse est finie : il n'apparaît pas dans la ligne JSON.
          incomplete,
          ...sessionsCost(sessions),
        },
      ]),
    );
    const verifiedFacts = scoutOutcomes.flatMap(({ verified }) => verified);
    const unfinished = scoutOutcomes
      .filter(({ incomplete }) => incomplete !== undefined)
      .map(({ config }) => config.name);
    // Les éclaireurs ont lu l'arbre de départ, qu'une pause ait coupé la passe ou non ; la construction reprend le sien.
    if (aside !== undefined) {
      const observe = () => deps.fingerprint(true).tree;
      bringWorkBack(deps.repository, { start: tree.commit, work: aside, observe });
    }
    aside = undefined;
    const cutBuild = cut.some(({ role }) => role === 'build');
    const forBuild = buildBrief(brief, verifiedFacts, errors('build'), skills, unfinished, cutBuild);
    retain(deps, outputs, 'build.brief', undefined, forBuild);
    const definition = parseTool(JSON.parse(launcher['code.json']!));
    const systemPrompt = launcher[definition.launcherPromptFile]!;
    const received = [step.build, systemPrompt, forBuild];
    const { build, run: builtBy } = await part(
      'build',
      (start) =>
        once(journal, 'build', received, playedBuildSchema, async () => {
          start();
          const stream = join(outputs.streams, 'build.stream.jsonl');
          deps.writeFile(stream, '');
          const request = { config: step.build, systemPrompt, worktree, brief: forBuild };
          const onOutput = (chunk: Uint8Array) => deps.appendFile(stream, chunk);
          const session = { role: 'build', config: step.build, provider: 'anthropic' } as const;
          const build = await counted(outputs, session, () => deps.builder.build({ ...request, onOutput }));
          return { build, run: deps.run(name) };
        }),
      (played) => ranOutcome(played.build, sessionSucceeded(played.build), 'done'),
    );
    outputs.judged = () => [builtBy, deps.fingerprint().tree];
    if (build.provider !== (step.build.provider ?? DEFAULT_SESSION_PROVIDER)) throw Error('BUILDER_PROVIDER');
    const { report, structuredOutput: _structured, ...metrics } = build.measure;
    retain(
      deps,
      outputs,
      'build.measure',
      undefined,
      json({
        ...metrics,
        // Une construction OpenAI ne lit aucun résultat Claude (`sbx-builder.ts`) : son coût est inconnu.
        costUsd: sessionCost(metrics),
        exitCode: build.exitCode,
        stopped: build.stopped,
      }),
    );
    retain(deps, outputs, 'build.report', undefined, report);
    const built = sessionSucceeded(build);
    // Ce que la construction a changé, qu'elle ait abouti ou non : une passe qui n'a rien changé n'est pas relancée.
    const work = { before: workBefore, after: deps.work() };
    // Le rapport d'une session qui n'a pas abouti ne donne rien ; un bloc invalide ne donne aucune revendication.
    const claims: Claims = built ? claimsOf(report) : { state: 'absent' };
    if (claims.state !== 'absent')
      retain(
        deps,
        outputs,
        'build.claims',
        undefined,
        json(claims.state === 'invalid' ? { invalid: claims.reason } : { claims: claims.claims }),
      );
    const given = claims.state === 'valid' ? claims.claims : [];
    // Des écarts déclarés qu'aucune revue ne vérifierait : l'étape ne passe pas, et le dit.
    const unreviewed = given.length > 0 && step.reviews.length === 0;
    // Les contrôles, l'un après l'autre ; le premier qui ne passe pas met fin à la phase.
    const played: CheckReport[] = [];
    // Until publication, take observations in a throwaway object store.
    const checkedTree = built && step.acceptanceChecks ? deps.fingerprint().tree : undefined;
    if (built) {
      for (const config of step.checks) {
        const report = await part(
          `check ${config.name}`,
          (start) => playCheck(deps, outputs, config, start),
          (played) => ranOutcome(played, passed(played), 'passed'),
        );
        if (checkedTree !== undefined && deps.fingerprint().tree !== checkedTree)
          throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
        played.push(report);
        if (!passed(report)) break;
      }
    }
    const checked = played.every(passed);
    const freshConfig = step.freshInputs?.enabled === true ? step.freshInputs : undefined;
    const fresh =
      built && checked && freshConfig !== undefined
        ? await freshInputs(
            deps,
            outputs,
            freshConfig,
            name,
            brief,
            tree.commit,
            launcher[freshSchemaFile()]!,
            frozen,
          )
        : undefined;
    // Une phase d'entrées inventées qui ne passe pas arrête l'étape comme un contrôle : aucune revue.
    const verified = built && checked && (fresh === undefined || reasonsOf(fresh).length === 0);
    const forReviews = reviewBrief(
      brief,
      step.acceptance,
      played,
      given,
      fresh?.played,
      errors('review'),
      policy,
    );
    if (verified) retain(deps, outputs, 'review.brief', undefined, forReviews);
    const context: VerdictContext = {
      acceptance: step.acceptance ?? [],
      claims: given.map(({ id }) => id),
      // Le commit que l'empreinte de départ a pris, que l'admission lie : jamais un `HEAD` relu après les sessions.
      trees: { built: deps.sourceFiles, base: startingTree },
      // Sans lanceur, aucun rejeu n'est possible : chaque scénario cité est refusé comme non joué, sans plafond à vérifier.
      cap: step.replay?.maxPerReview ?? Number.POSITIVE_INFINITY,
      replay: step.replay && replayer(deps, step.replay),
    };
    const outcomes = verified
      ? await playBounded(step.reviews, step.parallel, (config) =>
          part(
            `review ${config.name}`,
            (start) => review(deps, outputs, config, forReviews, rubrics.get(config.name), context, start),
            ({ verdict }) =>
              verdict.verdict === 'invalid' ? 'invalid' : verdict.blocks ? 'refused' : 'passed',
          ),
        )
      : [];
    const checks = Object.fromEntries(
      played.map((report) => [
        report.name,
        {
          exitCode: report.exitCode,
          stopped: report.stopped,
          durationSeconds: report.durationSeconds,
          passed: passed(report),
        },
      ]),
    );
    const reviews = Object.fromEntries(
      outcomes.map(({ config, verdict, exitCode, measure }) => [
        config.name,
        {
          model: config.model,
          // Absente, la dimension n'apparaît pas dans la ligne JSON.
          dimension: config.dimension,
          verdict: verdict.verdict,
          exitCode,
          blocks: verdict.blocks,
          findings: verdict.findings,
          ...reviewStatuses(verdict),
          costUsd: sessionCost(measure),
          costByModel: measure.costByModel,
        },
      ]),
    );
    const measures = [
      ...scoutOutcomes.flatMap(({ sessions }) => sessions.map(({ measure }) => measure)),
      build.measure,
      ...(fresh?.sessions ?? []).map(({ measure }) => measure),
      ...outcomes.map(({ measure }) => measure),
    ];
    const parts: RecordParts = {
      step: name,
      admission_sha256,
      startedAt,
      tree,
      inputs,
      tickets: step.tickets,
      checked_tree: checkedTree,
      work,
      // Ni le texte ni la raison d'un refus : l'identifiant de chaque revendication et l'empreinte de la ligne citée.
      ...(claims.state === 'absent'
        ? {}
        : {
            claims: {
              valid: claims.state === 'valid',
              given: given.map((claim) => ({ id: claim.id, sha256: sha256(claimLine(claim)) })),
            },
          }),
      ...(policy === undefined ? {} : { reviewPolicy: recordedReviewPolicy(policy, sha256) }),
      targetSkills: recordedTargetSkills(skills, sha256),
      launcher,
      sessions: [
        ...scoutOutcomes.flatMap(({ config, sessions }) =>
          sessions.map((session) => recorded('scout', config, session, config.name)),
        ),
        {
          ...recorded('build', step.build, build),
          provider: build.provider,
          ...(build.provider === 'openai'
            ? {
                client: build.client,
                usage: {
                  inputTokens: observedTokens(build.receipts, 'inputTokens'),
                  outputTokens: observedTokens(build.receipts, 'outputTokens'),
                },
                responses: build.receipts,
              }
            : {}),
        },
        ...(fresh === undefined
          ? []
          : fresh.sessions.map((session) => recorded('fresh', fresh.config, session))),
        ...outcomes.map((review) => recorded('review', review.config, review, review.config.name)),
      ],
      cut,
      checks: played.map((report) => ({
        name: report.name,
        passed: passed(report),
        stopped: report.stopped,
        durationSeconds: report.durationSeconds,
      })),
      ...(fresh === undefined
        ? {}
        : {
            freshInputs: {
              runnerChanged: fresh.runnerChanged,
              received: fresh.received,
              reasons: reasonsOf(fresh),
              // L'identifiant, l'issue et la durée de chaque entrée : ni son titre ni le comportement attendu.
              inputs: fresh.played.map(({ id, outcome, durationSeconds }) => ({
                id,
                outcome,
                durationSeconds,
              })),
            },
          }),
      reviews: outcomes.map(({ config, verdict }) => ({
        name: config.name,
        // Absents, la dimension et les comptes d'un verdict invalide n'apparaissent pas dans `record.json`.
        dimension: config.dimension,
        verdict: verdict.verdict,
        findings: verdict.findings,
        ...(config.dimension === undefined ? {} : { levels: verdict.levels, scenarios: verdict.scenarios }),
        ...(verdict.unplayed ? { unplayed: verdict.unplayed } : {}),
        ...reviewStatuses(verdict),
      })),
      outcome:
        verified && !unreviewed && !outcomes.some(({ verdict }) => verdict.blocks) ? 'passed' : 'refused',
      kept: {
        run: deps.run(name),
        files: {
          ...Object.fromEntries(
            played.map((report) => [`check.${report.name}.json`, outputs.state.read('check', report.name)!]),
          ),
          ...Object.fromEntries(
            outcomes.map(({ config }) => [
              `review.${config.name}.verdict.json`,
              outputs.state.read('review.verdict', config.name)!,
            ]),
          ),
          ...(claims.state === 'absent'
            ? {}
            : { 'build.claims.json': outputs.state.read('build.claims', undefined)! }),
        },
      },
      errors: {
        text: baseText,
        shown: {
          scout: step.scouts.length > 0 ? shown('scout') : [],
          build: shown('build'),
          review: outcomes.length > 0 ? shown('review') : [],
        },
      },
    };
    const { record, report: reportText } = reportedRecord(reporting, parts, {
      step,
      claims: given,
      verdicts: Object.fromEntries(outcomes.map(({ config, verdict }) => [config.name, verdict.file])),
      based: outcomes
        .map(({ verdict }) => verdict.base)
        .filter((base) => base !== undefined)
        .flat(),
    });
    // Relu par son propre schéma : ce que la porte refuserait n'entre pas dans le worktree.
    const recordText = json(stepRecordSchema().parse(record));
    const published = { ...inputs, 'record.json': recordText, [REPORT_DOCUMENT]: reportText };
    // Save the witnessed tree for comparison with the final Git object. Reviews
    // and fresh-input sessions cannot substitute a different candidate either.
    if (checkedTree !== undefined && deps.fingerprint(true).tree !== checkedTree)
      throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
    deps.steps.publish(name, published);
    // L'empreinte de fin met le travail de la passe et son dossier dans le magasin d'objets ; l'hôte en fait le commit.
    const commit = commitPass(deps.repository, {
      name,
      branch,
      start: tree,
      end: deps.fingerprint(true),
      checkedTree,
      published,
      record: recordText,
      seconds,
      beforeAdvance(commit) {
        // La preuve R2 : le commit dont l'arbre garde le dossier publié octet pour octet, `record.json` compris, ce que
        // `commitPass` a relu dans l'objet Git avant cet appel, quelle que soit l'issue de la passe. Elle n'autorise ni
        // une relance après succès (§163), ni une livraison à la place du journal de Deliver.
        const keepProof =
          checkedTree !== undefined ||
          record.outcome === 'refused' ||
          record.reviews.some(({ criteria }) => criteria !== undefined);
        if (!keepProof) return;
        outputs.state.record('pass.commit', undefined, json({ commit, record_sha256: sha256(recordText) }));
      },
    });
    journal.close();
    if (earlier?.work !== undefined) deps.repository.keepPausedWork(name, undefined);
    const summary = {
      outcome: record.outcome,
      scouts,
      build: {
        completed: build.measure.completed,
        exitCode: build.exitCode,
        stopped: build.stopped,
        answers: build.measure.answers,
        turns: build.measure.turns,
        durationSeconds: build.measure.durationSeconds,
        costUsd: sessionCost(build.measure),
        cacheReadPerAnswer: build.measure.cacheReadPerAnswer,
        costByModel: build.measure.costByModel,
      },
      checks,
      ...(fresh === undefined
        ? {}
        : {
            freshInputs: {
              ...(fresh.sessions.length === 0
                ? {}
                : {
                    completed: fresh.sessions.every(({ measure }) => measure.completed),
                    exitCode: fresh.sessions.at(-1)!.exitCode,
                    ...sessionsCost(fresh.sessions),
                  }),
              runnerChanged: fresh.runnerChanged,
              received: fresh.received,
              reasons: reasonsOf(fresh),
              inputs: Object.fromEntries(
                fresh.played.map(({ id, outcome, durationSeconds }) => [id, { outcome, durationSeconds }]),
              ),
            },
          }),
      reviews,
      // Ce que les pauses ont coupé, absent d'une passe qui n'en a pas eu : compté dans les deux sommes.
      ...(cut.length === 0 ? {} : { cut: cut.length }),
      costUsd: totalCost([...measures.map(sessionCost), ...cut.map((session) => session.costUsd)]),
      costByModel: sumByModel([...measures, ...cut].map((session) => session.costByModel)),
      record: `steps/${name}/record.json`,
      commit,
      ...(unreviewed ? { refusal: 'STEP_CLAIMS_UNREVIEWED' } : {}),
    };
    if (unreviewed) deps.stderr.write('architect-os step: STEP_CLAIMS_UNREVIEWED\n');
    // Des nombres, des noms de l'hôte et des codes : aucun texte d'un modèle n'est dans cette ligne (journal §285).
    deps.stdout.write(`${JSON.stringify(summary)}\n`);
    return record.outcome === 'passed' ? 0 : 1;
  } catch (thrown) {
    let error = thrown;
    if (thrown instanceof StepPaused)
      try {
        await wait(thrown);
      } catch (refused) {
        error = refused;
      }
    if (
      error instanceof StepPaused ||
      error instanceof Refusal ||
      error instanceof PassRefusal ||
      error instanceof ReviewPolicyRefusal ||
      error instanceof TargetSkillRefusal
    ) {
      deps.stderr.write(`architect-os step: ${error.message}\n`);
      return 2;
    }
    return failureReporter(deps.stderr, 'step')(error);
  } finally {
    deps.dispose?.();
  }
}

/** Une session réelle : l'outil de code sur les flux, `dependencies(tool)` en donnant les dépendances. */
export function codeToolSession(
  dependencies: (tool: ToolFile) => CodeToolDependencies,
  run: (deps: CodeToolDependencies) => Promise<number> = runCodeTool,
): StepSession {
  return async (tool, argv, brief, limitSeconds, onOutput) => {
    const base = dependencies(tool);
    let stopped = false;
    const exitCode = await run({
      ...base,
      argv,
      terminal: false,
      stdin: Readable.from([brief]),
      stdout: new Writable({
        write(chunk: Buffer, _encoding, done) {
          onOutput(chunk);
          done();
        },
      }),
      limitMs: limitSeconds * 1000,
      schedule: (fire, ms) =>
        (base.schedule ?? timer)(() => {
          stopped = true;
          fire();
        }, ms),
    });
    return { exitCode, stopped };
  };
}

/**
 * Un contrôle réel, sur un `SandboxRunner` : le profil `checker` dans `cwd`, l'entrée fermée aussitôt, les deux sorties
 * mêlées dans l'ordre d'arrivée et gardées par leur fin (`outputTail`) ; rendu quand le processus a fini et que ses
 * sorties sont closes. La limite borne les deux : elle arrête le groupe et ferme les sorties, qu'un descendant sorti du
 * groupe (sa propre session) tiendrait ouvertes après la fin du processus. Le minuteur est annulé quand tout a fini
 * avant elle.
 */
export function sandboxCheck(
  runner: SandboxRunner,
  cwd: string,
  schedule: (fire: () => void, ms: number) => () => void = timer,
): StepCheck {
  return async (command, limitSeconds) => {
    const sandbox = await runner.start({ profile: 'checker', cwd, command });
    sandbox.stdin.end();
    const tail = outputTail(outputBound());
    sandbox.stdout.on('data', tail.push);
    sandbox.stderr.on('data', tail.push);
    let stopped = false;
    const cancel = schedule(() => {
      stopped = true;
      void sandbox.stop();
      sandbox.stdout.destroy();
      sandbox.stderr.destroy();
    }, limitSeconds * 1000);
    // `exited` peut précéder la fin des tubes : la fin de la sortie est ce qu'on garde. Une sortie fermée par la limite
    // finit en erreur, ce que `allSettled` prend pour une fin.
    const [exit] = await Promise.all([
      sandbox.exited,
      Promise.allSettled([finished(sandbox.stdout), finished(sandbox.stderr)]),
    ]);
    cancel();
    return { exitCode: exit.code, stopped, ...tail.result() };
  };
}

/**
 * Les dépendances de l'outil de code d'un fichier de description, pour le processus ; `launcherCredential` est
 * l'abonnement d'un job hébergé, que son lanceur donne.
 */
export const toolDependencies =
  (proc: CodeProcess, launcherCredential?: CodeToolDependencies['credential']) =>
  (tool: ToolFile): CodeToolDependencies =>
    processDependencies(proc, isatty, tool, undefined, undefined, launcherCredential);

/**
 * The same dependencies, and in `answers` the usage line of each answer their sessions are given, there once it is given.
 * The journal of the runtime root holds the lines of every session on it: only this says which are those of the caller
 * (journal 444).
 */
export function metered(dependencies: (tool: ToolFile) => CodeToolDependencies): {
  readonly dependencies: (tool: ToolFile) => CodeToolDependencies;
  readonly answers: readonly string[];
} {
  const answers: string[] = [];
  return {
    answers,
    dependencies: (tool) => {
      const given = dependencies(tool);
      const onAnswer = (line: string) => void answers.push(line);
      return { ...given, startProxy: (options) => given.startProxy({ ...options, onAnswer }) };
    },
  };
}

/**
 * La lecture d'un fichier du worktree où l'étape tourne : le chemin est résolu depuis `cwd`, et rien n'est lu si le
 * chemin réel du fichier (liens suivis) n'est pas un fichier ordinaire sous le chemin réel de `cwd`, ou s'il est plus
 * grand qu'un fichier que le dépôt peut porter (`STEP_ARTIFACT_MAX_BYTES`).
 */
export const sourceReader =
  (cwd: string) =>
  (path: string): string | undefined => {
    try {
      const real = realpathSync(resolve(cwd, path));
      const stats = statSync(real);
      if (real.startsWith(realpathSync(cwd) + sep) && stats.isFile() && stats.size <= STEP_ARTIFACT_MAX_BYTES)
        return readFileSync(real, 'utf8');
    } catch {
      // Absent, ou illisible pour ce processus : ce n'est pas un fichier du worktree à citer.
    }
    return undefined;
  };

/** Un fichier du dossier de l'étape tel que Step le lit : `undefined` s'il n'est pas un fichier ordinaire. */
export function readStepFolderFile(path: string): string | undefined {
  return existsSync(path) && statSync(path).isFile() ? readText(path) : undefined;
}

/**
 * La lecture d'un fichier de configuration de l'exécuteur (`freshInputs.runnerFiles`) : un fichier ordinaire du
 * worktree, sans suivre aucun lien symbolique ni dans le chemin ni dans ses dossiers parents, de la taille d'un fichier que le dépôt peut porter au plus (`STEP_ARTIFACT_MAX_BYTES`).
 */
function runnerFileReader(cwd: string): (path: string) => string | undefined {
  return (path) => {
    try {
      const root = realpathSync(cwd);
      const expected = resolve(root, path);
      const real = realpathSync(expected);
      const stats = statSync(real);
      if (
        real === expected &&
        real.startsWith(root + sep) &&
        stats.isFile() &&
        stats.size <= STEP_ARTIFACT_MAX_BYTES
      )
        return readFileSync(real, 'utf8');
    } catch {
      // Absent, lien symbolique ou illisible : ce n'est pas un fichier ordinaire du worktree.
    }
    return undefined;
  };
}

/**
 * Le texte d'un fichier du dossier de l'étape. Ce que l'hôte publie et hache est ce texte : un fichier qui n'est pas de
 * l'UTF-8 valide ne se relirait pas octet pour octet, il est refusé avant toute session. Une marque d'ordre des octets
 * en tête est gardée : elle fait partie du fichier.
 */
function readText(path: string): string {
  const bytes = readFileSync(path);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Refusal(`${basename(path)} n'est pas de l'UTF-8 valide`);
  }
}

/**
 * La racine du worktree lié qui contient `cwd`, si `cwd` en est la racine ; sinon un refus. `resolveWorktree` lève sa
 * `SandboxError` telle quelle quand `cwd` n'est dans aucun worktree lié.
 */
export function rootOf(cwd: string): string {
  const { worktree } = resolveWorktree(cwd);
  if (worktree !== realpathSync(resolve(cwd)))
    throw new Refusal(`une étape se lance depuis la racine de son worktree : ${cwd} n'est pas ${worktree}`);
  return worktree;
}

/**
 * Les variables du lanceur pour un contrôle : `inputs` quand il lit la pose des entrées inventées, aucune sinon (le
 * profil `checker` lit alors le worktree par `${inputs}`).
 */
export function checkVariables(inputs: string | undefined): Record<string, string> {
  return inputs === undefined ? {} : { inputs };
}

/**
 * Les dépendances réelles : les fichiers du disque, les sessions sous srt, les flux du processus. `endsAt` est l'heure à
 * laquelle la machine est reprise, en millisecondes depuis l'époque : un job hébergé en a une, un poste non.
 * `proc.progress` reçoit les lignes d'avancement ; par défaut la sortie d'erreur, où une session écrit aussi.
 */
export function stepDependencies(
  proc: CodeProcess & { readonly progress?: Writable },
  buildSubscription = buildSbxStep,
  launcherCredential?: CodeToolDependencies['credential'],
  endsAt = Infinity,
): StepDependencies {
  const cwd = proc.env['INIT_CWD'] ?? proc.cwd();
  const root = (): string => rootOf(cwd);
  const readLauncher = (file: string) => readFileSync(join(PKG, file), 'utf8');
  let snapshot: ReturnType<typeof freezeStepLauncher> | undefined;
  let target: AdmittedTarget | undefined;
  let policy: ReturnType<typeof parseStepAdmissionPayload>['manifest']['policy_skills'];
  function admittedRoot() {
    if (!snapshot) throw new Refusal('STEP_ADMISSION_REQUIRED');
    return snapshot.dir;
  }
  const { session, check } = pausing(
    {
      session: codeToolSession((tool) =>
        processDependencies(proc, isatty, tool, admittedRoot(), undefined, launcherCredential),
      ),
      check: (command, limitSeconds, inputs) =>
        sandboxCheck(new SrtSandboxRunner(srtOptions(proc, checkVariables(inputs), admittedRoot())), cwd)(
          command,
          limitSeconds,
        ),
    },
    () => (endsAt - Date.now()) / 1000,
  );
  const store = fileStepStore(proc.env);
  return {
    folderArguments: proc.argv.slice(2),
    readFile: readStepFolderFile,
    readSource: sourceReader(cwd),
    sourceFiles: worktreeFiles(cwd),
    committedFiles: (commit) => committedFiles(root(), commit, STEP_ARTIFACT_MAX_BYTES),
    readRunnerFile: runnerFileReader(cwd),
    store,
    streams: (name) => store.streams(name),
    run: (name) => store.run(name),
    journal: (step, identity, work) =>
      filePassJournals(join(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, 'state', 'steps'), (name) =>
        store.retained(name),
      )(step, identity, work),
    writeFile: (path, content) => writeFileSync(path, content, { flag: 'wx', mode: 0o600 }),
    appendFile: (path, content) => {
      const descriptor = openSync(path, constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW);
      try {
        appendFileSync(descriptor, content);
      } finally {
        closeSync(descriptor);
      }
    },
    session,
    builder: {
      build: (request) =>
        request.config.provider === 'openai'
          ? buildSubscription(request, admittedRoot(), PKG, proc.env.ARCHITECT_OS_RUNTIME_ROOT!)
          : new ClaudeBuilder(session).build(request),
    },
    check,
    now: () => Date.now(),
    date: () => new Date(),
    root,
    fingerprint: (writeObjects) => (writeObjects ? writeTreeFingerprint(root()) : fingerprintTree(root())),
    work: () => fingerprintWork(root()),
    readLauncher,
    planForm: () => readPlanFormText(),
    deliveryDemands: () => {
      const admitted = target;
      if (admitted === undefined) throw new Refusal('STEP_ADMISSION_REQUIRED');
      return admittedDemands(admitted);
    },
    admit: (subject) => {
      // L'autorité et le checkout du lanceur sont ceux de ce paquet (`LAUNCHER_CHECKOUT`), que le lecteur prend de lui-même.
      const receipt = readStepAdmission(proc.env.ARCHITECT_OS_STEP_EVIDENCE, root());
      const digest = requireStepAdmission(receipt, subject);
      // `requireStepAdmission` vient d'accepter ce reçu par le schéma même de cette lecture.
      const payload = parseStepAdmissionPayload((receipt as { payload: unknown }).payload);
      // Commit host state only once every input of this admission holds.
      snapshot = freezeStepLauncher(subject.launcher, root());
      target = payload.target;
      policy = payload.manifest.policy_skills;
      return digest;
    },
    reviewPolicy: () => {
      const admitted = target;
      if (admitted === undefined) throw new Refusal('STEP_ADMISSION_REQUIRED');
      return readReviewPolicy(gitDestinationTree(root, () => admittedTargetRefs(admitted)));
    },
    targetSkills: () => {
      const admitted = target;
      if (admitted === undefined) throw new Refusal('STEP_ADMISSION_REQUIRED');
      return boundTargetSkills(root, admitted, policy);
    },
    dispose: () => snapshot?.dispose(),
    steps: stepsFolder(root),
    stage: (step) => freshStage(proc.env, step),
    repository: gitPassRepository(root),
    stdout: proc.stdout,
    stderr: proc.stderr,
    progress: (line) => void (proc.progress ?? proc.stderr).write(line),
  };
}
