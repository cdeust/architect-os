// L'adaptateur des fichiers du port `PassJournal` (paused-pass.ts), dans l'état privé de l'étape :
// `state/steps/<run>/<étape>/journal/`, un fichier par effet fini, et `pause.json` quand la passe attend. Une passe
// relancée cherche sa pause parmi les runs que la racine garde, qu'elle ait été faite ici ou restaurée d'une autre
// machine. Le journal se retire quand la passe est publiée ; celui d'une passe jamais reprise part avec l'état de son
// run (la conservation de tools/runtime).
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { pauseSchema, type PassJournals, type Pause } from './paused-pass.js';
import { takesUp } from './proved-decisions.js';
import { readPrivateText } from './private-text.js';

const JOURNAL = 'journal';
const PAUSE = 'pause.json';
const effectFile = (effect: string): string => `effect.${effect}.json`;

const effectSchema = () => z.strictObject({ given: z.string(), value: z.unknown() });

const waitingSchema = () => z.strictObject({ identity: z.string(), pause: pauseSchema() });

/** Le JSON d'un fichier privé, `undefined` s'il manque ou si `schema` le refuse : il n'est alors pas repris. */
function readKept<Value>(path: string, schema: z.ZodType<Value>): Value | undefined {
  try {
    // Stryker disable next-line StringLiteral: équivalent: le code va dans l'erreur que cette fonction jette
    const raw: unknown = JSON.parse(readPrivateText(path, process.getuid!(), 'PASS_JOURNAL_FILE'));
    // Le schéma juge sans remplacer : zod écarterait une clé `__proto__` venue du flux d'une session.
    return schema.safeParse(raw).success ? (raw as Value) : undefined;
    // Stryker disable next-line BlockStatement: équivalent: sans retour, une fonction rend `undefined`
  } catch {
    return undefined;
  }
}

/** Écrit un fichier privé en entier ou pas du tout : le nom ne désigne le texte qu'une fois écrit. */
function writeKept(path: string, value: unknown): void {
  const partial = `${path}.partial`;
  writeFileSync(partial, JSON.stringify(value), { mode: 0o600 });
  renameSync(partial, path);
}

/**
 * La pause où attend la passe dont l'état est dans `retained`, et le dossier de son journal ; absent si elle n'attend pas.
 * Un lanceur qui déplace la passe sur une autre machine lit ici le code de la pause : le stderr de l'étape, que ses
 * sessions partagent, ne le prouve pas.
 */
export function waitingPass(retained: string): { folder: string; pause: Pause } | undefined {
  const folder = join(retained, JOURNAL);
  const kept = readKept(join(folder, PAUSE), waitingSchema());
  return kept && { folder, pause: kept.pause };
}

/** Les dossiers de journal de l'étape `step`, un par run dont la racine garde l'état. */
const journalsOf = (states: string, step: string): string[] =>
  readdirSync(states).map((run) => join(states, run, step, JOURNAL));

/**
 * Les journaux sous `states` (`<racine>/state/steps`) ; `retained` donne le dossier d'état d'une étape réservée par ce
 * run. Le journal ouvert reçoit les effets de la pause qu'il reprend : il se suffit, et la pause d'avant n'est retirée
 * qu'une fois la nouvelle écrite, ou la passe publiée.
 */
export const filePassJournals =
  (states: string, retained: (step: string) => string): PassJournals =>
  (step, identity, work) => {
    const folder = join(retained(step), JOURNAL);
    mkdirSync(folder, { mode: 0o700 });
    const waiting = journalsOf(states, step).flatMap((from) => {
      const kept = readKept(join(from, PAUSE), waitingSchema());
      if (kept === undefined) return [];
      const facts = { samePass: kept.identity === identity, sameWork: kept.pause.work === work };
      return takesUp(facts) ? [{ from, pause: kept.pause }] : [];
    });
    // Un arrêt entre l'écriture d'une pause et le retrait de celle d'avant en laisse deux : la dernière a compté le plus
    // de sessions coupées.
    waiting.sort((one, other) => other.pause.cut.length - one.pause.cut.length);
    for (const { from } of waiting)
      for (const file of readdirSync(from)) {
        // La pause est d'une autre forme qu'un effet : elle n'en est pas un.
        const effect = readKept(join(from, file), effectSchema());
        if (effect !== undefined) writeKept(join(folder, file), effect);
      }
    const forget = () => {
      for (const { from } of waiting) rmSync(from, { recursive: true });
    };
    return {
      earlier: waiting[0]?.pause,
      read: (effect) => readKept(join(folder, effectFile(effect)), effectSchema()),
      keep: (effect, kept) => writeKept(join(folder, effectFile(effect)), kept),
      pause(pause) {
        writeKept(join(folder, PAUSE), { identity, pause });
        forget();
      },
      close() {
        forget();
        rmSync(folder, { recursive: true });
      },
    };
  };
