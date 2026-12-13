// Le home du compte de l'hôte et le dossier d'autorité qu'il porte : la seule source de l'un et de l'autre pour ce que
// srt refuse aux sessions (`${home}` des profils, par `srtOptions` et `processRunnerOptions`) et pour ce que l'hôte lit
// dans le dossier d'autorité (le fichier de la commande de la clé d'API, les reçus d'admission). Journal, §197.
import { realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

/**
 * Le home du compte courant tel que la base des comptes le donne (`userInfo`, l'entrée passwd), son lieu réel tel que
 * le système le rend (`realpathSync.native` : liens suivis, casse du disque) : jamais `HOME`, qu'un appelant, une
 * session comprise, peut poser. Les refus de srt et les lectures de l'hôte se placent ainsi sous le même dossier, quel
 * que soit l'environnement du lanceur. La résolution est celle du plancher du répertoire d'autorité
 * (`authority-floor.ts`), qui exige d'un lieu qu'il soit son propre lieu réel par elle : résolu autrement (le
 * `realpathSync` de JavaScript garde la casse tapée), un home que la base des comptes écrit dans une autre casse que le
 * disque ferait refuser toute autorité (journal, §172, décision 13).
 */
export function accountHome(): string {
  return realpathSync.native(userInfo().homedir);
}

/**
 * Le dossier d'autorité de l'hôte, `<home>/.config/architect-os`, que tout profil srt refuse aux sessions
 * (`${home}/.config/architect-os` de `profiles/*.json`, `${home}` venant de `accountHome`). `home` n'est donné que par
 * un scénario ou un lanceur qui pose un home jetable ; la production le prend de `accountHome`.
 */
export function hostAuthority(home: string = accountHome()): string {
  return join(home, '.config', 'architect-os');
}
