import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { completeReviewTree, REVIEW_ROOT } from '@architect-os/contracts';

/**
 * What git could commit under `steps/`: the first component of each path (a step folder, or an entry of `steps/`) and,
 * for each, its second components (the files of the folder, with full paths for the review tree). Tracked paths and untracked ones that the rules of the
 * repository do not ignore; the exclusion file of the host is not read, as the fingerprint does not read it. What git
 * ignores, and an empty directory, do not appear: they can never be committed, so the rule does not judge them.
 */
export function committable(repository: string): Map<string, Set<string>> {
  const listed = execFileSync(
    'git',
    [
      '-c',
      'core.excludesFile=/dev/null',
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      'steps',
    ],
    { cwd: repository, encoding: 'utf8' },
  );
  const folders = new Map<string, Set<string>>();
  for (const path of listed.split('\0').filter((entry) => entry !== '')) {
    const [, name, file] = path.split('/') as [string, string, string | undefined];
    const files = folders.get(name) ?? new Set<string>();
    if (file !== undefined) files.add('steps/' + name === REVIEW_ROOT ? path : file);
    folders.set(name, files);
  }
  return folders;
}

/** Walk through real directories only. Tracked paths missing on disk still count as defects. */
export function reviewDefect(steps: string, files?: ReadonlySet<string>): string | null {
  const repository = dirname(steps);
  const review = join(repository, REVIEW_ROOT);
  const refused = REVIEW_ROOT + ': review layout is refused';
  if (!lstatSync(review, { throwIfNoEntry: false })?.isDirectory()) return refused;
  const paths =
    files ??
    new Set(
      readdirSync(review, { withFileTypes: true }).flatMap((entry) => {
        const folder = REVIEW_ROOT + '/' + entry.name;
        return entry.isDirectory()
          ? readdirSync(join(repository, folder)).map((file) => folder + '/' + file)
          : [folder];
      }),
    );
  const entries = [];
  for (const path of paths) {
    const parts = path.split('/');
    if (parts.length !== 4 || !lstatSync(join(review, parts[2]!), { throwIfNoEntry: false })?.isDirectory())
      return refused;
    const stat = lstatSync(join(repository, path), { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1 || (stat.mode & 0o111) !== 0) return refused;
    entries.push({ path, mode: '100644', size: stat.size });
  }
  return completeReviewTree(entries) ? null : refused;
}
