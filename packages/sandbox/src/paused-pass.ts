// Une passe que rien n'a jugée et qui ne peut pas finir maintenant (journal 427) : le fournisseur ne sert pas les
// sessions (limite du compte, surcharge, panne), il refuse le compte, l'hôte ne peut pas démarrer un processus isolé, ou
// la machine est reprise. Ce n'est pas une
// passe refusée : rien n'est publié ni commité. Ce qu'elle a fini est gardé, avec le travail que la construction a
// laissé, et la même passe, relancée, reprend là : aucune session finie n'est payée deux fois.
//
// Ce module tient les règles : ce qui met une passe en pause (`pausing`), ce qu'elle garde et relit (`once`, le port
// `PassJournal`), et ce que la construction reprise reçoit. Le travail lui-même est mis de côté par `pass-commit.ts`.
// L'adaptateur des fichiers est `pass-journal-file.ts` ; un même contrat les joue (pass-journal.feature).
import { z } from 'zod';
import type { StepSession } from './builder.js';
import { findWrittenCredential } from './credential-shapes.js';
import { measureSession, type SessionMeasure } from './measure.js';
import { SandboxError } from './port.js';
import { sessionWait } from './session-incident.js';
import type { StepCheck } from './step-checks.js';
import { pauseCodes, recordedSessionSchema, sha256, type PauseCode, type StepRecord } from './step-record.js';

/** Une session coupée par la pause : ce qu'elle a coûté est compté, ce qu'elle a rendu n'est pas lu. */
export interface CutSession {
  readonly exitCode: number;
  readonly stopped: boolean;
  readonly measure: SessionMeasure;
}

/**
 * La passe s'arrête et attend ; `session` est celle que la pause a coupée, absente quand aucune ne l'a été, et `reason`
 * ce que l'hôte dit d'un processus qu'il n'a pas pu démarrer.
 */
export class StepPaused extends Error {
  constructor(
    readonly code: PauseCode,
    readonly session?: CutSession,
    readonly reason?: string,
  ) {
    super(reason === undefined ? code : `${code}: ${reason}`);
  }
}

/** Ce qui a arrêté une session ou un contrôle, par oui ou par non. */
export interface StopFacts {
  /** L'hôte n'a pas pu démarrer le processus. */
  readonly hostFailed: boolean;
  /** Il a abouti. */
  readonly finished: boolean;
  /** L'API ne sert plus de modèle pour l'instant. */
  readonly modelAway: boolean;
  /** Elle refuse le compte. */
  readonly accountRefused: boolean;
  /** La fin de la machine l'a arrêté avant sa propre limite, ou ne lui laissait plus de temps. */
  readonly machineEnded: boolean;
}

/**
 * La pause que ces faits demandent, ou `undefined` : la passe continue, ou c'est son travail qui est refusé. La décision
 * seule, sans lecture ni processus (journal 427).
 */
export function pauseOf({
  hostFailed = false,
  finished = false,
  modelAway = false,
  accountRefused = false,
  machineEnded = false,
}: Partial<StopFacts>): PauseCode | undefined {
  if (hostFailed) return 'STEP_HOST_UNAVAILABLE';
  if (finished) return undefined;
  if (modelAway) return 'STEP_MODEL_UNAVAILABLE';
  if (accountRefused) return 'STEP_ACCOUNT_REFUSED';
  return machineEnded ? 'STEP_TIME_SPENT' : undefined;
}

/**
 * Les sessions et les contrôles d'une passe, sur une machine qui sera reprise dans `timeLeft()` secondes. Chacun reçoit
 * sa limite ou ce qui reste, le plus court des deux. Une session que l'API a refusée, un processus que l'hôte n'a pas pu
 * démarrer, ou que la fin de la machine a arrêté avant sa propre limite, met la passe en pause : plus rien ne démarre
 * ensuite, et ce qui tourne encore finit. Une sortie trop grande n'est pas une pause : elle vient du processus lui-même.
 */
export function pausing(
  { session, check }: { session: StepSession; check: StepCheck },
  timeLeft: () => number,
): { session: StepSession; check: StepCheck } {
  // La première pause, sans la session qu'elle a coupée : celle que dit tout ce qui aurait démarré ensuite.
  let paused: StepPaused | undefined;
  const pause = (code: PauseCode, cut?: CutSession, reason?: string): StepPaused => {
    paused ??= new StepPaused(code, undefined, reason);
    return new StepPaused(code, cut, reason);
  };
  const started = async <Ended>(run: () => Promise<Ended>): Promise<Ended> => {
    try {
      return await run();
    } catch (error) {
      const hostFailed = error instanceof SandboxError && error.code !== 'OUTPUT_TOO_LARGE';
      const code = pauseOf({ hostFailed });
      throw code === undefined ? error : pause(code, undefined, (error as SandboxError).message);
    }
  };
  const granted = (asked: number): number => {
    if (paused !== undefined) throw paused;
    const left = Math.floor(timeLeft());
    const code = pauseOf({ machineEnded: left < 1 });
    if (code !== undefined) throw pause(code);
    return Math.min(asked, left);
  };
  return {
    async session(tool, argv, brief, asked, onOutput) {
      const limit = granted(asked);
      const chunks: Buffer[] = [];
      const ended = await started(() =>
        session(tool, argv, brief, limit, (chunk) => {
          chunks.push(Buffer.from(chunk));
          onOutput(chunk);
        }),
      );
      const stream = Buffer.concat(chunks).toString();
      const measure = measureSession(stream);
      const wait = sessionWait(stream);
      const code = pauseOf({
        finished: ended.exitCode === 0 && !ended.stopped && measure.completed,
        modelAway: wait === 'model',
        accountRefused: wait === 'account',
        machineEnded: ended.stopped && limit < asked,
      });
      if (code !== undefined) throw pause(code, { ...ended, measure });
      return ended;
    },
    async check(command, asked, inputs) {
      const limit = granted(asked);
      const outcome = await started(() => check(command, limit, inputs));
      const code = pauseOf({ machineEnded: outcome.stopped && limit < asked });
      if (code !== undefined) throw pause(code);
      return outcome;
    },
  };
}

/** Ce qu'une passe en pause laisse, avec ce qu'elle a fini. */
export interface Pause {
  readonly code: PauseCode;
  /** Le départ de la passe, que la reprise garde. */
  readonly startedAt: string;
  /** Le commit du travail mis de côté (`setWorkAside`) ; absent si la construction n'a rien changé. */
  readonly work?: string | undefined;
  /** Les sessions coupées, de cette pause et des précédentes, telles que l'enregistrement de la passe les gardera. */
  readonly cut: StepRecord['sessions'];
}

export const pauseSchema = () =>
  z.strictObject({
    code: z.enum(pauseCodes()),
    startedAt: z.iso.datetime(),
    work: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .optional(),
    cut: z.array(recordedSessionSchema()),
  });

/** Ce qu'une session finie ou un contrôle joué a rendu, et l'empreinte de ce qu'il avait reçu. */
export interface KeptEffect {
  readonly given: string;
  readonly value: unknown;
}

/** Ce qu'une passe garde tant qu'elle n'est pas publiée, pour que la même passe reprenne après une pause. */
export interface PassJournal {
  /** La pause d'où cette passe reprend ; absente quand elle part du début. */
  readonly earlier: Pause | undefined;
  read(effect: string): KeptEffect | undefined;
  /** Garde un effet, à la place de celui du même nom. */
  keep(effect: string, kept: KeptEffect): void;
  /** La passe attend : la même passe, relancée, trouvera cette pause et les effets gardés. */
  pause(pause: Pause): void;
  /** La passe est publiée : il n'y a plus rien à reprendre. */
  close(): void;
}

/**
 * Une passe reprend-elle une pause ? Seulement si c'est la même passe (`passIdentity`), et si le worktree garde le travail
 * que cette pause a mis de côté. La décision seule, sans lecture (journal 427).
 */
export const takesUp = (pause: { readonly samePass: boolean; readonly sameWork: boolean }): boolean =>
  pause.samePass && pause.sameWork;

/**
 * Ce qu'une session ou un contrôle a rendu avant la pause vaut-il encore ? Seulement s'il vient des mêmes entrées, et si
 * sa forme est entière. La décision seule, sans lecture (journal 427).
 */
export const stillServes = (kept: { readonly sameInput: boolean; readonly whole: boolean }): boolean =>
  kept.sameInput && kept.whole;

/**
 * Ouvre le journal de la passe `step`. `identity` est ce qui fait que deux lancements sont la même passe
 * (`passIdentity`), et `work` le commit du travail que le worktree garde pour elle : une pause dont le travail n'est pas
 * là ne se reprend pas.
 */
export type PassJournals = (step: string, identity: string, work: string | undefined) => PassJournal;

/**
 * Ce qui fait une passe : son nom, le commit et l'arbre d'où elle part, ses entrées et les fichiers du lanceur. Ni le
 * reçu ni un chemin n'y est : une passe reprise sur une autre machine a son propre reçu, vérifié avant ceci.
 */
export function passIdentity(pass: {
  readonly step: string;
  readonly start: { readonly commit: string; readonly tree: string };
  readonly inputs: Readonly<Record<string, string>>;
  readonly launcher: Readonly<Record<string, string>>;
}): string {
  const ordered = (files: Readonly<Record<string, string>>) => Object.entries(files).sort();
  const { step, start, inputs, launcher } = pass;
  return sha256(JSON.stringify([step, start.commit, start.tree, ordered(inputs), ordered(launcher)]));
}

/**
 * Joue `run` une fois pour ce qu'il reçoit : la valeur qu'un lancement d'avant la pause a gardée sous `effect`, si elle
 * vient des mêmes entrées, sinon celle de `run`, gardée à son tour. Une valeur gardée que `schema` refuse est rejouée ;
 * une valeur qui porte une forme de secret n'est pas gardée, et serait rejouée après une pause.
 */
export async function once<Value>(
  journal: PassJournal,
  effect: string,
  input: unknown,
  schema: () => z.ZodType<Value>,
  run: () => Promise<Value>,
): Promise<Value> {
  const given = sha256(JSON.stringify(input));
  const kept = journal.read(effect);
  // Le schéma juge la valeur sans la remplacer : zod écarterait une clé `__proto__` venue du flux d'une session.
  const whole = schema().safeParse(kept?.value).success;
  if (kept !== undefined && stillServes({ sameInput: kept.given === given, whole }))
    return kept.value as Value;
  const value = await run();
  if (findWrittenCredential(JSON.stringify(value)) === undefined) journal.keep(effect, { given, value });
  return value;
}

/** Ce que la construction reprise reçoit après son brief : le travail d'avant est là, et rien ne l'a jugé. */
export function renderCutBuild(): string {
  return [
    '## An earlier session of this build was cut',
    '',
    'The host stopped it because the provider or the machine was no longer available, not because of its work. What it had written is in the worktree, uncommitted: `git status` and `git diff` show it. Nothing has judged it. Read it, keep what is right, and finish the build from there.',
    '',
  ].join('\n');
}

/** Le journal en mémoire : les pauses de toutes les passes, gardées dans ce processus. */
export class InMemoryPassJournals {
  private readonly waiting = new Map<string, { pause: Pause; effects: Map<string, KeptEffect> }>();

  readonly open: PassJournals = (step, identity, work) => {
    const key = JSON.stringify([step, identity]);
    const found = this.waiting.get(key);
    const samePass = this.waiting.has(key);
    const earlier = takesUp({ samePass, sameWork: found?.pause.work === work }) ? found : undefined;
    const effects = new Map(earlier?.effects);
    return {
      earlier: earlier?.pause,
      read: (effect) => effects.get(effect),
      // Par son texte, comme sur le disque : ce que JSON n'écrit pas ne se relit pas.
      keep: (effect, kept) => void effects.set(effect, JSON.parse(JSON.stringify(kept)) as KeptEffect),
      pause: (pause) => void this.waiting.set(key, { pause, effects }),
      close: () => void this.waiting.delete(key),
    };
  };
}
