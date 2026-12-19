// Les formes de secrets que le dépôt reconnaît. Un seul fichier descriptif, `.github/claude-review/credential-shapes.json`,
// les écrit ; ce module en est le lecteur TypeScript (par `findWrittenCredential`, qui lit aussi les échappes que le
// dépôt écrit : la passe qui suit un refus, `refusal-brief.ts` ; le magasin des étapes, `step-store.ts` ; les entrées
// d'une étape, `step-tool.ts` ; la preuve d'un spécimen, `specimen-tool.ts` ; la politique de revue, `review-policy.ts` ;
// les chemins d'une passe, `pass-commit.ts` ; par `findCredentialInBytes`, les octets d'une passe et la garde du dépôt,
// `features/steps/no-credential-shape.ts`). `findCredential` seul ne lit que des textes déjà décodés de JSON (les
// paliers de `tools/watch`, le message d'un amont, `upstream-reason.ts`). La garde des
// commentaires de la revue CI (`.github/claude-review/comment-guard.py`) en est le lecteur Python. Le fichier vit sous
// `.github/claude-review/` parce que la revue CI n'extrait que ce dossier, au commit du run, et l'installe à côté de la
// garde (`.github/workflows/claude-review.yml`). Sources des formes : les préfixes des clés et des jetons OAuth de la
// console Claude (`sk-ant-`) et ceux des jetons de GitHub
// (https://github.blog/engineering/platform-security/behind-githubs-new-authentication-token-formats/).
// `packages/sandbox/features/credential-shapes.feature` passe les mêmes copies et le même corpus par les deux lecteurs.
import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, resolve } from 'node:path';
import { unseenCharacters } from '@architect-os/contracts';
import { z } from 'zod';

export interface CredentialShape {
  /** Le nom que le refus peut donner, sans jamais répéter le texte. */
  readonly name: string;
  readonly pattern: RegExp;
}

/**
 * Le schéma du fichier. Un motif ne s'écrit qu'avec des lettres et des chiffres ASCII, `_`, `-`, `[`, `]`, `{`, `}` et
 * `,` : sur cet alphabet, sans drapeau, `re` de Python et `RegExp` de JavaScript lisent la même chose (pas de `\d`, qui
 * prend en Python les chiffres de toute écriture). La normalisation est nommée pour que les deux lecteurs refusent un
 * fichier qui en demanderait une autre.
 */
function shapesSchema() {
  return z.strictObject({
    normalisation: z.literal('remove-unseen-then-nfkc'),
    shapes: z
      .array(
        z.strictObject({
          name: z.string().regex(/^[a-z][a-z-]*$/),
          pattern: z.string().regex(/^[A-Za-z0-9_{},[\]-]+$/),
        }),
      )
      .min(1)
      .refine((shapes) => new Set(shapes.map(({ name }) => name)).size === shapes.length),
  });
}

/** Les formes d'un contenu déjà lu en JSON, dans l'ordre du fichier ; lève si le schéma le refuse ou si un motif ne se compile pas. */
export function parseCredentialShapes(raw: unknown): CredentialShape[] {
  return shapesSchema()
    .parse(raw)
    .shapes.map(({ name, pattern }) => ({ name, pattern: new RegExp(pattern) }));
}

/**
 * Le fichier committé, relatif au paquet du lanceur, pas au répertoire de travail.
 * Le même package.json couvre src/ (tsx) et dist/src/ (sortie de tsc).
 */
export function credentialShapesFile(): string {
  const packageRoot = dirname(findPackageJSON(import.meta.url)!);
  return resolve(packageRoot, '..', '..', '.github', 'claude-review', 'credential-shapes.json');
}

/**
 * Les formes d'un fichier. Une marque d'ordre est gardée, donc refusée par `JSON.parse`, comme par `json.load` de la
 * garde. Un octet qui n'est pas de l'UTF-8 n'a pas à être refusé ici : chaque chaîne du fichier est tenue à l'ASCII.
 */
export function readCredentialShapes(path = credentialShapesFile()): CredentialShape[] {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(readFileSync(path));
  return parseCredentialShapes(JSON.parse(text));
}

/** Les formes du fichier committé, lues au chargement du module : un fichier refusé ne laisse rien démarrer. */
export const CREDENTIAL_SHAPES: readonly CredentialShape[] = readCredentialShapes();

/**
 * Un texte tel qu'il se lit, comme le lisent les trois gardes Python (`visible` de `comment-guard.py`, `bot-guard.py`
 * et `publish.py`) : chaque fin de ligne de Markdown (CR LF, CR seul) devient un saut de ligne, tout autre caractère
 * de la classe du contrat (`unseenCharacters`, ce qui ne s'affiche pas) est retiré, puis les formes de compatibilité
 * sont repliées (NFKC). Un caractère qui ne s'affiche pas ne coupe donc ni une clé ni un mot ; un saut de ligne, que le
 * lecteur voit, les coupe (journal §285).
 */
export const visible = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(unseenCharacters(), (character) => (character === '\n' ? character : ''))
    .normalize('NFKC');

/** Le nom de la première forme que `text` porte tel qu'il se lit (`visible`), ou `undefined`. */
export function findCredential(
  text: string,
  shapes: readonly CredentialShape[] = CREDENTIAL_SHAPES,
): string | undefined {
  const read = visible(text);
  return shapes.find(({ pattern }) => pattern.test(read))?.name;
}

/**
 * Les échappes qu'écrit le dépôt et qui écrivent un caractère que `visible` retire. Celles de JSON (`quoted`,
 * `JSON.stringify`) : `\uXXXX` (une moitié d'une paire de substitution comprise) et les contrôles `\b`, `\t`, `\f` ;
 * les autres (`\n`, `\r`, `\"`, `\\`, `\/`) écrivent un caractère qui coupe une clé comme le font leurs deux
 * caractères. Et celle des pages de l'hôte (`\u{…}`, `packages/contracts/src/markdown.ts`, journal §287), un point de
 * code de un à six chiffres hexadécimaux. L'expression est construite dans une fonction : un littéral au niveau du
 * module ferait rejouer toute la suite pour chacun de ses mutants (Stryker).
 */
function hidingEscape(): RegExp {
  return /\\(?:u\{([0-9A-Fa-f]{1,6})\}|u[0-9A-Fa-f]{4}|[bft])/g;
}

/** Le plus grand point de code Unicode : au-delà, `\u{…}` n'écrit aucun caractère et reste tel quel. */
function lastCodePoint(): number {
  return 0x10ffff;
}

/** Le caractère qu'écrit une échappe de `hidingEscape` ; `braced`, les chiffres d'une échappe `\u{…}`. */
function written(escape: string, braced: string | undefined): string {
  if (braced === undefined) return JSON.parse(`"${escape}"`) as string;
  const codePoint = parseInt(braced, 16);
  return codePoint > lastCodePoint() ? escape : String.fromCodePoint(codePoint);
}

/**
 * Le nom de la première forme que porte un texte que l'hôte garde, relaie ou commite, ou `undefined` : le texte tel qu'il
 * se lit (`findCredential`), puis tel que ses échappes l'écrivent (`hidingEscape`). `quoted` et `JSON.stringify`
 * écrivent un caractère de la classe en échappe, et les pages de l'hôte en `\u{…}` : une clé coupée par `\u200b`
 * ou `\u{200b}` dans le texte est entière une fois l'échappe lue, et la lecture du texte seul ne la voyait pas
 * (journal §285). Les échappes sont lues après `visible`, pour qu'une échappe écrite en UTF-16 (ses octets NUL retirés)
 * se lise aussi. Les deux lectures restent : une forme qui commencerait par un chiffre hexadécimal perdrait, dans la
 * seconde, ses premiers caractères pris par une échappe qui la précède. Les gardes Python lisent un commentaire tel que
 * GitHub le rend, où une échappe est six caractères visibles : elles s'en tiennent à `visible`.
 */
export function findWrittenCredential(
  text: string,
  shapes: readonly CredentialShape[] = CREDENTIAL_SHAPES,
): string | undefined {
  return (
    findCredential(text, shapes) ?? findCredential(visible(text).replace(hidingEscape(), written), shapes)
  );
}

/**
 * Le nom de la première forme que portent les octets d'un fichier, quel que soit son encodage, ou `undefined`. Deux
 * lectures, toutes deux totales (aucun fichier n'est « binaire, donc non lu ») : en UTF-8, un octet invalide devenant
 * U+FFFD, pour ce qu'un texte donne à lire ; puis octet par octet (Latin-1), pour une clé écrite en UTF-16 ou en
 * UTF-32, ou posée parmi des octets qui ne sont pas du texte : `visible` en retire les octets NUL et tout autre octet
 * de contrôle, comme le reste de la classe. Chacune lit aussi les échappes de JSON (`findWrittenCredential`). Une forme
 * est de l'ASCII : aucune des deux lectures ne dépend de la machine.
 */
export function findCredentialInBytes(
  bytes: Uint8Array,
  shapes: readonly CredentialShape[] = CREDENTIAL_SHAPES,
): string | undefined {
  return (
    findWrittenCredential(new TextDecoder('utf-8').decode(bytes), shapes) ??
    findWrittenCredential(Buffer.from(bytes).toString('latin1'), shapes)
  );
}
