// What a delivery from a fork publishes (docs/design/journal/506.md), pure: which paths are the host's own, the text the
// operator supplies for the maintainer, and the page that is shown before anything is sent.
import { codePoint, unseenCharacter, unseenCharacters } from '@architect-os/contracts';
import type { ForkRefusal, ReplayedCheck } from './ports.js';
import type { Publication, Target } from './target.js';

/** The folders of the host at the root of a worktree: the steps, and the ledger of their errors. The list is closed. */
export function hostFolders(): readonly ['steps', 'reflection'] {
  return ['steps', 'reflection'];
}

/**
 * The folder of the host that `path` is under, undefined for a path of the maintainer. Whatever its case: a file system
 * that ignores case holds `Steps/a` and `steps/a` at one place.
 */
export function hostFolderOf(path: string): ReturnType<typeof hostFolders>[number] | undefined {
  const [first] = path.toLowerCase().split('/');
  return hostFolders().find((folder) => folder === first);
}

export function maintainerHolds(folder: ReturnType<typeof hostFolders>[number]): ForkRefusal {
  return folder === 'steps'
    ? 'le commit du mainteneur contient déjà un dossier steps'
    : 'le commit du mainteneur contient déjà un dossier reflection';
}

/** The text for the maintainer, as the operator wrote it: nothing is added to it, cut from it or replaced in it. */
export interface MaintainerText {
  readonly title: string;
  readonly body: string;
}

/**
 * The first line is the title, the second is empty, the rest is the body; or what is wrong, for the operator who
 * corrects it. A length is GitHub's to judge.
 */
export function maintainerText(text: string): MaintainerText | { readonly refused: string } {
  const [title, separator, ...rest] = text.split('\n') as [string, ...string[]];
  // GitHub drops the spaces around a title: what it shows would not be what was asked.
  if (title === '' || title !== title.trim())
    return { refused: 'its first line is the title, and is empty or starts or ends with a space' };
  if (separator) return { refused: 'its second line separates the title from the body, and is not empty' };
  const body = rest.join('\n');
  if (body.trim() === '') return { refused: 'its body, after the second line, is missing' };
  const unseen = unseenCharacter(text, true);
  if (unseen !== undefined) return { refused: `it holds a character nobody sees: ${codePoint(unseen)}` };
  return { title, body };
}

/** A value of the page on one line, each character nobody sees written as its code point. */
const shown = (value: string): string =>
  value.replace(unseenCharacters(), (found) => `<${codePoint(found)}>`);

/** What the page shows beside the target and the text. */
export interface ToPublish {
  readonly branch: string;
  readonly base: string;
  readonly reviewed: string;
  readonly commit: string;
  readonly files: readonly string[];
  readonly checks: readonly ReplayedCheck[];
  readonly draft: boolean;
}

/** The page the operator reads before the word that sends: every value that leaves the host, the text byte for byte. */
export function publicationPage(
  target: Target,
  publication: Publication,
  sent: ToPublish,
  text: MaintainerText,
): string {
  const { author } = publication;
  return [
    `Pull request to ${target.repository}, branch ${target.destination}${sent.draft ? ', as a draft' : ''}`,
    `From ${publication.repository}, new branch ${sent.branch}`,
    `Published commit: ${sent.commit}`,
    `  follows ${sent.base}, of the maintainer`,
    `  holds the change reviewed at ${sent.reviewed}, without ${hostFolders().join('/ nor ')}/`,
    `  written by ${shown(author.name)} <${shown(author.email)}>`,
    'Files changed:',
    ...sent.files.map((file) => `  ${shown(file)}`),
    'Checks replayed on the published commit:',
    ...sent.checks.map((check) => `  ${check.name}: passed in ${check.durationSeconds} s`),
    '',
    `Title: ${text.title}`,
    'Body:',
    text.body,
    '',
  ].join('\n');
}
