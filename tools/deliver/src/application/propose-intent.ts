import { foldedPath, REVIEW_ROOT, reviewFolder } from '@architect-os/contracts';
import type { IntentForge } from '../domain/ports.js';
import type { Target } from '../domain/target.js';

// A proposal must leave Step free to create its own evidence folder at execution time.
export function stagePathOccupied(paths: readonly string[], name: string): boolean {
  const anchors = ['steps/' + name, reviewFolder(name)];
  return (
    paths.some(
      (path) =>
        path === 'steps' ||
        path === REVIEW_ROOT ||
        anchors.some((dir) => path === dir || path.startsWith(dir + '/')),
    ) || foldedPath(paths, anchors) !== undefined
  );
}

/** The local operator authors this proposal. A different declared developer must approve its head.
 * The forge can create references, never move them. A restart can reuse the proposal only if the
 * entire tree and the sole parent match, including any files outside the intent directory. */
export function proposeIntent(forge: IntentForge, target: Target, name: string, content: string) {
  const { repository, destination, operators } = target;
  if (!operators || operators === 'none' || target.requires.identity !== 'operator')
    return 'INTENT_OPERATOR_REQUIRED';
  if (forge.canonicalName() !== repository) return 'INTENT_REPOSITORY_MISMATCH';
  const user = forge.operator();
  if (!operators.includes(user.id)) return 'INTENT_OPERATOR_UNDECLARED';
  if (!operators.some((id) => id !== user.id)) return 'INTENT_USE_DELIVERY_APP';
  const base = forge.branchHead(destination);
  if (!base) return 'INTENT_DESTINATION_MISSING';
  const branch = 'step/' + name;
  const head = 'intent/' + name;
  const step = forge.branchHead(branch);
  if (step !== undefined && step !== base) return 'INTENT_STEP_OCCUPIED';
  const snapshot = forge.snapshot(base);
  if (stagePathOccupied(snapshot.paths, name)) return 'INTENT_PATH_OCCUPIED';
  const path = reviewFolder(name) + '/intent.md';
  const title = 'Propose the intent for ' + name;
  const previous = forge.branchHead(head);
  const tree = forge.addDocument(snapshot.tree, path, content);
  if (previous !== undefined && !forge.matchesCommit(previous, base, tree)) return 'INTENT_HEAD_OCCUPIED';
  const hash = previous ?? forge.commitDocument(base, tree, title);
  if (step === undefined) forge.createBranch(branch, base);
  if (previous === undefined) forge.createBranch(head, hash);
  if (forge.branchHead(branch) !== base) return 'INTENT_STEP_MOVED';
  const pull = forge.openPullRequest({
    head,
    base: branch,
    hash,
    title,
    body: `Review ${path}. A different declared developer must approve this revision before merge.`,
  });
  if (!pull.ok) return pull.reason;
  if (pull.author !== user.login) return 'INTENT_AUTHOR_MISMATCH';
  return { branch, base, head: hash, url: pull.url, created: pull.created };
}
