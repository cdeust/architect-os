// L'identifiant Claude de l'hôte que tient le proxy d'authentification (`auth-proxy.ts`), selon le mode que l'opérateur
// choisit : l'OAuth du trousseau de Claude Code, ou une clé d'API Anthropic que rend une commande de l'hôte. La commande
// de la clé n'est pas dans le dépôt : elle est dans un fichier de l'opérateur, dans le dossier d'autorité de l'hôte, que
// tout profil srt refuse aux sessions (journal, §197).
import { closeSync, constants, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { z } from 'zod';
import {
  commandCredential,
  credentialCommandOutput,
  keptCredential,
  type CredentialSource,
  type RelayOptions,
} from './auth-proxy.js';
import { hostAuthority } from './account-home.js';
import { readPrivateText } from './private-text.js';

/** Le nom du fichier de l'opérateur dans le dossier d'autorité de l'hôte. */
export const API_KEY_COMMAND_FILE = 'api-key-command.json';

/**
 * Le fichier de l'opérateur : `<home du compte>/.config/architect-os/api-key-command.json`, dans le dossier d'autorité
 * de `hostAuthority`, celui-là même que les profils srt refusent aux sessions : le home est celui de la base des comptes
 * (`accountHome`), jamais `HOME`, qu'un appelant peut changer.
 */
export function apiKeyCommandFile(): string {
  return join(hostAuthority(), API_KEY_COMMAND_FILE);
}

/** Un argument que `execFile` passe tel quel : non vide, sans octet nul. */
const argument = z
  .string()
  .min(1)
  .refine((value) => !value.includes('\0'));

/**
 * Le schéma du fichier de l'opérateur : `argv`, le programme puis ses arguments, lancé sans shell. Le programme est un
 * chemin absolu, normalisé : jamais cherché dans `PATH`, aucun `..`. Rien d'autre : une clé de plus est refusée.
 */
export const ApiKeyCommandSchema = z.strictObject({
  argv: z.tuple(
    [argument.refine((program) => isAbsolute(program) && normalize(program) === program)],
    argument,
  ),
});
export type ApiKeyCommand = z.infer<typeof ApiKeyCommandSchema>;

/** Un refus nommé, qui donne le chemin du fichier et la raison, jamais son contenu ni ce que la commande a rendu. */
const refused = (file: string, reason: string) => new Error(`API_KEY_COMMAND_REFUSED: ${file}: ${reason}`);

/**
 * Lit et valide le fichier de l'opérateur. Absent : `API_KEY_COMMAND_MISSING`, sans repli sur l'OAuth. Refusé, avec sa
 * raison : un dossier qui n'est pas un dossier privé du compte (lien, autre propriétaire, droit au groupe ou aux
 * autres), un fichier qui n'est pas un fichier privé du compte (lien, autre propriétaire, droit au groupe ou aux
 * autres, plusieurs liens, plus de 1 Mio), un contenu qui n'est pas du JSON de son schéma, un programme que
 * `programRefusal` refuse (un lien sur son chemin, un dossier au-dessus de lui ouvert ou d'un autre compte, pas un
 * fichier ordinaire, ouvert en écriture, d'un autre compte que root ou `uid`, illisible ; un script, sous son propre
 * code `API_KEY_COMMAND_SCRIPT_REFUSED`).
 */
export function readApiKeyCommand(file: string, uid: number = process.getuid!()): ApiKeyCommand {
  const directory = dirname(file);
  let parent;
  try {
    parent = lstatSync(directory);
    lstatSync(file);
  } catch {
    throw new Error(`API_KEY_COMMAND_MISSING: ${file}`);
  }
  if (
    !parent.isDirectory() ||
    parent.uid !== uid ||
    (parent.mode & 0o077) !== 0 ||
    realpathSync(directory) !== directory
  )
    throw refused(file, 'its folder is not a private folder of this account (0700)');
  const notPrivate = refused(file, 'not a private file of this account (0600, one link, no symbolic link)');
  let text: string;
  try {
    text = readPrivateText(file, uid, notPrivate.message);
  } catch {
    throw notPrivate;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw refused(file, 'not JSON');
  }
  const parsed = ApiKeyCommandSchema.safeParse(raw);
  if (!parsed.success) throw refused(file, 'does not match its schema {"argv":["/absolute/program", ...]}');
  const refusal = programRefusal(parsed.data.argv[0], uid);
  if (refusal !== undefined) throw new Error(`${refusal.code}: ${file}: ${refusal.reason}`);
  return parsed.data;
}

/**
 * Le programme et chacun de ses dossiers sont fermés : de root ou du compte `uid` qui lit, et sans droit d'écriture
 * pour le groupe ni pour les autres. Un seul prédicat pour les deux, que chaque scénario sur l'un éprouve pour l'autre.
 */
const closed = (entry: { uid: number; mode: number }, uid: number): boolean =>
  (entry.uid === 0 || entry.uid === uid) && (entry.mode & 0o022) === 0;

/** Les dossiers au-dessus de `path`, de son parent jusqu'à `/`. */
function foldersAbove(path: string): string[] {
  const folders: string[] = [];
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    folders.push(folder);
    if (folder === dirname(folder)) return folders;
  }
}

/** Un refus du programme : son code et sa raison, sans le contenu du fichier ni la sortie de la commande. */
export interface ProgramRefusal {
  readonly code: 'API_KEY_COMMAND_REFUSED' | 'API_KEY_COMMAND_SCRIPT_REFUSED';
  readonly reason: string;
}

const NOT_OWNER_WRITTEN = 'its program is not a file that only its owner can write';

/** Les deux premiers octets du programme, ouvert sans suivre de lien ; `undefined` s'il ne peut être lu. */
function firstBytes(program: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(program, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const head = Buffer.alloc(2);
    return head.toString('latin1', 0, readSync(fd, head, 0, 2, 0));
  } finally {
    closeSync(fd);
  }
}

/**
 * Pourquoi le programme de la commande est refusé, ou `undefined`. Aucun lien sur son chemin : le chemin donné doit
 * être son propre chemin réel (`realpathSync.native`), sans quoi un lien, où qu'il soit et vers où qu'il mène,
 * ferait dépendre le programme lancé d'un dossier que ce contrôle ne voit pas. Puis le programme doit être un fichier
 * ordinaire de root ou du compte `uid`, que ni le groupe ni les autres ne peuvent écrire ; chaque dossier au-dessus de
 * lui, jusqu'à `/`, de root ou du compte, fermé en écriture au groupe et aux autres, bit collant compris : un dossier
 * collant ouvert à tous, même de root, est refusé, car un autre compte y crée une entrée qu'il possède. Enfin le
 * programme doit être lisible : s'il commence par `#!`, c'est un script, refusé (`API_KEY_COMMAND_SCRIPT_REFUSED`), car son
 * interprète, désigné dans le fichier, échapperait à ces contrôles ; l'opérateur nomme un binaire (journal, §197).
 */
export function programRefusal(program: string, uid: number): ProgramRefusal | undefined {
  const refuse = (reason: string): ProgramRefusal => ({ code: 'API_KEY_COMMAND_REFUSED', reason });
  let real: string;
  try {
    real = realpathSync.native(program);
  } catch {
    return refuse(NOT_OWNER_WRITTEN);
  }
  if (real !== program)
    return refuse('its program is not named by its real path (a symbolic link on it, or another spelling)');
  const target = lstatSync(program);
  if (!target.isFile() || (target.mode & 0o022) !== 0) return refuse(NOT_OWNER_WRITTEN);
  if (!closed(target, uid)) return refuse('its program is not owned by root or this account');
  for (const folder of foldersAbove(program))
    // Le chemin est son chemin réel : chaque nom au-dessus est un dossier, jamais un lien.
    if (!closed(lstatSync(folder), uid))
      return refuse(
        'a folder above its program is not owned by root or this account, or is writable by the group or the others',
      );
  const head = firstBytes(program);
  if (head === undefined) return refuse('its program cannot be read');
  if (head === '#!')
    return { code: 'API_KEY_COMMAND_SCRIPT_REFUSED', reason: 'its program is a script (#!): name a binary' };
  return undefined;
}

/** Ce que la sortie de la commande peut porter : des caractères ASCII imprimables, puis au plus une fin de ligne. */
const PRINTABLE_OUTPUT = /^[\x20-\x7e]*\n?$/;

/**
 * La clé que la commande rend. D'abord, avant tout retrait : un caractère de contrôle (`\r` et la tabulation compris),
 * un caractère hors ASCII ou une fin de ligne ailleurs qu'à la fin est refusé par son nom, sans être cité ; puis la
 * ligne, sans espace autour, doit être non vide et sans espace dedans.
 */
function keyLine(stdout: string): string {
  if (!PRINTABLE_OUTPUT.test(stdout))
    throw new Error(
      'API_KEY_COMMAND_OUTPUT_REFUSED: a control or non-ASCII character, or a line ending before the end',
    );
  const key = stdout.trim();
  if (key === '' || /\s/.test(key)) throw new Error('API key command output is not one key on one line');
  return key;
}

/**
 * La clé d'API de l'hôte, rendue par la commande du fichier de l'opérateur (`file()`), lancée par le proxy à la demande,
 * comme celle du trousseau : le fichier est relu à chaque lecture, la clé gardée en mémoire, relue quand l'amont vient
 * de la refuser ; elle n'est jamais écrite, journalisée ni donnée à la sandbox.
 */
export function apiKeyCommandCredential(file: () => string = apiKeyCommandFile): CredentialSource {
  return keptCredential(async () => ({
    accessToken: keyLine(await credentialCommandOutput(readApiKeyCommand(file()).argv)),
  }));
}

/** Identifiant retenu pour le proxy de l'hôte : son schéma amont et sa source. */
export interface HostCredential {
  readonly scheme: RelayOptions['scheme'];
  readonly source: CredentialSource;
}

/**
 * Sélectionne l'identifiant de l'hôte selon `ARCHITECT_OS_CLAUDE_AUTH`, la seule fonction que chaque outil appelle :
 * - absent ou `'oauth'` (défaut) : OAuth du trousseau (`commandCredential`, schéma `'bearer'`) ;
 * - `'api-key'` : la clé que rend la commande du fichier de l'opérateur (`apiKeyCommandCredential`, schéma
 *   `'x-api-key'`) ; l'environnement n'en est jamais une source, et un fichier absent est refusé sans repli ;
 * - toute autre valeur : refus explicite, sans repli.
 * Rien n'est lu ici : la source lit à sa première demande.
 */
export function hostCredential(
  env: Readonly<Record<string, string | undefined>>,
  credentialCommand: readonly string[],
  apiKeyCommand: () => string = apiKeyCommandFile,
): HostCredential {
  const mode = env['ARCHITECT_OS_CLAUDE_AUTH'] ?? 'oauth';
  if (mode === 'oauth') return { scheme: 'bearer', source: commandCredential(credentialCommand) };
  if (mode === 'api-key') return { scheme: 'x-api-key', source: apiKeyCommandCredential(apiKeyCommand) };
  throw new Error(`unknown ARCHITECT_OS_CLAUDE_AUTH: ${mode} (expected oauth or api-key)`);
}
