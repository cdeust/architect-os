// The branch proposed to a maintainer (docs/design/journal/506.md), in two acts that two jobs play. `checkUpstream` writes
// the commit and plays the checks of the target on it: that is code nobody of ours wrote, so its job holds nothing to
// steal. `createUpstream` runs none of it: it writes the same commit again from the reviewed objects, takes from the first
// act the name of the tested commit alone, and creates the branch only when the two are one.
import { proposalLink, upstreamBranch, type UpstreamTarget } from '../domain/upstream.js';
import type {
  Assembly,
  BuildPull,
  Refused,
  Replay,
  ReplayedCheck,
  TargetRemote,
  UpstreamRemote,
} from '../domain/upstream-ports.js';
import { proposedCommit, type BuildMerge, type ProposedCommit } from './upstream-commit.js';

/** The merged Build, as the judge of the merge and the approved Intent name it. */
export interface MergedStep extends BuildMerge {
  readonly name: string;
  /** The title of the Intent: the message of the commit, and the title the link proposes. */
  readonly title: string;
}

/** What the job of the checks says of the commit: names, never objects. */
export interface TestedCommit {
  readonly base: string;
  readonly commit: string;
}

export interface CommitPorts {
  readonly assembly: Assembly;
  readonly upstream: UpstreamRemote;
  readonly target: TargetRemote;
}

/** The commit of this step on `base`, a commit the branch of the maintainer holds at `tip`. */
function commitOn(
  base: string,
  tip: string,
  step: MergedStep,
  { upstream }: UpstreamTarget,
  { assembly, target }: CommitPorts,
): ProposedCommit | Refused {
  if (!target.isAncestor(base, tip))
    return { reason: "la base n'est pas un commit de la branche du mainteneur" };
  return proposedCommit(step, base, { message: step.title, author: upstream.author }, assembly);
}

/**
 * The base of a first run is the branch of the maintainer as it is. A run played again finds the branch it created: the
 * commit keeps the base it had, or a maintainer who moved in between would make it another one.
 */
function baseOf(existing: string | undefined, tip: string, target: TargetRemote): string {
  return existing === undefined ? tip : (target.parents(existing)[0] ?? tip);
}

const TAKEN: Refused = { reason: 'cette branche existe déjà avec un autre contenu' };

export async function checkUpstream(
  step: MergedStep,
  target: UpstreamTarget,
  ports: CommitPorts & { readonly replay: Replay },
): Promise<(ProposedCommit & { readonly checks: readonly ReplayedCheck[] }) | Refused> {
  const existing = ports.target.remoteHead(upstreamBranch(step.name));
  const tip = ports.upstream.tip();
  const proposed = commitOn(baseOf(existing, tip, ports.target), tip, step, target, ports);
  if ('reason' in proposed) return existing === undefined ? proposed : TAKEN;
  if (existing !== undefined && existing !== proposed.commit) return TAKEN;
  const checks = await ports.replay.play(proposed.commit, target.checks);
  return checks.every((check) => check.passed)
    ? { ...proposed, checks }
    : { reason: 'un contrôle a échoué sur le commit proposé' };
}

export function createUpstream(
  step: MergedStep,
  tested: TestedCommit,
  target: UpstreamTarget,
  ports: CommitPorts & { readonly pull: BuildPull; readonly quote: (path: string) => string },
): { readonly branch: string; readonly commit: string; readonly link: string } | Refused {
  const proposed = commitOn(tested.base, ports.upstream.tip(), step, target, ports);
  if ('reason' in proposed) return proposed;
  const { commit, moved } = proposed;
  if (commit !== tested.commit)
    return { reason: "le commit proposé n'est pas celui que les contrôles ont joué" };
  const branch = upstreamBranch(step.name);
  const existing = ports.target.remoteHead(branch);
  if (existing !== undefined && existing !== commit) return TAKEN;
  if (existing === undefined && ports.target.push(commit, branch, true) === 'refused')
    return { reason: 'la création de la branche est refusée' };
  const link = proposalLink(target, branch, step.title);
  if (!ports.pull.comments().some((text) => text.includes(link)))
    ports.pull.comment(invitation(target, branch, link) + advance(moved.map(ports.quote)));
  return { branch, commit, link };
}

/** What the operator reads on the pull request they merged. */
const invitation = ({ upstream }: UpstreamTarget, branch: string, link: string): string =>
  `The branch \`${branch}\` holds this change alone, on \`${upstream.branch}\` of ${upstream.repository}. ` +
  `[Open the pull request](${link}): you write its text, and the maintainer decides.`;

/** What a merge without a conflict can still get wrong, and no check sees. */
export const misplaced = (): string =>
  'A reviewed line can now stand under the wrong heading or the wrong version, such as in the notes of a release they ' +
  'published since.';

/** What the operator reads besides, when the maintainer's version of a file was not the reviewed one. */
const advance = (files: readonly string[]): string =>
  files.length === 0
    ? ''
    : `\n\nThe maintainer's branch no longer held the version of these files that was reviewed: ` +
      `${files.map((file) => `\`${file}\``).join(', ')}. The reviewed difference was put on their version without a ` +
      `conflict, and the checks passed on the result. ${misplaced()} Look for one in each file, on the branch, before you ` +
      `open the pull request.`;
