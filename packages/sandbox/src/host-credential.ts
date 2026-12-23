// L'identifiant Claude de l'hôte que tient le proxy d'authentification (`auth-proxy.ts`), selon le mode que l'opérateur
// choisit : la connexion (OAuth) de Claude Code, ou une clé d'API Anthropic que rend une commande de l'hôte. La commande
// de la clé n'est pas dans le dépôt : elle est dans un fichier de l'opérateur, dans le dossier d'autorité de l'hôte, que
// tout profil srt refuse aux sessions (journal, §197).
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import {
  commandCredential,
  credentialCommandOutput,
  keptCredential,
  type CredentialSource,
  type RelayOptions,
} from './auth-proxy.js';
import { accountHome, hostAuthority } from './account-home.js';
import { readPrivateText } from './private-text.js';
import { isCanonicalProgram, PROGRAM_NOT_CANONICAL } from './program-path.js';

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
 * Le schéma du fichier de l'opérateur, et rien d'autre (une clé de plus est refusée) :
 * - `argv`, le programme puis ses arguments, lancé sans shell. Le programme est un chemin absolu dans sa forme
 *   canonique (`isCanonicalProgram`, refusé sinon par sa raison, `PROGRAM_NOT_CANONICAL`) : `argv[0]` n'est jamais
 *   cherché dans `PATH`, que l'enfant ne reçoit pas. Ce que le programme fait de ses arguments appartient à
 *   l'opérateur : `sh -c ...`, `env <nom>` ou le chemin d'un script donné à un interprète lancent ce qu'il a écrit là
 *   (journal, §197).
 * - `sha256`, l'épingle : le SHA-256 du fichier du programme, 64 chiffres hexadécimaux en minuscules, tel que
 *   `shasum -a 256` ou `sha256sum` l'imprime. Seuls ces octets sont lancés (`programRefusal`).
 */
export const ApiKeyCommandSchema = z.strictObject({
  argv: z.tuple([argument.refine(isCanonicalProgram, { message: PROGRAM_NOT_CANONICAL })], argument),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ApiKeyCommand = z.infer<typeof ApiKeyCommandSchema>;

/**
 * Un refus nommé, qui donne le chemin du fichier et la raison, jamais ses arguments, son épingle ni ce que la commande
 * a rendu.
 */
const refused = (file: string, reason: string) => new Error(`API_KEY_COMMAND_REFUSED: ${file}: ${reason}`);

/**
 * Lit et valide le fichier de l'opérateur. Absent : `API_KEY_COMMAND_MISSING`, sans repli sur l'OAuth. Refusé, avec sa
 * raison : un dossier qui n'est pas un dossier privé du compte (lien, autre propriétaire, droit au groupe ou aux
 * autres), un fichier qui n'est pas un fichier privé du compte (lien, autre propriétaire, droit au groupe ou aux
 * autres, plusieurs liens, plus de 1 Mio), un contenu qui n'est pas du JSON de son schéma (un programme qui n'est pas
 * un chemin canonique l'est par cette raison précise), un programme que `programRefusal` refuse (sous le code que
 * celui-ci donne). Ce que ces contrôles du fichier voient est ce que `lstat` rend, propriétaire et bits de mode : ils
 * arrêtent une erreur de l'opérateur, pas un autre compte ni une session. La frontière de ce fichier est le refus de
 * srt sur le dossier d'autorité, contre les sessions ; le compte et root sont de confiance, et aucun contrôle d'ici
 * ne dit ce que le noyau accorde par ailleurs (ACL, volume monté sans propriétaires) : journal, §197.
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
  if (!parsed.success)
    throw refused(
      file,
      parsed.error.issues.some((issue) => issue.message === PROGRAM_NOT_CANONICAL)
        ? PROGRAM_NOT_CANONICAL
        : 'does not match its schema {"argv":["/absolute/program", ...],"sha256":"<64 lowercase hexadecimal digits>"}',
    );
  const refusal = programRefusal(parsed.data.argv[0], parsed.data.sha256);
  if (refusal !== undefined) throw new Error(`${refusal.code}: ${file}: ${refusal.reason}`);
  return parsed.data;
}

/** Un refus du programme : son code et sa raison, sans les arguments du fichier ni la sortie de la commande. */
export interface ProgramRefusal {
  readonly code: 'API_KEY_COMMAND_REFUSED' | 'API_KEY_COMMAND_NOT_NATIVE' | 'API_KEY_COMMAND_PIN_MISMATCH';
  readonly reason: string;
}

/** Ce qu'un programme peut peser : au-delà, il est refusé par son nom plutôt que lu sans borne. */
export const PROGRAM_BYTES_MAX = 64 * 1024 * 1024;

/**
 * Les quatre premiers octets d'un exécutable natif, liste fermée : Mach-O 32 et 64 bits dans les deux ordres d'octets,
 * binaire universel dans les deux ordres, ELF. Tout le reste (script `#!`, texte, fichier vide ou de moins de quatre
 * octets) n'en est pas un. `cafebabe` ouvre aussi un fichier de classe Java : la liste ne les distingue pas, et n'a pas
 * à le faire, elle est un garde-fou et non une frontière (`programRefusal`, point 3 ; journal, §197).
 */
const NATIVE_MAGIC: readonly string[] = [
  'feedface',
  'feedfacf',
  'cefaedfe',
  'cffaedfe',
  'cafebabe',
  'bebafeca',
  '7f454c46',
];

/**
 * Les deux appels par lesquels le programme ouvert est jugé, ceux de `node:fs` en production : un scénario en donne
 * d'autres pour jouer une erreur après l'ouverture, qu'aucun fichier ordinaire ne provoque à la demande.
 */
export interface ProgramIo {
  readonly fstatSync: (fd: number) => { isFile(): boolean };
  readonly readSync: (fd: number, buffer: Buffer, offset: number, length: number, position: null) => number;
}

/** Ce qu'une lecture entière du programme donne : ses premiers octets et son SHA-256, en hexadécimal. */
interface ProgramBytes {
  readonly magic: string;
  readonly sha256: string;
}

/**
 * Lit le programme en entier par le descripteur `fd`, une fois : ses quatre premiers octets et le SHA-256 de tout ce
 * qui est lu sont ceux des mêmes octets. `undefined` dès que plus de `PROGRAM_BYTES_MAX` octets sont lus : la borne est
 * comptée sur la lecture, pas sur une taille annoncée, qu'une écriture pendant la lecture dépasserait.
 */
function programBytes(fd: number, io: ProgramIo): ProgramBytes | undefined {
  const hash = createHash('sha256');
  const chunk = Buffer.alloc(64 * 1024);
  let magic = '';
  let total = 0;
  for (;;) {
    const read = io.readSync(fd, chunk, 0, chunk.length, null);
    if (read === 0) return { magic, sha256: hash.digest('hex') };
    total += read;
    if (total > PROGRAM_BYTES_MAX) return undefined;
    if (magic === '') magic = chunk.toString('hex', 0, Math.min(read, 4));
    hash.update(chunk.subarray(0, read));
  }
}

const UNREADABLE = 'its program cannot be read';

/**
 * Pourquoi le programme de la commande est refusé, ou `undefined`. La règle est fermée : seuls les octets que
 * l'opérateur a épinglés sont lancés (journal, §197).
 * 1. Le chemin donné est son propre chemin réel (`realpathSync.native`) : aucun lien nulle part sur lui, aucune autre
 *    graphie.
 * 2. Il est ouvert une seule fois, en lecture, sans suivre de lien ni attendre (`O_NOFOLLOW`, `O_NONBLOCK` : un tube
 *    nommé posé là ne suspend pas l'hôte), et tout ce qui suit est jugé sur ce descripteur : un fichier ordinaire, lu
 *    en entier, `PROGRAM_BYTES_MAX` octets au plus. Une erreur de `fstat` ou de la lecture après l'ouverture est le
 *    même refus nommé que celle de l'ouverture, jamais une erreur brute.
 * 3. Ses premiers octets sont ceux d'un exécutable natif (`NATIVE_MAGIC`) : sinon `API_KEY_COMMAND_NOT_NATIVE`. Ce
 *    n'est pas une frontière, c'est un garde-fou pour l'opérateur : un script épinglé lancerait un interprète que
 *    l'épingle ne couvre pas.
 * 4. Le SHA-256 de ce qui a été lu est l'épingle `sha256` : sinon `API_KEY_COMMAND_PIN_MISMATCH`, qui nomme le
 *    programme et ne donne pas l'empreinte lue. Un refus qui tendrait la valeur qui le fait taire ferait de la
 *    réépingle un réflexe ; l'opérateur regarde pourquoi le fichier a changé, puis la calcule lui-même.
 * Ni propriétaire ni bit de mode, du programme ou d'un dossier au-dessus de lui, n'est lu : qui peut écrire le chemin
 * (mode, ACL, volume monté sans propriétaires, autre compte, échange par un dossier) ne change pas ce qui est accepté,
 * seulement s'il le reste. Entre cette lecture et `execFile`, qui lance par le chemin, il reste une fenêtre : la limite
 * acceptée du journal, §197.
 */
export function programRefusal(
  program: string,
  sha256: string,
  io: ProgramIo = { fstatSync, readSync },
): ProgramRefusal | undefined {
  const refuse = (reason: string): ProgramRefusal => ({ code: 'API_KEY_COMMAND_REFUSED', reason });
  let real: string;
  try {
    real = realpathSync.native(program);
  } catch {
    return refuse(UNREADABLE);
  }
  if (real !== program)
    return refuse('its program is not named by its real path (a symbolic link on it, or another spelling)');
  let fd: number;
  try {
    fd = openSync(program, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return refuse(UNREADABLE);
  }
  try {
    return openedProgramRefusal(fd, program, sha256, io);
  } catch {
    return refuse(UNREADABLE);
  } finally {
    closeSync(fd);
  }
}

/** Le jugement du programme ouvert sur `fd` : les points 2 à 4 de `programRefusal`, qui ferme le descripteur. */
function openedProgramRefusal(
  fd: number,
  program: string,
  sha256: string,
  io: ProgramIo,
): ProgramRefusal | undefined {
  if (!io.fstatSync(fd).isFile())
    return { code: 'API_KEY_COMMAND_REFUSED', reason: 'its program is not a regular file' };
  const bytes = programBytes(fd, io);
  if (bytes === undefined)
    return { code: 'API_KEY_COMMAND_REFUSED', reason: 'its program is larger than 64 MiB' };
  if (!NATIVE_MAGIC.includes(bytes.magic))
    return {
      code: 'API_KEY_COMMAND_NOT_NATIVE',
      reason: 'its program is not a native executable (Mach-O or ELF): name a binary',
    };
  if (bytes.sha256 !== sha256)
    return {
      code: 'API_KEY_COMMAND_PIN_MISMATCH',
      reason: `its program ${JSON.stringify(program)} does not hold the bytes its sha256 pins: find out why it changed, then pin it again (shasum -a 256, or sha256sum)`,
    };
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

/** Le dossier où Claude Code garde sa connexion, celui que tout profil srt refuse aux sessions. */
const loginFolder = (): string => join(accountHome(), '.claude');

/** Le fichier où Claude Code garde sa connexion quand aucun trousseau ne la tient. */
export const loginFile = (): string => join(loginFolder(), '.credentials.json');

/**
 * La connexion lue où Claude Code la garde (https://code.claude.com/docs/en/authentication#credential-management, lu le
 * 23 décembre 2026) : le trousseau sous macOS ; `~/.claude/.credentials.json`, 0600, sous Linux, et sous macOS quand le
 * trousseau a refusé l'écriture (session SSH, trousseau verrouillé). Le trousseau d'abord, et le fichier quand sa
 * commande échoue : elle n'existe pas sous Linux. Sans l'un ni l'autre, le refus nomme les deux lieux.
 */
function loginFileText(file: string): (failure: Error) => string {
  return (failure) => {
    if (!existsSync(file)) throw new Error(`${failure.message}; no ${file}`);
    const refusal = `LOGIN_FILE_REFUSED: ${file} is not a private file of this account (0600, one link)`;
    try {
      return readPrivateText(file, process.getuid!(), refusal);
    } catch {
      throw new Error(refusal);
    }
  };
}

/**
 * Un autre dossier de Claude Code porte une autre connexion, qu'aucun profil ne refuse aux sessions : elle n'est pas
 * lue, et celle du dossier habituel ne l'est pas à sa place.
 */
function refuseOtherLoginFolder(folder: string | undefined): void {
  if (folder !== undefined && folder !== '' && resolve(folder) !== loginFolder())
    throw new Error(
      `CLAUDE_CONFIG_DIR_UNSUPPORTED: ${folder}: only the login of ${loginFolder()} is kept from the sessions; unset it, or set ARCHITECT_OS_CLAUDE_AUTH=api-key`,
    );
}

/** Identifiant retenu pour le proxy de l'hôte : son schéma amont et sa source. */
export interface HostCredential {
  readonly scheme: RelayOptions['scheme'];
  readonly source: CredentialSource;
}

/**
 * Sélectionne l'identifiant de l'hôte selon `ARCHITECT_OS_CLAUDE_AUTH`, la seule fonction que chaque outil appelle :
 * - absent ou `'oauth'` (défaut) : la connexion de Claude Code (`loginFileText`, schéma `'bearer'`) ;
 * - `'api-key'` : la clé que rend la commande du fichier de l'opérateur (`apiKeyCommandCredential`, schéma
 *   `'x-api-key'`) ; l'environnement n'en est jamais une source, et un fichier absent est refusé sans repli ;
 * - toute autre valeur : refus explicite, sans repli.
 * Rien n'est lu ici : la source lit à sa première demande.
 */
export function hostCredential(
  env: Readonly<Record<string, string | undefined>>,
  credentialCommand: readonly string[],
  apiKeyCommand: () => string = apiKeyCommandFile,
  login: string = loginFile(),
): HostCredential {
  if (claudeAuthMode(env) === 'api-key')
    return { scheme: 'x-api-key', source: apiKeyCommandCredential(apiKeyCommand) };
  refuseOtherLoginFolder(env['CLAUDE_CONFIG_DIR']);
  return {
    scheme: 'bearer',
    source: commandCredential(credentialCommand, undefined, undefined, loginFileText(login)),
  };
}

/**
 * The Claude mode of the host, `ARCHITECT_OS_CLAUDE_AUTH`: absent or `oauth`, or `api-key`; any other value is refused.
 * The one reading of the variable, for the credential the proxy holds and for the billing a planning request names.
 */
function claudeAuthMode(env: Readonly<Record<string, string | undefined>>): 'oauth' | 'api-key' {
  const mode = env['ARCHITECT_OS_CLAUDE_AUTH'] ?? 'oauth';
  if (mode === 'oauth' || mode === 'api-key') return mode;
  throw new Error(`unknown ARCHITECT_OS_CLAUDE_AUTH: ${mode} (expected oauth or api-key)`);
}

/**
 * How the host pays a model turn, from the same mode as `hostCredential`: the subscription of the OAuth of Claude Code,
 * or the operator's API key. A planning request names it for each account (`SpecBilling`), so that a run paid by API
 * key never reads as a subscription (journal 283). Refused as `hostCredential` refuses.
 */
export function hostBilling(env: Readonly<Record<string, string | undefined>>): 'subscription' | 'api-key' {
  return claudeAuthMode(env) === 'oauth' ? 'subscription' : 'api-key';
}
