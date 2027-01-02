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
  PKG,
  processDependencies,
  runCodeTool,
  srtOptions,
  timer,
  type CodeProcess,
  type CodeToolDependencies,
} from './code-tool.js';
import { buildOpenAIStep, provenNativeHost, reviewOpenAIStep, openaiReviewReady } from './openai-step.js';
import type { OpenAIReviewOutcome, OpenAIReviewRequest } from './openai-builder.js';
import { sessionPlace, type ResponsesAgent } from './responses-agent.js';
import { provedIn } from './proved-decisions.js';
import {
  ClaudeBuilder,
  type BuildRequest,
  type Builder,
  type StepSession,
  type ToolFile,
} from './builder.js';
import { measureSession, sessionCost, totalCost, type SessionMeasure } from './measure.js';
import { claimLine, claimsBlock, parseClaims, renderClaims, type GivenClaim } from './build-claims.js';
import {
  blocks,
  claimsRefusal,
  committedLines,
  criteriaRefusal,
  findingLevels,
  findingsReplays,
  replayRefusal,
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
import { factsJsonSchema, parseFacts, renderFacts, verifyFacts, type Fact } from './scout-facts.js';
import {
  changedRunnerFiles,
  freshInputId,
  freshReasons,
  receiveFreshInputs,
  renderFreshOutcomes,
  renderFreshRequest,
  renderFreshScenario,
  runOutcome,
  validationOutcome,
  type FreshInputOutcome,
} from './fresh-inputs.js';
import { freshStage, type FreshStage } from './fresh-stage.js';
import { SrtSandboxRunner } from './srt-runner.js';
import type { SandboxRunner } from './port.js';
import { outputTail, passed, renderChecks, type CheckOutcome, type CheckReport } from './step-checks.js';
import {
  changeCheck,
  DEFAULT_SESSION_PROVIDER,
  parseStepFile,
  readsChange,
  type StepFile,
} from './step-file.js';
import { renderChange, type ChangeFacts, type ReviewedChange } from './step-change.js';
import { isFeature, literalPath } from './change-check.js';
import { checkOutcome, exitOf, passOutcome, type PassOutcome } from './pass-end.js';
import { stepOrigin } from './step-origin.js';
import {
  answeredInFull,
  observedTokens,
  buildRecord,
  isStepName,
  sha256,
  stepRecordSchema,
  type RecordedSession,
  type RecordParts,
} from './step-record.js';
import {
  admitPass,
  commitPass,
  PassRefusal,
  refuseNamedCredential,
  type PassRepository,
} from './pass-commit.js';
import { gitPassRepository } from './pass-repository.js';
import { fileStepStore } from './step-store-file.js';
import { readRetained, retainedOf } from './step-next-tool.js';
import { diskName } from './step-outputs.js';
import {
  artifactFile,
  passCommitArtifactSchema,
  StepStoreError,
  type StepArtifactKind,
  type StepRecorder,
  type StepStore,
} from './step-store.js';
import { PLAN_DOCUMENT, REPORT_DOCUMENT, SPEC_DOCUMENT } from '@architect-os/contracts';
import { findWrittenCredential } from './credential-shapes.js';
import { stepsFolder, type StepsFolder } from './steps-folder.js';
import { parseTool } from './tool.js';
import {
  admittedRepository,
  freezeStepLauncher,
  parseStepAdmissionPayload,
  readStepAdmission,
  requireStepAdmission,
  type AdmittedTarget,
  type StepAdmissionSubject,
} from './step-admission.js';
import {
  fingerprintTree,
  readChange,
  writeTreeFingerprint,
  type TreeChange,
  type TreeFingerprint,
} from './tree-fingerprint.js';
import { quoted } from './quoted.js';
import { resolveWorktree } from './worktree.js';
import { readPlanFormText } from './intent-source.js';
import type { KeptVerdict } from './review-report.js';
import { reportedRecord, reportInputs, type ReportReaders } from './step-report.js';
import { committedSourceReader } from './committed-source.js';
import { noTree, type CommittedLine, type SourceReader } from './cited-trees.js';
import { admittedDemands } from './admitted-target.js';

export type { StepSession, ToolFile } from './builder.js';

/** Read the same write-once host proof as a new pass. Neither the worktree nor the client names a file. */
export function retainedBuildProof(env: Readonly<NodeJS.ProcessEnv>, step: string, run: string) {
  try {
    if (!isStepName(step) || !/^[A-Za-z0-9_-]{1,64}$/.test(run)) return undefined;
    const path = join(env.ARCHITECT_OS_RUNTIME_ROOT!, 'state', 'steps', run, step);
    const retained = retainedOf(env)(path, step);
    return passCommitArtifactSchema().parse(readRetained(retained, artifactFile('pass.commit', undefined)));
  } catch {
    // Missing, unreadable and malformed receipts establish no completion.
  }
  return undefined;
}

/**
 * Un contrôle : la commande jouée sous srt (profil `checker`), sa limite en secondes, et le dossier que le profil ouvre
 * en lecture par `${inputs}` (la pose des entrées inventées ; sans lui, le worktree) ; ce qu'elle a rendu. `change` est
 * le changement de la passe, que l'hôte donne au programme du lanceur qui le juge (`readsChange`) et à aucun autre.
 */
export type StepCheck = (
  command: readonly string[],
  limitSeconds: number,
  inputs?: string,
  change?: TreeChange,
) => Promise<CheckOutcome>;

export interface StepDependencies {
  /** Repository from the admitted receipt, only for a workstation Docker Build. */
  readonly dockerTarget?: () => string | undefined;
  /** Les arguments après le nom du script. */
  readonly folderArguments: readonly string[];
  /** Le contenu d'un fichier, `undefined` s'il manque. */
  readonly readFile: (path: string) => string | undefined;
  /** Le texte d'un fichier du worktree où l'étape tourne, `undefined` s'il n'en est pas un (fichier ordinaire dans ce worktree). */
  readonly readSource: (path: string) => string | undefined;
  /**
   * La lecture des fichiers d'un commit du worktree, comme `readSource` les donne (`committedSourceReader`) ; lève si
   * git ne peut pas lister ce commit.
   */
  readonly readCommitted: (commit: string) => (path: string) => string | undefined;
  /**
   * Le chemin, relatif à la racine du worktree, du fichier que `path` désigne, tel que le système de fichiers le nomme
   * (liens suivis, casse du disque) ; `undefined` hors du worktree, absent, ou qui n'est pas un fichier.
   */
  readonly locateSource: (path: string) => string | undefined;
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
  readonly session: StepSession;
  readonly builder: Builder;
  readonly reviewNative?: (request: OpenAIReviewRequest) => Promise<OpenAIReviewOutcome>;
  readonly reviewNativeReady?: (config: OpenAIReviewRequest['config']) => Promise<boolean>;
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
  /** Ce que le worktree change au commit `start`, lu par l'hôte ; lève un message fixe si git échoue. */
  readonly change: (start: string) => TreeChange;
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
  const decide = provedIn('planning_route');
  const builder = step.build.provider ?? DEFAULT_SESSION_PROVIDER;
  for (const reviewer of step.reviews) {
    const provider = reviewer.provider ?? DEFAULT_SESSION_PROVIDER;
    const result = decide('step_review', {
      correctness:
        reviewer.name === 'correctness' ||
        reviewer.name === 'justesse' ||
        reviewer.dimension === 'correctness',
      sameProvider: builder === provider,
      openaiReviewer: provider === 'openai',
      sameModel: step.build.model === reviewer.model,
    });
    if (result === 'cross_provider_required') throw new Refusal('STEP_CORRECTNESS_PROVIDER');
    if (result !== 'review_admitted') throw new Refusal('STEP_REVIEW_INDEPENDENCE');
  }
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

/** Où une étape écrit : son état par le port, ses flux bruts dans leur répertoire. */
interface StepOutputs {
  state: StepRecorder;
  streams: string;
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
      deps.writeFile(join(outputs.streams, diskName(`${artifactFile(kind, name)}.refused`)), text);
    throw error;
  }
}

/** Le résultat structuré ne peut servir qu'après la réussite du processus et du flux. */
function sessionSucceeded(session: PlayedSession): boolean {
  return passed(session) && session.measure.completed;
}

/** Joue une session et conserve ses mesures avec l'issue observée par le lanceur. */
async function play(
  deps: StepDependencies,
  outputs: StepOutputs,
  session: { role: 'scout' | 'review'; name: string } | { role: 'fresh'; name?: undefined },
  tool: ToolFile,
  config: StepSessionConfig,
  extra: readonly string[],
  brief: string,
): Promise<PlayedSession> {
  const prefix = session.name === undefined ? session.role : `${session.role}.${session.name}`;
  const streamFile = join(outputs.streams, diskName(`${prefix}.stream.jsonl`));
  deps.writeFile(streamFile, '');
  const chunks: Buffer[] = [];
  const argv = [...SESSION_ARGUMENTS, '--model', config.model, '--effort', config.effort, ...extra];
  const { exitCode, stopped } = await deps.session(tool, argv, brief, config.limitSeconds, (chunk) => {
    chunks.push(Buffer.from(chunk));
    deps.appendFile(streamFile, chunk);
  });
  const {
    report,
    structuredOutput: _structured,
    ...measure
  } = measureSession(Buffer.concat(chunks).toString());
  retain(
    deps,
    outputs,
    `${session.role}.measure`,
    session.name,
    json({ ...measure, costUsd: sessionCost(measure), exitCode, stopped }),
  );
  return { measure: { ...measure, report, structuredOutput: _structured }, exitCode, stopped };
}

/**
 * Ce qu'une revue reçoit : le brief, puis les critères d'acceptation que son verdict couvre, puis, pour une étape, le
 * changement lu par l'hôte, puis le bloc des contrôles joués, puis, pour une étape, la politique de revue du dépôt lue à
 * sa destination. Une étape et le rejeu d'un spécimen le composent par cette seule fonction ; un spécimen a son propre
 * dépôt, sans passe ni destination, et ne donne ni changement ni politique.
 */
export function reviewBrief(
  brief: string,
  acceptance: readonly string[] | undefined,
  played: readonly CheckReport[],
  claims?: readonly GivenClaim[],
  fresh?: Parameters<typeof renderFreshOutcomes>[0],
  errors?: string,
  policy?: ReviewPolicy,
  change?: ReviewedChange,
): string {
  return withBlocks(brief, [
    errors,
    acceptance ? renderAcceptance(acceptance) : undefined,
    change === undefined ? undefined : renderChange(change),
    claims && claims.length > 0 ? renderClaims(claims) : undefined,
    played.length > 0 ? renderChecks(played, outputBound()) : undefined,
    fresh === undefined ? undefined : renderFreshOutcomes(fresh),
    policy === undefined ? undefined : renderReviewPolicy(policy),
  ]);
}

/** La borne, en octets, de la sortie gardée d'un contrôle ; celle de `outputTail` et celle que le bloc des revues annonce. */
const outputBound = () => 4000;

type CheckConfig = StepFile['checks'][number];

/** Only the admitted launcher supplies the rules for additional, whole feature files. */
export function parseScenarioSuites(text: string) {
  const path = z.string().refine(literalPath);
  const distinct = (paths: string[]) => new Set(paths).size === paths.length;
  const rule = z.strictObject({
    triggers: z.array(path).nonempty().refine(distinct),
    suites: z.array(path.refine(isFeature)).nonempty().refine(distinct),
  });
  return z
    .strictObject({ repository: admittedRepository, rules: z.array(rule).nonempty() })
    .parse(JSON.parse(text));
}

type ScenarioSuites = ReturnType<typeof parseScenarioSuites>['rules'];
type Supplement = { config: CheckConfig } & ReturnType<typeof parseScenarioSuites>;

/** Match all relevant rules in file order. Do not play a shared suite twice. */
export function selectedSuites(rules: ScenarioSuites, paths: readonly string[]) {
  const selected = new Set(
    rules
      .filter(({ triggers }) => triggers.some((path) => paths.includes(path)))
      .flatMap((rule) => rule.suites),
  );
  if (selected.size) return [...selected];
}

const hostScenarios = (config: CheckConfig) =>
  readsChange(config.command) && config.command[2] === 'scenarios';

/** The ordinary check must pass first. A supplement may only make it stricter. */
export async function checkSelection(
  deps: Pick<StepDependencies, 'check' | 'now'>,
  config: CheckConfig,
  change: TreeChange,
  rules: ScenarioSuites,
  previous?: CheckReport,
): Promise<CheckReport | undefined> {
  const selectedFeatures = selectedSuites(
    rules,
    change.files.map(({ path }) => path),
  );
  if (
    !selectedFeatures ||
    !hostScenarios(config) ||
    (previous && checkOutcome(previous, change.tree) !== 'passed')
  )
    return previous;
  const selected = { ...change, selectedFeatures };
  const remaining = config.limitSeconds - (previous?.durationSeconds ?? 0);
  const report: CheckReport =
    remaining > 0
      ? await runCheck(deps.check, deps.now, { ...config, limitSeconds: remaining }, undefined, selected)
      : {
          name: config.name,
          command: config.command,
          durationSeconds: 0,
          exitCode: null,
          stopped: true,
          cut: false,
          output: 'No time remained for the selected feature files.',
        };
  const outcome = checkOutcome(report, change.tree);
  if (!previous) return !report.cut && outcome === 'passed' ? report : undefined;
  const tail = outputTail(outputBound());
  tail.push(Buffer.from(previous.output + '\n' + report.output));
  const result = tail.result();
  return {
    ...report,
    durationSeconds: previous.durationSeconds + report.durationSeconds,
    cut: previous.cut || report.cut || result.cut,
    output: result.output,
    // The earlier tree in the combined output cannot prove that the second program answered.
    exitCode: report.cut || outcome === 'not_established' ? exitOf('not_established') : report.exitCode,
  };
}

// Only the approved files list determines the timing of the journal. A refusal appended to
// the brief may quote arbitrary text, including another plan. It cannot change this list.
export function plannedJournalPaths(brief: string, rules: ScenarioSuites): string[] {
  const prefix = '# Approved plan inputs\n\nUse the following record as planning data.\n\n```json\n';
  if (!brief.startsWith(prefix)) return [];
  const end = brief.indexOf('\n```', prefix.length);
  if (end === -1) return [];
  try {
    const { files } = z
      .object({ files: z.array(z.string()) })
      .parse(JSON.parse(brief.slice(prefix.length, end)));
    if (selectedSuites(rules, files))
      return files.filter((path) => /^docs\/design\/journal\/[^/\r\n]+\.md$/.test(path));
  } catch {
    // Older unstructured briefs do not declare a selection.
  }
  return [];
}

/** Trial pushes judge the immediate parent (§499). A new file relative to main can already be sealed there. */
export function requireJournalAddition(
  paths: readonly string[],
  verified: boolean,
  change: TreeChange,
): void {
  if (!paths.length) return;
  const entries = change.files.filter(({ path }) => path.startsWith('docs/design/journal/'));
  if (!entries.length) return;
  if (!verified) throw new Refusal('STEP_JOURNAL_VERIFICATION_REQUIRED');
  if (entries.some(({ path, status }) => status !== 'A' || !paths.includes(path)))
    throw new Refusal('STEP_JOURNAL_ADDITION_REQUIRED');
  if (entries.length !== change.files.length) throw new Refusal('STEP_JOURNAL_TREE_CHANGED');
}

/** The Docker guest has no installed dependencies. Keep a sealed journal out of the first pass. */
export function journalGuidance(paths: readonly string[], verified: boolean): string | undefined {
  if (!paths.length) return;
  return [
    '## Host instructions for this Build pass',
    'Gate rule 8 seals a journal entry at its first commit, including a refused pass. The approved plan still applies across the whole loop.',
    verified
      ? 'Create the planned journal entry once, using the host results below. Include the tested tree, both complete commands, exit codes, scenario and step counts and skips. Leave the verified tests unchanged. If other changes are necessary, make those first and defer the journal to the next verified pass. Never edit a sealed entry.'
      : 'Implement the regression now. Do not create or edit any journal file in this pass, even a placeholder. Report the pending journal criterion as incomplete. The host will check the tests and provide results to the corrective Build, which can then create the entry.',
  ].join('\n');
}

/** A corrective Docker Build gets fresh evidence for its own starting tree. */
async function correctionChecks(
  deps: StepDependencies,
  step: StepFile,
  origin: string,
  tree: string,
  { config, rules }: Supplement,
) {
  if (!step.pass) return;
  const change = deps.change(origin);
  if (change.tree !== tree) throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
  const report = await checkSelection(deps, config, change, rules);
  if (deps.fingerprint().tree !== tree) throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
  if (!report) return;
  return [
    '## Host verification before this corrective Build',
    'The host ran these commands on a verified copy of your starting tree. If the approved plan asks for a journal, record the observed commands and results there, identifying the host and the tested tree. These observations cover that tree only. The host checks the resulting files again before review. No installed dependencies are present in Docker.',
    quoted(report.output),
  ].join('\n\n');
}

/** Ce qu'un contrôle a dit du changement, tel que l'enregistrement et le résumé le gardent. */
function saidBy(outcome: PassOutcome): Pick<RecordParts['checks'][number], 'passed' | 'established'> {
  return { passed: outcome === 'passed', ...(outcome === 'not_established' ? { established: false } : {}) };
}

/**
 * Un contrôle : joué, sa durée mesurée en secondes entières, son résultat gardé par le port (`check` pour un contrôle
 * de l'étape, `fresh.validate` ou `fresh` pour une entrée inventée). `inputs` est le dossier que le profil `checker`
 * ouvre en lecture par `${inputs}`, la pose des entrées inventées ; sans lui, la variable vaut le worktree.
 */
async function playCheck(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: CheckConfig,
  kind: 'check' | 'fresh' | 'fresh.validate' = 'check',
  inputs?: string,
  change?: TreeChange,
  supplement?: Supplement,
): Promise<CheckReport> {
  const ordinary = await runCheck(deps.check, deps.now, config, inputs, change);
  // Only an ordinary check receives the tree change and the admitted supplement.
  const report = supplement
    ? ((await checkSelection(deps, config, change!, supplement.rules, ordinary)) ?? ordinary)
    : ordinary;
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
  change?: TreeChange,
): Promise<CheckReport> {
  const before = now();
  const { exitCode, stopped, cut, output } = await check(config.command, config.limitSeconds, inputs, change);
  const durationSeconds = Math.round((now() - before) / 1000);
  return { name: config.name, command: config.command, exitCode, stopped, durationSeconds, cut, output };
}

type StepSessionConfig = Pick<StepFile['build'], 'model' | 'effort' | 'limitSeconds'>;
type ReviewConfig = StepFile['reviews'][number];
type ScoutConfig = StepFile['scouts'][number];

interface ReviewOutcome extends PlayedSession {
  config: ReviewConfig;
  verdict: Awaited<ReturnType<typeof verdictOf>>;
  native?: OpenAIReviewOutcome;
}

/**
 * Ce qui juge le verdict d'une revue : les critères de l'étape, les écarts déclarés par la construction, la lecture du
 * worktree et celle des commits de départ de la passe et de l'étape, le nombre de rejeux qu'une revue peut demander, et le
 * rejeu d'un scénario cité (`undefined` quand l'étape ne nomme pas de lanceur).
 */
interface VerdictContext {
  readonly change?: TreeChange | undefined;
  readonly acceptance: readonly string[];
  readonly claims: readonly string[];
  readonly read: SourceReader;
  readonly base: SourceReader;
  readonly origin: SourceReader;
  readonly locate: (path: string) => string | undefined;
  readonly cap: number;
  readonly replay:
    ((target: string) => Promise<{ command: readonly string[]; outcome: CheckOutcome }>) | undefined;
}

/** A native read-only review retains observed identity and usage; the same host verdict verifier judges its answer. */
async function playOpenAIReview(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: Extract<ReviewConfig, { provider: 'openai' }>,
  brief: string,
  launcher: Readonly<Record<string, string>>,
  reviewChange: TreeChange,
): Promise<OpenAIReviewOutcome> {
  if (!deps.reviewNative) throw new Refusal('STEP_REVIEW_PROVIDER_UNAVAILABLE');
  const definition = parseTool(JSON.parse(launcher['review.json']!));
  const stream = join(outputs.streams, diskName(`review.${config.name}.stream.jsonl`));
  deps.writeFile(stream, '');
  const result = await deps.reviewNative({
    config,
    systemPrompt: launcher[definition.launcherPromptFile]!,
    worktree: deps.root(),
    brief,
    maxBytes: definition.authProxy.policy.maxBodyBytes,
    reviewSchema: verdictJsonSchema(),
    reviewChange,
    onOutput: (chunk) => deps.appendFile(stream, chunk),
  });
  if (
    result.provider !== 'openai' ||
    result.receipts.some(
      (receipt, index) => receipt.model !== config.model || receipt.request !== index + 1,
    ) ||
    (result.measure.completed &&
      (!result.sessionId ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(result.sessionId) ||
        (result.backend === 'responses'
          ? !answeredInFull(result.receipts)
          : result.receipts.length === 0 ||
            result.receipts.some((receipt) => receipt.terminal !== 'completed'))))
  )
    throw Error('STEP_REVIEW_PROVIDER_EVIDENCE');
  const { report: _report, structuredOutput: _structured, ...metrics } = result.measure;
  retain(
    deps,
    outputs,
    'review.measure',
    config.name,
    json({ ...metrics, costUsd: sessionCost(metrics), exitCode: result.exitCode, stopped: result.stopped }),
  );
  return result;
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
  launcher: Readonly<Record<string, string>>,
): Promise<ReviewOutcome> {
  const brief = rubric === undefined ? common : `${common.trimEnd()}\n\n${renderRubric(rubric)}`;
  if (rubric !== undefined) retain(deps, outputs, 'review.dimension', config.name, brief);
  const native =
    config.provider === 'openai'
      ? await playOpenAIReview(deps, outputs, config, brief, launcher, context.change!)
      : undefined;
  const session =
    native ??
    (await play(
      deps,
      outputs,
      { role: 'review', name: config.name },
      'review.json',
      config,
      ['--json-schema', verdictJsonSchema()],
      brief,
    ));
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
            const { command, outcome } = await context.replay!(target);
            const { exitCode, stopped, cut, output } = outcome;
            recordedReplays.push({ finding, command, exitCode, stopped, cut, output });
            return outcome;
          }),
      })
    : invalid('la session n’a pas abouti');
  if (recordedReplays.length > 0) retain(deps, outputs, 'review.replay', config.name, json(recordedReplays));
  retain(deps, outputs, 'review.verdict', config.name, json(verdict.file));
  return { config, verdict, ...session, ...(native && { native }) };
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
  /** La session qui a inventé les entrées ; absente quand la configuration de l'exécuteur avait changé. */
  session?: PlayedSession;
  /** Un fichier de `runnerFiles` n'était plus celui du départ : ni session ni entrée. */
  runnerChanged: boolean;
  /** La sortie de la session a passé le schéma et les vérifications de l'hôte. */
  received: boolean;
  /** Chaque entrée jouée, dans l'ordre de la sortie. */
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
 * Les entrées inventées (§4). D'abord, les fichiers de configuration de l'exécuteur (`runnerFiles`) sont relus et
 * comparés au texte lu au départ de l'étape : si la construction en a changé un, rien n'est joué, pas même la session.
 * Sinon une session neuve, sous le profil en lecture seule, reçoit le brief de l'étape suivi de la demande de l'hôte et
 * rend ses entrées ; l'hôte les reçoit (`receiveFreshInputs`), écrit le scénario de chacune dans son gabarit, les pose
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
    return { config, runnerChanged: true, received: false, played: [] };
  }
  const forFresh = `${brief.trimEnd()}\n\n${renderFreshRequest(config.count, commit)}`;
  retain(deps, outputs, 'fresh.brief', undefined, forFresh);
  const session = await play(
    deps,
    outputs,
    { role: 'fresh' },
    'fresh.json',
    config,
    ['--json-schema', JSON.stringify(JSON.parse(schema))],
    forFresh,
  );
  const received = sessionSucceeded(session)
    ? receiveFreshInputs(session.measure.structuredOutput, config.count, deps.readSource)
    : 'la session n’a pas abouti';
  if (typeof received === 'string') {
    retain(deps, outputs, 'fresh.inputs', undefined, json({ invalid: received }));
    return { config, session, runnerChanged: false, received: false, played: [] };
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
      // Le validateur d'abord, s'il y en a un : une entrée qu'il ne laisse pas passer n'est pas jouée.
      const validation =
        config.validate === undefined
          ? undefined
          : await playCheck(
              deps,
              outputs,
              {
                name: id,
                command: [...config.validate.command, path],
                limitSeconds: config.validate.limitSeconds,
              },
              'fresh.validate',
              stage.folder,
            );
      const refused = validation === undefined ? undefined : validationOutcome(validation);
      const run =
        refused === undefined
          ? await playCheck(
              deps,
              outputs,
              {
                name: id,
                command: [...config.runner.command, path],
                limitSeconds: config.runner.limitSeconds,
              },
              'fresh',
              stage.folder,
            )
          : undefined;
      const { input, expected } = received.inputs[index]!;
      played.push({
        id,
        outcome: run === undefined ? refused! : runOutcome(run),
        durationSeconds: (validation?.durationSeconds ?? 0) + (run?.durationSeconds ?? 0),
        title: input.title,
        expected,
      });
    }
  } finally {
    stage.remove();
  }
  return { config, session, runnerChanged: false, received: true, played };
}

interface ScoutOutcome extends PlayedSession {
  config: ScoutConfig;
  /** Le flux a abouti et le processus s'est terminé normalement avec le code 0. */
  completed: boolean;
  verified: Fact[];
  rejected: number;
  open: number;
}

/**
 * Un éclaireur : sa session, puis ses faits, que l'hôte vérifie en lisant les fichiers. Une session qui n'a pas abouti,
 * arrêtée à sa limite, sans sortie structurée ou à la sortie refusée par le schéma ne donne aucun fait.
 */
async function scout(
  deps: StepDependencies,
  outputs: StepOutputs,
  config: ScoutConfig,
  question: string,
): Promise<ScoutOutcome> {
  const session = await play(
    deps,
    outputs,
    { role: 'scout', name: config.name },
    'scout.json',
    config,
    ['--json-schema', factsJsonSchema()],
    question,
  );
  const completed = sessionSucceeded(session);
  const none = { config, ...session, completed, verified: [], rejected: 0, open: 0 };
  const writeInvalid = (why: string): ScoutOutcome => {
    retain(deps, outputs, 'scout.facts', config.name, json({ invalid: why }));
    return none;
  };
  if (!completed) return writeInvalid('la session n’a pas abouti');
  if (session.measure.structuredOutput === undefined) {
    return writeInvalid('la session n’a donné aucune sortie structurée');
  }
  const parsed = factsSchemaResult(session.measure.structuredOutput);
  if (typeof parsed === 'string') return writeInvalid(parsed);
  const { verified, rejected } = verifyFacts(parsed.facts, deps.readSource);
  retain(deps, outputs, 'scout.facts', config.name, json({ verified, rejected, open: parsed.open }));
  return {
    config,
    ...session,
    completed,
    verified,
    rejected: rejected.length,
    open: parsed.open.length,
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
 * sans processus ; puis chaque scénario cité est rejoué, l'un après l'autre, et le premier qui n'a pas échoué invalide
 * le verdict.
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
  /** The lines it cites that the host found only at a commit (`committedLines`); none if refused. */
  committed?: CommittedLine[];
}> {
  if (output === undefined) return invalid('la session n’a donné aucune sortie structurée');
  let verdict: ReturnType<typeof parseReviewVerdict>;
  try {
    verdict = parseReviewVerdict(output);
  } catch (error) {
    return invalid(issues(error as z.ZodError));
  }
  // Un verdict qui ne rend pas exactement les critères de l'étape ou les écarts déclarés, ou qui cite une preuve absente, est invalide.
  const trees = { built: context.read, base: context.base, origin: context.origin };
  const refused =
    criteriaRefusal(verdict, context.acceptance, trees) ?? claimsRefusal(verdict, context.claims, trees);
  if (refused !== undefined) return invalid(refused);
  const planned = findingsReplays(verdict, context, context.cap);
  if ('refused' in planned) return invalid(planned.refused);
  for (const { finding, target } of planned.replays) {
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
    scenarios: planned.replays.length,
    committed: committedLines(verdict, trees),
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
 * vérifiés. Sans skill, le brief est celui d'avant elles, octet pour octet (le rejeu d'un spécimen n'en donne pas).
 */
export const buildBrief = (
  brief: string,
  verified: readonly Fact[],
  errors?: string,
  skills: TargetSkills = 'none',
): string =>
  withBlocks(brief, [
    errors,
    renderTargetSkills(skills),
    verified.length === 0 ? undefined : renderFacts(verified),
  ]);

/** Ce qu'une session laisse à l'enregistrement : ses mesures, et ni son rapport ni sa sortie. */
function recorded(
  role: RecordedSession['role'],
  config: RecordedSession['config'],
  { measure, exitCode, stopped }: PlayedSession,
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
  return readStepLauncher(readLauncher, step).launcher;
}

function readStepLauncher(readLauncher: StepDependencies['readLauncher'], step: StepFile) {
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
  if (step.build.provider === 'openai' || step.reviews.some((reviewer) => reviewer.provider === 'openai')) {
    for (const asset of [
      'docker/isolation.json',
      'docker/app-server.py',
      'docker/codex-guest.py',
      'docker/install-kit.py',
      'docker/delta.py',
      'docker/arm64.json',
      'docker/arm64.dockerfile',
      'docker/portable.py',
    ])
      files.set(asset, readLauncher(asset));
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
  // Le programme qui juge le changement est celui du lanceur, avec l'environnement fermé qu'il donne à git.
  if (step.checks.some(({ command }) => readsChange(command)))
    for (const file of [changeCheck(), 'src/change-check.ts', 'git-closed.json'])
      files.set(file, readLauncher(file));
  // Admission and execution read the same bytes. Build cannot change either the triggers
  // that defer a journal entry or the suites that verify its starting tree.
  const config = step.build.provider === 'openai' && step.checks.find(hostScenarios);
  let supplement: Supplement | undefined;
  if (config) {
    const path = 'scenario-suites.json';
    try {
      const text = readLauncher(path);
      supplement = { config, ...parseScenarioSuites(text) };
      files.set(path, text);
    } catch {
      throw new Refusal('STEP_SCENARIO_SUITES_INVALID');
    }
  }
  const launcher = Object.fromEntries(
    [...files.keys()].sort().map((file) => [file, files.get(file) as string]),
  );
  return { launcher, supplement };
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
function replayer(
  deps: StepDependencies,
  policy: NonNullable<StepFile['replay']>,
): (target: string) => Promise<{ command: readonly string[]; outcome: CheckOutcome }> {
  let queue: Promise<unknown> = Promise.resolve();
  return (target) => {
    const run = queue.then(async () => {
      const command = [...policy.command, target];
      const outcome = await deps.check(command, policy.limitSeconds);
      return { command, outcome };
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

/**
 * Le texte, lu dans le worktree au départ de l'étape, de chaque fichier de configuration de l'exécuteur des entrées
 * inventées (`runnerFiles`), par chemin ; vide quand l'étape n'en joue pas. Un fichier que l'hôte ne lit pas refuse
 * l'étape avant toute session.
 */
/** Les caractères au plus de ce que git a dit qu'un refus montre. */
const GIT_SAID_MAX = 512;

/**
 * La lecture du commit d'où la passe part, que l'empreinte a fixé, pour les lignes qu'une revue cite (journal, §287) :
 * son arbre est listé ici, avant toute session, pour qu'un échec de git ne coûte aucune session payée.
 */
function readStartingTree(deps: StepDependencies, commit: string): (path: string) => string | undefined {
  try {
    return deps.readCommitted(commit);
  } catch (error) {
    // Ce que git a dit (`cause` de `hostGit`), borné et sur une ligne de JSON où tout caractère invisible est échappé.
    const said = String((error as Error).cause).slice(0, GIT_SAID_MAX);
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

/**
 * Une étape ; son code de sortie : celui de son issue (`exitOf` : 0, 1 quand elle est refusée, 75 quand un contrôle n'a
 * rien établi), ou 2 (refus avant la passe, échec de l'outil).
 */
export async function runStep(deps: StepDependencies): Promise<number> {
  try {
    const { folder, step, raw, brief, questions, inputs } = readStep(deps);
    if (
      step.reviews.some((config) => config.provider === 'openai') &&
      (!deps.reviewNative || !deps.reviewNativeReady)
    )
      throw new Refusal('STEP_REVIEW_PROVIDER_UNAVAILABLE');
    // Avant le nom de l'étape et avant toute session : une étape se lance de la racine de son worktree, ou se refuse.
    const worktree = deps.root();
    // `resolve` : le dossier `/x/demo/.` est le dossier `demo`.
    const name = basename(resolve(folder));
    if (!isStepName(name))
      throw new Refusal(`le nom de l'étape doit suivre ^[a-z][a-z0-9-]{0,31}$ : ${name}`);
    if (deps.steps.exists(name)) throw new Refusal(`l'étape ${name} a déjà un dossier dans steps/`);
    // Pris avant toute session, et les textes lus ici sont ceux que l'hôte publiera : jamais relus à la fin.
    const tree = deps.fingerprint();
    // La branche que la passe avancera, et un départ propre : refusés avant toute session.
    const branch = admitPass(deps.repository, tree);
    const { base, text: baseText } = readBase(deps);
    // Stryker disable next-line ArrayDeclaration: équivalent: « Stryker was here » ne suit pas l'expression d'une étiquette, aucune entrée ne la porte.
    const tags = step.tags ?? [];
    const errors = (phase: Phase) => renderErrors(base, phase, tags);
    const shown = (phase: Phase) => selectEntries(base, phase, tags).shown.map(({ id }) => id);
    const { launcher, supplement } = readStepLauncher(deps.readLauncher, step);
    const rubrics = readRubrics(launcher, step);
    const startedAt = deps.date();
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
    // The native review account must be locally present before paying for any session.
    for (const config of step.reviews) {
      if (config.provider !== 'openai') continue;
      const accountReady = await deps.reviewNativeReady!(config);
      if (provedIn('planning_route')('admission', { selected: true, accountReady }) !== 'admitted')
        throw new Refusal('STEP_REVIEW_ACCOUNT_UNAVAILABLE');
    }
    // Après l'admission, qui lie la cible, et avant toute session : la barre des revues ne vient jamais d'un arbre que
    // la construction a écrit.
    const policy = readPolicy(deps, step);
    // Lues pour la construction, qu'il y ait des revues ou non ; jamais dans l'arbre que la construction écrira.
    const skills = deps.targetSkills();
    const reporting = reportInputs(deps);
    if (typeof reporting === 'string') throw new Refusal(reporting);
    const startingTree = readStartingTree(deps, tree.commit);
    // Le commit d'où est partie la première passe : lu avant toute session, lui aussi.
    const origin = stepOrigin(tree.commit, step.pass, startingTree);
    if (origin === undefined) throw new Refusal('STEP_ORIGIN_UNREADABLE');
    // Listé lui aussi avant toute session : une ligne retirée par une passe d'avant n'est plus que là.
    const originTree = origin === tree.commit ? noTree : readStartingTree(deps, origin);
    deps.steps.prepare();
    const state = deps.store.reserve(name, { intake: folder, worktree });
    const outputs: StepOutputs = { state, streams: deps.streams(name) };
    const scoutOutcomes = await playBounded(step.scouts, step.parallel, (config, index) =>
      scout(deps, outputs, config, withBlocks(questions[index] as string, [errors('scout')])),
    );
    const scouts = Object.fromEntries(
      scoutOutcomes.map(({ config, measure, completed, exitCode, verified, rejected, open }) => [
        config.name,
        {
          model: config.model,
          completed,
          exitCode,
          verified: verified.length,
          rejected,
          open,
          costUsd: sessionCost(measure),
          costByModel: measure.costByModel,
        },
      ]),
    );
    const verifiedFacts = scoutOutcomes.flatMap(({ verified }) => verified);
    const dockerTarget = deps.dockerTarget?.();
    const selected = supplement?.repository === dockerTarget ? supplement : undefined;
    const journal = selected ? plannedJournalPaths(brief, selected.rules) : [];
    const verification = selected
      ? await correctionChecks(deps, step, origin, tree.tree, selected)
      : undefined;
    const forBuild = withBlocks(buildBrief(brief, verifiedFacts, errors('build'), skills), [
      journalGuidance(journal, verification !== undefined),
      verification,
    ]);
    retain(deps, outputs, 'build.brief', undefined, forBuild);
    const definition = parseTool(JSON.parse(launcher['code.json']!));
    const stream = join(outputs.streams, 'build.stream.jsonl');
    deps.writeFile(stream, '');
    const build = await deps.builder.build({
      config: step.build,
      systemPrompt: launcher[definition.launcherPromptFile]!,
      worktree,
      brief: forBuild,
      maxBytes: definition.authProxy.policy.maxBodyBytes,
      onOutput: (chunk) => deps.appendFile(stream, chunk),
    });
    if (build.provider !== (step.build.provider ?? DEFAULT_SESSION_PROVIDER)) throw Error('BUILDER_PROVIDER');
    const { report, structuredOutput: _structured, ...metrics } = build.measure;
    retain(
      deps,
      outputs,
      'build.measure',
      undefined,
      json({
        ...metrics,
        // Une construction OpenAI ne lit aucun résultat Claude (`openai-builder.ts`) : son coût est inconnu.
        costUsd: sessionCost(metrics),
        exitCode: build.exitCode,
        stopped: build.stopped,
      }),
    );
    retain(deps, outputs, 'build.report', undefined, report);
    const built = sessionSucceeded(build);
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
    // Le changement que les contrôles jugent et que les revues reçoivent, depuis la première passe : ce qu'une passe
    // refusée a laissé est livré avec celle-ci. La passe ne commite que cet arbre-là.
    const change = built ? deps.change(origin) : undefined;
    if (change && journal.length) {
      const current = origin === tree.commit ? change : deps.change(tree.commit);
      if (current.tree !== change.tree) throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
      requireJournalAddition(journal, verification !== undefined, current);
    }
    // Un contrôle et une revue reçoivent ces chemins.
    for (const { path } of change?.files ?? []) refuseNamedCredential(path);
    const checkedTree = step.acceptanceChecks ? change?.tree : undefined;
    // Aucun contrôle n'est joué sans changement.
    const outcomeOf = (report: CheckReport) => checkOutcome(report, change!.tree);
    if (built) {
      for (const config of step.checks) {
        const report = await playCheck(deps, outputs, config, 'check', undefined, change, selected);
        if (deps.fingerprint().tree !== change!.tree) throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
        played.push(report);
        if (outcomeOf(report) !== 'passed') break;
      }
    }
    const checked = played.every((report) => outcomeOf(report) === 'passed');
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
      change && {
        ...change,
        pass: step.pass?.number,
        checked: step.checks.length > 0,
        docker: dockerTarget !== undefined && step.reviews.every(({ provider }) => provider === 'openai'),
      },
    );
    if (verified) retain(deps, outputs, 'review.brief', undefined, forReviews);
    const context: VerdictContext = {
      change,
      acceptance: step.acceptance ?? [],
      claims: given.map(({ id }) => id),
      read: deps.readSource,
      // Le commit que l'empreinte de départ a pris, que l'admission lie : jamais un `HEAD` relu après les sessions.
      base: startingTree,
      origin: originTree,
      locate: deps.locateSource,
      // Sans lanceur, aucun rejeu n'est possible : chaque scénario cité est refusé comme non joué, sans plafond à vérifier.
      cap: step.replay?.maxPerReview ?? Number.POSITIVE_INFINITY,
      replay: step.replay && replayer(deps, step.replay),
    };
    const outcomes = verified
      ? await playBounded(step.reviews, step.parallel, (config) =>
          review(deps, outputs, config, forReviews, rubrics.get(config.name), context, launcher),
        )
      : [];
    const checks = Object.fromEntries(
      played.map((report) => [
        report.name,
        {
          exitCode: report.exitCode,
          stopped: report.stopped,
          durationSeconds: report.durationSeconds,
          ...saidBy(outcomeOf(report)),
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
      ...scoutOutcomes.map(({ measure }) => measure),
      build.measure,
      ...(fresh?.session === undefined ? [] : [fresh.session.measure]),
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
        ...scoutOutcomes.map((scout) => recorded('scout', scout.config, scout, scout.config.name)),
        {
          ...recorded('build', step.build, build),
          provider: build.provider,
          ...(build.provider === 'openai'
            ? {
                backend: build.backend,
                billing: build.billing,
                sessionId: build.sessionId,
                client: build.client,
                usage: {
                  inputTokens: observedTokens(build.receipts, 'inputTokens'),
                  outputTokens: observedTokens(build.receipts, 'outputTokens'),
                },
                responses: build.receipts,
              }
            : {}),
        },
        ...(fresh?.session === undefined ? [] : [recorded('fresh', fresh.config, fresh.session)]),
        ...outcomes.map((review) => ({
          ...recorded('review', review.config, review, review.config.name),
          ...(review.native && {
            provider: review.native.provider,
            backend: review.native.backend,
            billing: review.native.billing,
            client: review.native.client,
            sessionId: review.native.sessionId,
            usage: {
              inputTokens: observedTokens(review.native.receipts, 'inputTokens'),
              outputTokens: observedTokens(review.native.receipts, 'outputTokens'),
            },
            responses: review.native.receipts,
          }),
        })),
      ],
      checks: played.map((report) => ({
        name: report.name,
        ...saidBy(outcomeOf(report)),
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
        ...reviewStatuses(verdict),
      })),
      outcome: passOutcome(
        played.map(outcomeOf),
        !verified || unreviewed || outcomes.some(({ verdict }) => verdict.blocks),
      ),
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
      committed: outcomes
        .map(({ verdict }) => verdict.committed)
        .filter((lines) => lines !== undefined)
        .flat(),
    });
    // Relu par son propre schéma : ce que la porte refuserait n'entre pas dans le worktree.
    const recordText = json(stepRecordSchema().parse(record));
    const published = { ...inputs, 'record.json': recordText, [REPORT_DOCUMENT]: reportText };
    // Save the witnessed tree for comparison with the final Git object. Reviews
    // and fresh-input sessions cannot substitute a different candidate either.
    if (change !== undefined && deps.fingerprint(true).tree !== change.tree)
      throw new PassRefusal('PASS_CHECKED_TREE_CHANGED');
    deps.steps.publish(name, published);
    // L'empreinte de fin met le travail de la passe et son dossier dans le magasin d'objets ; l'hôte en fait le commit.
    const commit = commitPass(deps.repository, {
      name,
      branch,
      start: tree,
      end: deps.fingerprint(true),
      checkedTree: change?.tree,
      published,
      record: recordText,
      seconds: Math.floor(startedAt.getTime() / 1000),
      beforeAdvance(commit) {
        // A Docker draft must match the commit and public record that commitPass verified in Git.
        // This proof grants neither another pass after success nor approval of a pull request.
        const keepProof =
          (build.provider === 'openai' && build.backend === 'docker') ||
          checkedTree !== undefined ||
          record.outcome !== 'passed' ||
          record.reviews.some(({ criteria }) => criteria !== undefined);
        if (!keepProof) return;
        outputs.state.record('pass.commit', undefined, json({ commit, record_sha256: sha256(recordText) }));
      },
    });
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
              ...(fresh.session === undefined
                ? {}
                : {
                    completed: fresh.session.measure.completed,
                    exitCode: fresh.session.exitCode,
                    costUsd: sessionCost(fresh.session.measure),
                    costByModel: fresh.session.measure.costByModel,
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
      costUsd: totalCost(measures.map(sessionCost)),
      costByModel: sumByModel(measures.map((measure) => measure.costByModel)),
      record: `steps/${name}/record.json`,
      commit,
      ...(unreviewed ? { refusal: 'STEP_CLAIMS_UNREVIEWED' } : {}),
    };
    if (unreviewed) deps.stderr.write('architect-os step: STEP_CLAIMS_UNREVIEWED\n');
    if (record.outcome === 'not_established')
      deps.stderr.write(
        `architect-os step: the check ${played.at(-1)!.name} ended before it could judge the change: the pass is neither accepted nor refused, and no review read it.\n`,
      );
    // Des nombres, des noms de l'hôte et des codes : aucun texte d'un modèle n'est dans cette ligne (journal §285).
    deps.stdout.write(`${JSON.stringify(summary)}\n`);
    return exitOf(record.outcome);
  } catch (error) {
    if (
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
 * Un contrôle réel, sur un `SandboxRunner` : le profil `checker` dans `cwd`, l'entrée close après `input`, les deux sorties
 * mêlées dans l'ordre d'arrivée et gardées par leur fin (`outputTail`) ; rendu quand le processus a fini et que ses
 * sorties sont closes. La limite borne les deux : elle arrête le groupe et ferme les sorties, qu'un descendant sorti du
 * groupe (sa propre session) tiendrait ouvertes après la fin du processus. Le minuteur est annulé quand tout a fini
 * avant elle.
 */
export function sandboxCheck(
  runner: SandboxRunner,
  cwd: string,
  schedule: (fire: () => void, ms: number) => () => void = timer,
  input = '',
): StepCheck {
  return async (command, limitSeconds) => {
    const sandbox = await runner.start({ profile: 'checker', cwd, command });
    sandbox.stdin.end(input);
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
 * La lecture d'un fichier du worktree où l'étape tourne : le chemin est résolu depuis `cwd`, et rien n'est lu si le
 * chemin réel du fichier (liens suivis) n'est pas un fichier ordinaire sous le chemin réel de `cwd`.
 */
/**
 * Au plus 1 Mio par fichier cité : un fait d'éclaireur ou une preuve de critère (R2) cite une ligne de code, et un
 * fichier plus grand, que le constructeur a pu écrire, ne coûte pas sa taille à l'hôte à chaque citation.
 */
export const SOURCE_MAX_BYTES = 1_048_576;

/**
 * Le chemin d'un fichier ordinaire du worktree, relatif à sa racine, tel que le système de fichiers le nomme :
 * `realpathSync.native` suit les liens et rend la casse du disque (un volume macOS ne la distingue pas, mesuré) ;
 * `undefined` pour ce qui est absent, hors du worktree ou n'est pas un fichier. C'est ce nom que le rejeu passe au lanceur.
 */
const sourceLocator =
  (cwd: string) =>
  (path: string): string | undefined => {
    try {
      const root = realpathSync.native(cwd);
      const real = realpathSync.native(resolve(cwd, path));
      if (real.startsWith(root + sep) && statSync(real).isFile())
        return relative(root, real).split(sep).join('/');
    } catch {
      // Absent, ou illisible pour ce processus.
    }
    return undefined;
  };

export const sourceReader =
  (cwd: string) =>
  (path: string): string | undefined => {
    try {
      const real = realpathSync(resolve(cwd, path));
      const stats = statSync(real);
      if (real.startsWith(realpathSync(cwd) + sep) && stats.isFile() && stats.size <= SOURCE_MAX_BYTES)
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
 * worktree, sans suivre aucun lien symbolique ni dans le chemin ni dans ses dossiers parents, borné à `SOURCE_MAX_BYTES`.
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
        stats.size <= SOURCE_MAX_BYTES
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
 * Les variables du lanceur pour un contrôle : `inputs` quand il lit la pose des entrées inventées (sans elle, le profil
 * `checker` lit le worktree par `${inputs}`), `launcher`, le dossier figé à l'admission, quand il joue un de ses programmes.
 */
export function checkVariables(inputs: string | undefined, launcher?: string): Record<string, string> {
  return { ...(inputs === undefined ? {} : { inputs }), ...(launcher === undefined ? {} : { launcher }) };
}

/**
 * Ce que l'hôte écrit sur l'entrée d'un contrôle commencé à `now` : le changement et ce qu'il lui accorde, pour le
 * programme du lanceur qui le juge ; rien pour tout autre.
 */
export function checkInput(
  command: readonly string[],
  limitSeconds: number,
  change: TreeChange | undefined,
  now: number,
): string {
  if (change === undefined || !readsChange(command)) return '';
  const facts: ChangeFacts = {
    ...change,
    deadline: now + limitSeconds * 1000,
    modules: resolve(PKG, '..', '..', 'node_modules'),
    outputBytes: outputBound(),
  };
  return JSON.stringify(facts);
}

/** Les dépendances réelles : les fichiers du disque, les sessions sous srt, les flux du processus. */
export function stepDependencies(
  proc: CodeProcess,
  buildSubscription = buildOpenAIStep,
  launcherCredential?: CodeToolDependencies['credential'],
  direct?: ResponsesAgent,
): StepDependencies {
  if (direct && launcherCredential) throw new Refusal('STEP_NATIVE_BACKEND_NOT_ADMITTED');
  const cwd = proc.env['INIT_CWD'] ?? proc.cwd();
  const root = (): string => rootOf(cwd);
  const readLauncher = (file: string) => readFileSync(join(PKG, file), 'utf8');
  let snapshot: ReturnType<typeof freezeStepLauncher> | undefined;
  let target: AdmittedTarget | undefined;
  let nativeBackend: 'docker' | undefined;
  let nativePolicy: string | undefined;
  let dockerCheckout: string | undefined;
  let policy: ReturnType<typeof parseStepAdmissionPayload>['manifest']['policy_skills'];
  function admittedRoot() {
    if (!snapshot) throw new Refusal('STEP_ADMISSION_REQUIRED');
    return snapshot.dir;
  }
  const launch = codeToolSession((tool) =>
    processDependencies(proc, isatty, tool, admittedRoot(), undefined, launcherCredential),
  );
  const playDirect =
    direct &&
    ((request: BuildRequest | OpenAIReviewRequest) => {
      const launcher = admittedRoot();
      if (request.worktree !== root()) throw new Refusal('STEP_NATIVE_BACKEND_NOT_ADMITTED');
      return direct.play(request, sessionPlace(proc, launcher));
    });
  const store = fileStepStore(proc.env);
  return {
    folderArguments: proc.argv.slice(2),
    readFile: readStepFolderFile,
    readSource: sourceReader(cwd),
    readCommitted: (commit) => committedSourceReader(root(), commit, SOURCE_MAX_BYTES),
    locateSource: sourceLocator(cwd),
    readRunnerFile: runnerFileReader(cwd),
    store,
    streams: (name) => store.streams(name),
    run: (name) => store.run(name),
    writeFile: (path, content) => writeFileSync(path, content, { flag: 'wx', mode: 0o600 }),
    appendFile: (path, content) => {
      const descriptor = openSync(path, constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW);
      try {
        appendFileSync(descriptor, content);
      } finally {
        closeSync(descriptor);
      }
    },
    session: launch,
    builder: playDirect
      ? { build: playDirect }
      : {
          build: (request) =>
            request.config.provider === 'openai'
              ? buildSubscription(
                  request,
                  admittedRoot(),
                  PKG,
                  proc.env.ARCHITECT_OS_RUNTIME_ROOT!,
                  undefined,
                  undefined,
                  nativeBackend,
                  nativePolicy,
                )
              : new ClaudeBuilder(launch).build(request),
        },
    reviewNativeReady: direct
      ? (config) => {
          admittedRoot();
          return direct.ready(config);
        }
      : (config) =>
          openaiReviewReady(
            config,
            admittedRoot(),
            proc.env.ARCHITECT_OS_RUNTIME_ROOT!,
            undefined,
            nativeBackend,
            nativePolicy,
          ),
    reviewNative:
      playDirect ??
      ((request) =>
        reviewOpenAIStep(
          request,
          admittedRoot(),
          PKG,
          proc.env.ARCHITECT_OS_RUNTIME_ROOT!,
          undefined,
          undefined,
          nativeBackend,
          nativePolicy,
        )),
    check: (command, limitSeconds, inputs, change) => {
      const variables = checkVariables(inputs, readsChange(command) ? admittedRoot() : undefined);
      const runner = new SrtSandboxRunner(srtOptions(proc, variables, admittedRoot()));
      const input = checkInput(command, limitSeconds, change, Date.now());
      return sandboxCheck(runner, cwd, undefined, input)(command, limitSeconds);
    },
    now: () => Date.now(),
    date: () => new Date(),
    root,
    fingerprint: (writeObjects) => (writeObjects ? writeTreeFingerprint(root()) : fingerprintTree(root())),
    change: (start) => readChange(root(), start),
    readLauncher,
    planForm: () => readPlanFormText(),
    deliveryDemands: () => {
      const admitted = target;
      if (admitted === undefined) throw new Refusal('STEP_ADMISSION_REQUIRED');
      return admittedDemands(admitted);
    },
    dockerTarget: () => dockerCheckout,
    admit: (subject) => {
      // L'autorité et le checkout du lanceur sont ceux de ce paquet (`LAUNCHER_CHECKOUT`), que le lecteur prend de lui-même.
      const receipt = readStepAdmission(proc.env.ARCHITECT_OS_STEP_EVIDENCE, root());
      const digest = requireStepAdmission(receipt, subject);
      // `requireStepAdmission` vient d'accepter ce reçu par le schéma même de cette lecture.
      const payload = parseStepAdmissionPayload((receipt as { payload: unknown }).payload);
      const nativeProofs = payload.specimens.filter((s) => s.model.provider === 'openai');
      if (direct) {
        // requireStepAdmission checks every role and only allows native backends for OpenAI.
        // The schema requires a nonempty set with one shared digest, present iff every backend is Responses.
        const client = payload.specimens[0]!.native_client_sha256;
        if (client === undefined || client !== direct.client.sha256)
          throw new Refusal('STEP_NATIVE_BACKEND_NOT_ADMITTED');
      } else if (nativeProofs.length > 0) {
        // Check every OpenAI role against the same host, then pin it through the actual account opens.
        const host = provenNativeHost(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, nativeProofs);
        if (!host) throw new Refusal('STEP_NATIVE_BACKEND_NOT_ADMITTED');
        nativePolicy = host.policy;
        nativeBackend = host.backend;
      }
      // Commit host state only once every input of this admission holds.
      snapshot = freezeStepLauncher(subject.launcher, root());
      target = payload.target;
      dockerCheckout =
        nativeBackend === 'docker' && subject.step.build.provider === 'openai'
          ? target.repository
          : undefined;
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
  };
}
