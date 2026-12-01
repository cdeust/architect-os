// `npm run step:cost [-- <racine du dépôt>]` : le registre des coûts des étapes publiées (journal §148). L'hôte lit
// `steps/<nom>/step.json` et `record.json` de chaque dossier, et la base d'erreurs `reflection/errors.json`, tels que le
// commit `HEAD` les enregistre (committed-tree.ts), jamais le disque ni l'index, et imprime une ligne JSON ; il n'écrit
// rien. `costRegister` compte ; ce fichier ne fait que lire et dire. `step-cost.ts` ne fait que lui passer le processus.
import { isAbsolute } from 'node:path';
import type { Writable } from 'node:stream';
import { committedSteps, committedTree, type CommittedStep, type CommittedTree } from './committed-tree.js';
import { ERROR_BASE_PATH, readErrorBase } from './error-base.js';
import { parseStepFile } from './step-file.js';
import { sha256, stepRecordSchema } from './step-record.js';
import { costRegister, type PublishedPass } from './step-series.js';

export interface StepCostDependencies {
  /** Les arguments après le nom du script. */
  readonly folderArguments: readonly string[];
  /** Le dossier courant, la racine du dépôt quand aucun argument ne la donne. */
  readonly cwd: string;
  /** L'arbre du commit `HEAD` de `<racine>` sous `steps/` et la base d'erreurs ; lève si git ne le lit pas. */
  readonly committed: (root: string) => CommittedTree;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

const USAGE = 'usage: step:cost [<absolute repository root>]';

/**
 * Une passe publiée, lue de ses deux textes ; `undefined` si l'un manque (`String(undefined)` n'est pas du JSON), s'il
 * n'est pas du JSON, si son schéma le refuse ou si l'enregistrement est celui d'une autre étape.
 */
function publishedPass({ name, step, record }: CommittedStep): PublishedPass | undefined {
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
  let tree: CommittedTree;
  let folders: CommittedStep[];
  try {
    tree = deps.committed(root);
    folders = committedSteps(tree);
  } catch {
    return refuse('STEP_COST_STEPS_UNREADABLE');
  }
  // Aucun nom sous `steps/` : le commit n'a pas de dossier des étapes (git n'enregistre pas un dossier vide).
  if (folders.length === 0) return refuse('STEP_COST_STEPS_UNREADABLE');
  // Par nom : le dossier refusé qui est nommé ne dépend pas de l'ordre de git.
  const byName = new Map(folders.map((folder) => [folder.name, folder]));
  const passes: PublishedPass[] = [];
  for (const name of [...byName.keys()].sort()) {
    const pass = publishedPass(byName.get(name)!);
    if (pass === undefined) return refuse(`STEP_COST_RECORD_REFUSED ${name}`);
    passes.push(pass);
  }
  let text: string;
  try {
    // Un seul chemin pour une base illisible : absente du commit, ou qui n'y est pas un fichier ordinaire, elle n'a
    // pas de blob (le lot rend `[]`, et `undefined` n'a pas de texte) ; un lot que git ne rend pas lève de même.
    const [blob] = tree.bytes(
      tree.entries.filter(({ path, regular }) => regular && path === ERROR_BASE_PATH),
    );
    text = blob!.toString();
  } catch {
    return refuse('STEP_COST_ERRORS_UNREADABLE');
  }
  const base = readErrorBase(text);
  if (typeof base === 'string') return refuse('STEP_COST_ERRORS_REFUSED');
  const result = costRegister(passes, base.provenance);
  if (!result.ok) return refuse(`${result.code} ${result.step}`);
  deps.stdout.write(`${JSON.stringify(result.register)}\n`);
  return 0;
}

/** Les dépendances réelles : le commit du dépôt, en une liste (un instantané), le dossier courant et les flux. */
export function stepCostDependencies(proc: {
  readonly argv: readonly string[];
  readonly cwd: () => string;
  readonly stdout: Writable;
  readonly stderr: Writable;
}): StepCostDependencies {
  return {
    folderArguments: proc.argv.slice(2),
    cwd: proc.cwd(),
    // Stryker disable next-line ArrayDeclaration: équivalent: committedSteps ne retient que steps/ et la base d'erreurs est prise par ERROR_BASE_PATH ; la portée ne borne que la longueur de la liste lue.
    committed: (root) => committedTree(root, ['steps', ERROR_BASE_PATH]),
    stdout: proc.stdout,
    stderr: proc.stderr,
  };
}
