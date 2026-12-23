// `npm run step:next -- <publié> <gardé> <suivant>` : la passe qui suit une étape refusée (docs/design/
// orchestration-fable-5-2.md, §4 et §14, « le refus qui repart de lui-même »). L'hôte lit le dossier publié de l'étape
// (`steps/<nom>/`), ce qu'il a gardé de ses verdicts et de ses contrôles (`state/steps/<run>/<nom>/`, sous la racine
// admise), et écrit le dossier d'entrée de la passe suivante, hors de tout checkout, prêt pour `npm run step`.
// `nextPass` décide de tout ; ce fichier ne fait que lire, écrire et dire. `step-next.ts` ne fait que lui passer le processus.
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { accountHome } from './account-home.js';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { Writable } from 'node:stream';
import { nextPass, NextPassRefusal, type NextPassError } from './refusal-brief.js';
import { readPrivateText } from './private-text.js';
import { hasAdmittedRun } from './runtime-context.js';
import { checkPrivateDirectory } from './state-journal.js';
import { publishStepIntake } from './step-intake.js';

export interface StepNextDependencies {
  /** Les arguments après le nom du script. */
  readonly folderArguments: readonly string[];
  /** Le texte d'un fichier du dossier publié, `undefined` s'il manque ; lève s'il n'est pas un fichier UTF-8 ordinaire. */
  readonly readPublished: (folder: string, file: string) => string | undefined;
  /** Le dossier gardé de l'étape `name`, s'il est bien celui de l'hôte pour ce nom ; lève sinon. */
  readonly retained: (folder: string, name: string) => string;
  /** Le JSON d'un fichier du dossier gardé, `undefined` s'il manque ; lève s'il n'est pas un fichier privé de l'hôte. */
  readonly readRetained: (folder: string, file: string) => unknown;
  /** Écrit le dossier d'entrée de la passe suivante ; lève `STEP_NEXT_DESTINATION_*` ou une erreur du système. */
  readonly publish: (folder: string, step: string, files: Readonly<Record<string, string>>) => void;
  /** La racine admise et le dossier personnel, que la section cite sous `<root>` et `<home>`. */
  readonly places: { readonly root: string; readonly home: string };
  readonly stdout: Writable;
  readonly stderr: Writable;
}

const USAGE = 'usage: step:next <steps/<name> folder> <state/steps/<run>/<name> folder> <next folder>';

/** Ce qu'un lecteur lève devient le refus nommé de sa source. */
function guarded<Value>(code: NextPassError, read: () => Value): Value {
  try {
    return read();
  } catch {
    throw new NextPassRefusal(code);
  }
}

/** La passe suivante ; son code de sortie : 0 (dossier écrit) ou 2 (refus, rien d'écrit). */
export function runStepNext(deps: StepNextDependencies): number {
  const refuse = (reason: string): number => {
    deps.stderr.write(`architect-os step:next: ${reason}\n`);
    return 2;
  };
  const [published, kept, folder, ...others] = deps.folderArguments;
  if (folder === undefined || others.length > 0 || ![published, kept, folder].every((p) => isAbsolute(p!)))
    return refuse(USAGE);
  const name = basename(resolve(published!));
  const next = basename(resolve(folder));
  let files: Record<string, string>;
  try {
    const retained = guarded('STEP_NEXT_RETAINED_REFUSED', () => deps.retained(kept!, name));
    files = nextPass({
      name,
      next,
      places: deps.places,
      recordText: guarded('STEP_NEXT_INPUTS_MISMATCH', () => deps.readPublished(published!, 'record.json')),
      read: (file) => guarded('STEP_NEXT_INPUTS_MISMATCH', () => deps.readPublished(published!, file)),
      verdict: (review) =>
        guarded('STEP_NEXT_RETAINED_REFUSED', () =>
          deps.readRetained(retained, `review.${review}.verdict.json`),
        ),
      check: (check) =>
        guarded('STEP_NEXT_RETAINED_REFUSED', () => deps.readRetained(retained, `check.${check}.json`)),
      claims: () =>
        guarded('STEP_NEXT_RETAINED_REFUSED', () => deps.readRetained(retained, 'build.claims.json')),
    });
  } catch (error) {
    // Chaque lecture est gardée : ce qui sort de `nextPass` est un `NextPassRefusal`, dont le message est le code.
    return refuse((error as Error).message);
  }
  try {
    deps.publish(folder, next, files);
  } catch (error) {
    // Les refus nommés de `publishStepIntake`, sinon un seul code : une erreur du système porte un chemin de l'hôte.
    const { message } = error as Error;
    return refuse(message.startsWith('STEP_NEXT_DESTINATION_') ? message : 'STEP_NEXT_PUBLISH_REFUSED');
  }
  const step = JSON.parse(files['step.json']!) as { pass: { number: number } };
  deps.stdout.write(
    `${JSON.stringify({ status: 'written', step: next, pass: step.pass.number, after: name, folder })}\n`,
  );
  return 0;
}

/** Un fichier du dossier publié : un fichier ordinaire, sans suivre de lien, en UTF-8 valide (sa marque d'ordre gardée). */
export function readPublished(folder: string, file: string): string | undefined {
  const path = join(folder, file);
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry === undefined) return undefined;
  if (!entry.isFile()) throw new Error();
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

/**
 * Le dossier gardé de l'étape : `<racine admise>/state/steps/<run>/<nom>`, son chemin réel, un dossier privé de l'hôte
 * sur le volume de la racine. Seul l'hôte crée des dossiers sous `state/steps/` (`reserveStepOutputs`).
 */
export function retainedOf(env: NodeJS.ProcessEnv) {
  return (folder: string, name: string): string => {
    if (!hasAdmittedRun(env)) throw new Error();
    const root = env.ARCHITECT_OS_RUNTIME_ROOT!;
    // Un lien, à ce chemin ou au-dessus, est refusé par `checkPrivateDirectory` (`lstat`, chemin réel).
    if (basename(folder) !== name || dirname(dirname(folder)) !== join(root, 'state', 'steps'))
      throw new Error();
    checkPrivateDirectory(folder, statSync(root, { bigint: true }).dev);
    return folder;
  };
}

/** Les octets textuels d'un fichier gardé, avant toute lecture du JSON. */
export function readRetainedText(folder: string, file: string): string | undefined {
  const path = join(folder, file);
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return undefined;
  // Stryker disable next-line StringLiteral: équivalent: `guarded` remplace toute erreur de ce lecteur par STEP_NEXT_RETAINED_REFUSED
  return readPrivateText(path, process.getuid!(), 'STEP_NEXT_RETAINED_REFUSED', true);
}

/** Un fichier gardé : absent, ou le JSON d'un fichier privé de l'hôte. */
export function readRetained(folder: string, file: string): unknown {
  const text = readRetainedText(folder, file);
  return text === undefined ? undefined : (JSON.parse(text) as unknown);
}

/** Les dépendances réelles : les fichiers du disque, la racine admise du processus, ses flux. */
export function stepNextDependencies(proc: {
  readonly argv: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly stdout: Writable;
  readonly stderr: Writable;
}): StepNextDependencies {
  return {
    folderArguments: proc.argv.slice(2),
    readPublished,
    retained: retainedOf(proc.env),
    readRetained,
    publish: (folder, step, files) => publishStepIntake(folder, step, files, 'STEP_NEXT'),
    // Sans run admis, `retained` refuse avant toute citation : la racine est alors toujours posée.
    places: { root: proc.env.ARCHITECT_OS_RUNTIME_ROOT!, home: accountHome() },
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}
