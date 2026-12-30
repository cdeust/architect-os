// The text for the maintainer, from a file the operator wrote on the host (docs/design/journal/506.md). The host never
// writes one: some projects refuse a description that no person wrote.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, sep } from 'node:path';
import { findWrittenCredential } from '@architect-os/sandbox';
import { maintainerText, type MaintainerText } from '../domain/publication.js';

/** The bytes of a regular file outside the worktree, where a session cannot have written it; undefined otherwise. */
function outside(path: string, worktree: string): Uint8Array | undefined {
  let bytes: Uint8Array | undefined;
  try {
    const own = isAbsolute(path) && lstatSync(path).isFile();
    if (own && !realpathSync(path).startsWith(realpathSync(worktree) + sep)) bytes = readFileSync(path);
  } catch {
    // Absent, or not readable by this account.
  }
  return bytes;
}

/** The title and the body, or why the file is refused: its text is never repeated. */
export function operatorText(path: string, worktree: string): MaintainerText | { readonly refused: string } {
  const bytes = outside(path, worktree);
  if (bytes === undefined)
    return { refused: 'it is not a readable file, by its absolute path, outside the worktree' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { refused: 'it is not UTF-8' };
  }
  const credential = findWrittenCredential(text);
  return credential === undefined
    ? maintainerText(text)
    : { refused: `it holds a credential: ${credential}` };
}
