// Private, first-pass only. A reviewed Plan is not permission to publish its source.
// The three operator-written extracts never come from the intent, journal or launcher.
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, dirname } from 'node:path';
import { checkPrivateDirectory } from './state-journal.js';
import { insideCheckout } from './step-intake.js';
import { readPrivateText } from './private-text.js';
import { findCredential } from './credential-shapes.js';
import type { PassBlob } from './pass-commit.js';

export function documentNames() {
  return ['intent.md', 'spec.md', 'plan.md'] as const;
}
type DocumentName = ReturnType<typeof documentNames>[number];
export function byDocument<T>(value: (name: DocumentName) => T): Record<DocumentName, T> {
  return Object.fromEntries(documentNames().map((name) => [name, value(name)])) as Record<DocumentName, T>;
}

/** Only the dedicated, explicitly selected texts. No fallback to a similarly named private artifact. */
export function readExtracts(directory: string, uid: number | undefined) {
  if (uid === undefined || !isAbsolute(directory)) throw Error('DOCUMENT_DIRECTORY');
  // The host's existing state directory, already denied to all sessions. The operator writes
  // only separately prepared extracts in a dedicated immediate child. Never read a journal.
  const runtime = process.env.ARCHITECT_OS_RUNTIME_ROOT;
  if (!runtime || dirname(directory) !== join(runtime, 'state')) throw Error('DOCUMENT_DIRECTORY');
  const stat = lstatSync(directory);
  checkPrivateDirectory(dirname(directory), lstatSync(runtime, { bigint: true }).dev);
  if (
    !stat.isDirectory() ||
    insideCheckout(directory) ||
    realpathSync.native(directory) !== directory ||
    stat.uid !== uid ||
    (stat.mode & 0o7777) !== 0o700
  )
    throw Error('DOCUMENT_DIRECTORY');
  return byDocument((name) => {
    const text = readPrivateText(
      join(directory, name.replace('.md', '.public.md')),
      uid,
      'DOCUMENT_FILE',
      true,
    );
    // A bounded document with one unambiguous ending; no terminal controls or hidden format characters.
    if (
      !text.trim() ||
      !text.endsWith('\n') ||
      Buffer.byteLength(text) > 4096 ||
      text.split('\n').some((line) => /[\p{Cf}\p{Cc}\p{Zl}\p{Zp}]/u.test(line)) ||
      findCredential(text)
    )
      throw Error('DOCUMENT_TEXT');
    return text;
  });
}

/** Git, not the pre-index working files, is the evidence just before the branch advances. */
export function verifyDocumentBlobs(
  step: string,
  consent: { readonly digests: Readonly<Record<DocumentName, string>> },
  blobs: readonly PassBlob[],
) {
  for (const name of documentNames()) {
    const matches = blobs.filter((b) => b.path === 'steps/' + step + '/' + name);
    const blob = matches[0];
    if (
      matches.length !== 1 ||
      !blob ||
      blob.size > 4096 ||
      createHash('sha256').update(blob.read()).digest('hex') !== consent.digests[name]
    )
      throw Error('DOCUMENT_MISMATCH');
  }
}
