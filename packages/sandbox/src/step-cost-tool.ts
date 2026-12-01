// `npm run step:cost [-- <racine du dépôt>]` : le registre des coûts des étapes publiées (journal §141). L'hôte lit
// `steps/<nom>/step.json` et `record.json` de chaque dossier, et la base d'erreurs `reflection/errors.json`, tels qu'ils
// sont commités, et imprime une ligne JSON ; il n'écrit rien. `costRegister` compte ; ce fichier ne fait que lire et dire.
// `step-cost.ts` ne fait que lui passer le processus.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { Writable } from 'node:stream';
import { ERROR_BASE_PATH, readErrorBase } from './error-base.js';
import { parseStepFile } from './step-file.js';
import { sha256, stepRecordSchema } from './step-record.js';
import { costRegister, type PublishedPass } from './step-series.js';

/** Un dossier de `steps/` : son nom et le texte de ses deux fichiers lus, `undefined` pour un fichier absent. */
export interface StepTexts {
  readonly name: string;
  readonly step: string | undefined;
  readonly record: string | undefined;
}

export interface StepCostDependencies {
  /** Les arguments après le nom du script. */
  readonly folderArguments: readonly string[];
  /** Le dossier courant, la racine du dépôt quand aucun argument ne la donne. */
  readonly cwd: string;
  /** Les dossiers de `<racine>/steps/`, dans l'ordre du disque ; lève si `steps` n'est pas un dossier lisible. */
  readonly readSteps: (root: string) => StepTexts[];
  /** Le texte de `<racine>/reflection/errors.json` ; lève s'il ne se lit pas. */
  readonly readErrors: (root: string) => string;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

const USAGE = 'usage: step:cost [<absolute repository root>]';

/**
 * Une passe publiée, lue de ses deux textes ; `undefined` si l'un manque (`String(undefined)` n'est pas du JSON), s'il
 * n'est pas du JSON, si son schéma le refuse ou si l'enregistrement est celui d'une autre étape.
 */
function publishedPass({ name, step, record }: StepTexts): PublishedPass | undefined {
  try {
    const parsed = stepRecordSchema().safeParse(JSON.parse(String(record)));
    if (!parsed.success || parsed.data.step !== name) return undefined;
    return {
      name,
      pass: parseStepFile(JSON.parse(String(step))).pass,
      recordSha256: sha256(record!),
      record: parsed.data,
    };
  } catch {
    // Un JSON illisible ou un `step.json` refusé : la passe n'est pas lue, et le refus est nommé par l'appelant.
  }
  return undefined;
}

/** Le registre ; son code de sortie : 0 (registre imprimé) ou 2 (refus nommé, rien d'imprimé sur la sortie). */
export function runStepCost(deps: StepCostDependencies): number {
  const refuse = (reason: string): number => {
    deps.stderr.write(`architect-os step:cost: ${reason}\n`);
    return 2;
  };
  const [given, ...others] = deps.folderArguments;
  if (others.length > 0 || (given !== undefined && !isAbsolute(given))) return refuse(USAGE);
  const root = given ?? deps.cwd;
  let folders: StepTexts[];
  try {
    folders = deps.readSteps(root);
  } catch {
    return refuse('STEP_COST_STEPS_UNREADABLE');
  }
  // Par nom : le dossier refusé qui est nommé ne dépend pas de l'ordre du disque.
  const byName = new Map(folders.map((folder) => [folder.name, folder]));
  const passes: PublishedPass[] = [];
  for (const name of [...byName.keys()].sort()) {
    const pass = publishedPass(byName.get(name)!);
    if (pass === undefined) return refuse(`STEP_COST_RECORD_REFUSED ${name}`);
    passes.push(pass);
  }
  let base: ReturnType<typeof readErrorBase>;
  try {
    base = readErrorBase(deps.readErrors(root));
  } catch {
    return refuse('STEP_COST_ERRORS_UNREADABLE');
  }
  if (typeof base === 'string') return refuse('STEP_COST_ERRORS_REFUSED');
  const result = costRegister(passes, base.provenance);
  if (!result.ok) return refuse(`${result.code} ${result.step}`);
  deps.stdout.write(`${JSON.stringify(result.register)}\n`);
  return 0;
}

/** Un fichier d'un dossier d'étape : son texte, `undefined` s'il manque. */
function readOptional(path: string): string | undefined {
  return lstatSync(path, { throwIfNoEntry: false }) === undefined
    ? undefined
    : // Stryker disable next-line StringLiteral: équivalent: un Buffer donne le même JSON (`JSON.parse` le lit en texte) et la même empreinte.
      readFileSync(path, 'utf8');
}

/** Les dossiers réels de `steps/` : les dossiers seulement (un fichier que git ignore à côté n'est pas une étape). */
function readSteps(root: string): StepTexts[] {
  return readdirSync(join(root, 'steps'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .map((name) => ({
      name,
      step: readOptional(join(root, 'steps', name, 'step.json')),
      record: readOptional(join(root, 'steps', name, 'record.json')),
    }));
}

/** Les dépendances réelles : les fichiers du dépôt, le dossier courant et les flux du processus. */
export function stepCostDependencies(proc: {
  readonly argv: readonly string[];
  readonly cwd: () => string;
  readonly stdout: Writable;
  readonly stderr: Writable;
}): StepCostDependencies {
  return {
    folderArguments: proc.argv.slice(2),
    cwd: proc.cwd(),
    readSteps,
    readErrors: (root) => readFileSync(join(root, ERROR_BASE_PATH), 'utf8'),
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}
