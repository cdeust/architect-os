// Le dossier d'entrée d'une étape, celui que `npm run step` lit (docs/design/orchestration-fable-5-2.md, §12) : écrit
// par l'hôte hors de tout checkout, sous un nom neuf, une fois. Plan (`npm run plan -- materialize`) et la passe qui suit
// un refus (`npm run step:next`) l'écrivent par cette seule fonction.
import { lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';

/** Un dossier est dans un checkout si lui ou l'un de ses parents a une entrée `.git`. */
export function insideCheckout(directory: string): boolean {
  // A primary checkout has a directory here and a linked worktree has a file.
  if (lstatSync(join(directory, '.git'), { throwIfNoEntry: false })) return true;
  const ancestor = dirname(directory);
  return ancestor !== directory && insideCheckout(ancestor);
}

/**
 * Crée `folder` (mode 0700), dont le nom doit être `step`, et y écrit chaque fichier sans en remplacer aucun (`wx`).
 * Refuse `<prefix>_DESTINATION_INVALID` (chemin relatif, autre nom) et `<prefix>_DESTINATION_RESERVED` (dans un
 * checkout) ; un dossier ou un lien déjà là n'est jamais touché. Un échec d'écriture retire le dossier créé.
 */
export function publishStepIntake(
  folder: string,
  step: string,
  files: Readonly<Record<string, string>>,
  prefix: 'PLAN' | 'STEP_NEXT',
): void {
  const path = normalize(folder);
  if (!isAbsolute(path) || basename(path) !== step) throw new Error(`${prefix}_DESTINATION_INVALID`);
  const parent = realpathSync(dirname(path));
  if (insideCheckout(parent)) throw new Error(`${prefix}_DESTINATION_RESERVED`);
  const destination = join(parent, basename(path));
  // Claim a fresh destination. A pre-existing directory or symlink is never touched.
  mkdirSync(destination, { mode: 0o700 });
  try {
    // The host policy appears last. The Step reader refuses until step.json exists.
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(destination, name), text, { flag: 'wx' });
  } catch (error) {
    rmSync(destination, { recursive: true });
    throw error;
  }
}
