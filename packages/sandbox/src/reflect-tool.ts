// `npm run reflect -- <étape>` : le pas de réflexion (docs/design/orchestration-fable-5-2.md, §4). L'hôte lit une étape
// refusée (son dossier `steps/<nom>/`, les verdicts et les contrôles en échec qu'elle a gardés sous la racine admise),
// la donne à une session en lecture seule (`reflect.json`, profil `reviewer`, modèle de la `reflection` de son
// `step.json`), valide sa sortie structurée et réécrit la base d'erreurs du worktree. La session n'écrit rien : ni la
// base, ni un identifiant, ni le nom d'une étape. `reflect.ts` ne fait que lui passer le processus.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import { PKG, failureReporter, type CodeProcess } from './code-tool.js';
import type { StepSession } from './builder.js';
import {
  ERROR_BASE_PATH,
  MAX_ENTRIES,
  MAX_REFLECTED,
  readErrorBase,
  serializeErrorBase,
} from './error-base.js';
import { measureSession, sessionCost } from './measure.js';
import {
  applyReflection,
  keptFor,
  parsed,
  reflectionJsonSchema,
  reflectionSchema,
  renderMaterial,
  sourcesOf,
} from './reflection.js';
import {
  fileErrorBaseStore,
  fileReflectionSources,
  type ErrorBaseStore,
  type ReflectionSources,
} from './reflection-ports.js';
import { passed } from './step-checks.js';
import { quoted } from './quoted.js';
import { stepFileSchema } from './step-file.js';
import { isStepName, sha256, stepRecordSchema } from './step-record.js';
import { codeToolSession, rootOf, SESSION_ARGUMENTS, toolDependencies } from './step-tool.js';

export interface ReflectDependencies {
  /** Les arguments après le nom du script. */
  readonly arguments: readonly string[];
  readonly sources: ReflectionSources;
  readonly store: ErrorBaseStore;
  /** L'empreinte SHA-256 du prompt système de la réflexion dans le lanceur. */
  readonly promptSha256: () => string;
  readonly session: StepSession;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** Le refus d'une réflexion : un code nommé, la base inchangée. */
class Refusal extends Error {}

/**
 * Une ligne de la sortie que lit l'opérateur. Elle porte des textes de session (un contrôle proposé, son argv), écrits
 * par `quoted` : un caractère qu'une personne ne voit pas, comme U+202E qui retourne l'ordre d'affichage, y est une
 * échappe, et la ligne se relit en la même valeur (journal §285).
 */
const json = (value: unknown): string => `${quoted(value)}\n`;

/** L'étape, sa base, son enregistrement lié à son dossier, sa session et ce qu'elle a gardé ; refuse avant toute session. */
function prepare(deps: ReflectDependencies) {
  const [step, ...others] = deps.arguments;
  if (step === undefined || others.length > 0 || !isStepName(step)) throw new Refusal('REFLECTION_ONE_STEP');
  const text = deps.store.read();
  if (text === undefined) throw new Refusal('REFLECTION_BASE_MISSING');
  const base = readErrorBase(text);
  if (typeof base === 'string') throw new Refusal('REFLECTION_BASE_REFUSED');
  if (base.reflected.includes(step)) throw new Refusal('REFLECTION_ALREADY_DONE');
  if (base.reflected.length >= MAX_REFLECTED) throw new Refusal('REFLECTION_HISTORY_FULL');
  if (base.entries.length >= MAX_ENTRIES) throw new Refusal('REFLECTION_BASE_FULL');
  const brief = deps.sources.stepFile(step, 'brief.md');
  const stepText = deps.sources.stepFile(step, 'step.json');
  const recordText = deps.sources.stepFile(step, 'record.json');
  if (brief === undefined || stepText === undefined || recordText === undefined)
    throw new Refusal('REFLECTION_STEP_MISSING');
  const record = stepRecordSchema().safeParse(parsed(recordText));
  if (
    !record.success ||
    record.data.step !== step ||
    record.data.inputs['brief.md'] !== sha256(brief) ||
    record.data.inputs['step.json'] !== sha256(stepText)
  )
    throw new Refusal('REFLECTION_RECORD_MISMATCH');
  if (record.data.outcome !== 'refused') throw new Refusal('REFLECTION_STEP_NOT_REFUSED');
  const stepFile = stepFileSchema().safeParse(parsed(stepText));
  if (!stepFile.success) throw new Refusal('REFLECTION_STEP_REFUSED');
  const session = stepFile.data.reflection;
  if (session === undefined) throw new Refusal('REFLECTION_UNCONFIGURED');
  if (record.data.kept === undefined) throw new Refusal('REFLECTION_KEPT_UNBOUND');
  const read = deps.sources.attempt(record.data.kept.run, step);
  if (read === undefined) throw new Refusal('REFLECTION_KEPT_MISSING');
  const kept = keptFor(record.data, record.data.kept.files, read);
  if (kept === undefined) throw new Refusal('REFLECTION_KEPT_MISMATCH');
  const sources = sourcesOf(record.data);
  if (sources.length === 0) throw new Refusal('REFLECTION_NOTHING_TO_READ');
  return {
    step,
    base,
    brief,
    record: record.data,
    session,
    kept,
    sources,
    promptSha256: deps.promptSha256(),
  };
}

/** Une réflexion ; son code de sortie : 0 (base réécrite), 1 (sortie invalide ou plafond atteint), 2 (refus, échec). */
export async function runReflect(deps: ReflectDependencies): Promise<number> {
  try {
    const { step, base, brief, record, session, kept, sources, promptSha256 } = prepare(deps);
    const chunks: Buffer[] = [];
    const { exitCode, stopped } = await deps.session(
      'reflect.json',
      [
        ...SESSION_ARGUMENTS,
        '--model',
        session.model,
        '--effort',
        session.effort,
        '--json-schema',
        reflectionJsonSchema(),
      ],
      renderMaterial(step, brief, record, kept, base),
      session.limitSeconds,
      (chunk) => chunks.push(Buffer.from(chunk)),
    );
    const measure = measureSession(Buffer.concat(chunks).toString());
    // Sans résultat lu, le coût de la session est inconnu : `null`, jamais zéro.
    const cost = { costUsd: sessionCost(measure), costByModel: measure.costByModel };
    const refused = (reason: string) => {
      deps.stdout.write(json({ outcome: 'invalid', step, reason, ...cost }));
      return 1;
    };
    if (!passed({ exitCode, stopped }) || !measure.completed) return refused('REFLECTION_SESSION_FAILED');
    const reflection = reflectionSchema().safeParse(measure.structuredOutput);
    if (!reflection.success) return refused('REFLECTION_OUTPUT_REFUSED');
    const applied = applyReflection(
      base,
      { step, promptSha256, model: session.model, costUsd: cost.costUsd },
      sources,
      reflection.data,
    );
    if (typeof applied === 'string') return refused(applied);
    deps.store.replace(serializeErrorBase(applied.base));
    deps.stdout.write(
      json({
        outcome: 'appended',
        step,
        appended: applied.appended,
        recurred: applied.recurred,
        rejected: applied.rejected,
        // Un contrôle proposé est un texte de session : une personne le lit avant de l'écrire dans la base et dans la
        // politique d'une étape, où il tournera sous le profil `checker`.
        owed: applied.owed,
        open: reflection.data.open.length,
        ...cost,
      }),
    );
    return 0;
  } catch (error) {
    if (error instanceof Refusal) {
      deps.stderr.write(`architect-os reflect: ${error.message}\n`);
      return 2;
    }
    return failureReporter(deps.stderr, 'reflect')(error);
  }
}

/**
 * Les dépendances réelles : la session sous srt par `reflect.json`, les sources et la base sous la racine du worktree de
 * lancement (INIT_CWD, fixé par npm, sinon le répertoire courant), cherchée à chaque lecture : hors de la racine d'un
 * worktree lié, la réflexion échoue en 2 avant toute session. `reflect.ts` exige l'admission avant d'arriver ici.
 */
export function reflectDependencies(proc: CodeProcess): ReflectDependencies {
  const worktree = () => rootOf(proc.env['INIT_CWD'] ?? proc.cwd());
  return {
    arguments: proc.argv.slice(2),
    sources: fileReflectionSources(
      worktree,
      join(proc.env.ARCHITECT_OS_RUNTIME_ROOT!, 'state', 'steps'),
      process.getuid!(),
    ),
    store: fileErrorBaseStore(() => join(worktree(), ERROR_BASE_PATH)),
    promptSha256: () => sha256(readFileSync(join(PKG, 'prompts', 'reflect.md')).toString()),
    session: codeToolSession(toolDependencies(proc)),
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}
