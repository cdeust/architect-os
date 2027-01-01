// What the push of a step branch triggers (docs/design/journal/336.md): a pure function of what the forge holds. No
// registry: the state of the chain is the commit that last changed one of its documents, and the newest head of the
// branch, which descends from it, triggers its stage as long as no pull request of the stage's output exists for it. A
// push that changes no document after a merge therefore still triggers the stage of that merge, whose own run a newer
// push overtook; once the output exists, nothing triggers it again.
import {
  artifactPaths,
  exactPaths,
  firstParentChain,
  lastChange,
  validatedDocuments,
  type LoopContext,
} from './chain.js';
import { foldedPath, reviewFolder } from '@architect-os/contracts';
import { DOCUMENTS, type ForgeReader, type LoopDecision } from './ports.js';

export type { LoopContext } from './chain.js';

const STAGES = ['spec', 'plan', 'build'] as const;
type Stage = (typeof STAGES)[number];

/**
 * The stage the chain at `context.head` triggers, or the named reason it triggers none. A delivery started again gives
 * the commit it delivers, `delivered`: the pull request it opened itself then hides nothing (journal §499).
 */
export async function decide(
  forge: ForgeReader,
  context: LoopContext,
  delivered?: string,
): Promise<LoopDecision> {
  if ((await forge.branchHead(context.branch)) !== context.head) return { refusal: 'LOOP_HEAD_SUPERSEDED' };
  const history = await firstParentChain(forge, context);
  if (typeof history === 'string') return { refusal: history };
  const { chain, base } = history;
  const tree = await forge.tree(context.head);
  const paths = DOCUMENTS.flatMap((document) => artifactPaths(context.name, document));
  const terminal = 'steps/' + context.name;
  const folded = foldedPath(tree, [terminal, reviewFolder(context.name), ...paths]);
  if (folded !== undefined) return { refusal: `LOOP_PATH_FOLDED: ${folded}` };
  if (tree.some((path) => path === terminal || path.startsWith(terminal + '/')))
    return { refusal: 'LOOP_STEP_OCCUPIED' };
  const held = await validatedDocuments(forge, context, chain, tree);
  if (typeof held === 'string') return { refusal: held };
  if (held.length === 0) return { refusal: 'LOOP_CHAIN_MISSING: intent' };
  const since = chain[lastChange(chain, paths)]!;
  const stage = STAGES[held.length - 1]!;
  if (await outputExists(forge, context, stage, since.sha, delivered))
    return { refusal: `LOOP_OUTPUT_EXISTS: ${stage}` };
  return stage === 'build' ? { stage, since: since.sha, base_sha: base } : { stage, since: since.sha };
}

/**
 * Whether the pull request a stage opens already exists, open or merged, for this state of the chain: a pull request of
 * this repository whose head descends from the state. For `spec` and `plan`, into the step branch, changing exactly
 * the files of the stage; for `build`, from the work branch of the step into the destination. On the commit `delivered`,
 * the open pull request is the one its delivery opened, and is passed over; a closed one was closed by a person, and
 * counts even unmerged, or the delivery would open another.
 */
async function outputExists(
  forge: ForgeReader,
  context: LoopContext,
  stage: Stage,
  since: string,
  delivered: string | undefined,
): Promise<boolean> {
  const base = stage === 'build' ? context.destination : context.branch;
  for (const pull of await forge.pullsInto(base)) {
    if (pull.headRepository !== context.repository) continue;
    if (pull.headSha === delivered ? pull.open : !(pull.open || pull.mergeCommit !== null)) continue;
    if (!(await outputShaped(forge, context, stage, pull))) continue;
    if (await forge.descends(since, pull.headSha)) return true;
  }
  return false;
}

async function outputShaped(
  forge: ForgeReader,
  context: LoopContext,
  stage: Stage,
  pull: { readonly number: number; readonly headRef: string },
): Promise<boolean> {
  if (stage === 'build') return pull.headRef === `${context.workPrefix}${context.name}`;
  const files = await forge.pullFiles(pull.number);
  return exactPaths(files, artifactPaths(context.name, stage));
}
