// The decision of the loop, played on a history the scenario writes (features/decision.feature), on the forge in memory
// and through the API of GitHub served on the loopback: both must give the decision the row expects.
import assert from 'node:assert/strict';
import { foldedPath } from '@architect-os/contracts';
import { decide, type LoopContext } from '../../src/domain/decide.js';
import type { ForgeReader, LoopDecision, LoopDocument } from '../../src/domain/ports.js';
import { GitHubForge } from '../../src/infrastructure/github-forge.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { startGitHub } from './github-server.js';
import {
  artifactFiles,
  BRANCH,
  documentPath,
  MANY_FILES,
  NAME,
  OPERATOR,
  REPOSITORY,
  RESOLVER,
  SECOND_OPERATOR,
  STRANGER,
  Story,
  type PullShape,
} from './story.js';
import { Given, Then, When, type LoopWorld } from './support.js';

interface Scene {
  story: Story;
  /** The head the event names; the head of the branch unless the scenario says otherwise. */
  head?: string;
  /** The commits of the Builds whose pull request the history opens, first to last. */
  readonly built?: string[];
}

const scene = (world: LoopWorld): Scene => world.state['loop'] as Scene;
const story = (world: LoopWorld): Story => scene(world).story;

/** How a pull request of a document departs from the regular one: merged by an operator, approved on its head. */
const SHAPES: Readonly<Record<string, (paths: string[]) => Partial<PullShape>>> = {
  '': () => ({}),
  'by the resolver': () => ({ by: RESOLVER }),
  'by an undeclared account': () => ({ by: STRANGER }),
  'with another file': (paths) => ({ paths: [...paths, 'src/other.ts'] }),
  'among 3001 files': (paths) => ({ paths: [...MANY_FILES, ...paths] }),
  'with a workflow': (paths) => ({ paths: [...paths, '.github/workflows/loop-stage.yml'] }),
  'with only the page': (paths) => ({ paths: paths.slice(-1) }),
  'with only the receipt': (paths) => ({ paths: paths.slice(0, 1) }),
  'with only the policy': () => ({ paths: ['steps/_review/demo/policy.json'] }),
  'without the policy': (paths) => ({
    paths: paths.filter((path) => path !== 'steps/_review/demo/policy.json'),
  }),
  'without the page': (paths) => ({ paths: paths.slice(0, -1) }),
  'without the receipt': (paths) => ({ paths: paths.slice(1) }),
  'without the Define': (paths) => ({
    paths: paths.filter((path) => path !== 'steps/_review/demo/define.json'),
  }),
  'with a foreign receipt': (paths) => ({
    paths: [...paths.slice(1), paths[0]!.replace('/demo/', '/other/')],
  }),
  'in reverse order': (paths) => ({ paths: paths.reverse() }),
  'into another branch': () => ({ base: 'step/other' }),
  'from a fork': () => ({ headRepository: 'stranger/architect-os' }),
  'from a deleted fork': () => ({ headRepository: null }),
  'approved on an earlier commit': () => ({ approval: 'earlier' }),
  'without approval': () => ({ approval: 'none' }),
  'with the approval withdrawn': () => ({ approval: 'withdrawn' }),
  'as a squash': () => ({ squash: true }),
  'approved by an undeclared account only': () => ({ approval: 'stranger' }),
  'approved and commented on after': () => ({ approval: 'commented' }),
  'approved and its later request for changes dismissed': () => ({ approval: 'dismissed' }),
  'approved by one operator, with changes requested by another': () => ({ approval: 'contested' }),
  'as a rebase of one commit': (paths) => ({ rebase: [paths] }),
  'as a rebase of two commits': (paths) => ({ rebase: [paths, paths] }),
  'split across two commits': (paths) => ({ rebase: [paths.slice(1), paths.slice(0, 1)] }),
  'squashing two commits': (paths) => ({ rebase: [paths.slice(1), paths.slice(0, 1)], squash: true }),
  'as a rebase starting with only a workflow': (paths) => ({
    rebase: [['.github/workflows/extra.yml'], paths],
  }),
  'as a rebase whose first commit adds a workflow': (paths) => ({
    rebase: [[...paths, '.github/workflows/evil.yml'], paths],
  }),
  'as a rebase whose last commit adds a workflow': (paths) => ({
    rebase: [paths, [...paths, '.github/workflows/evil.yml']],
  }),
  'whose merge the forge does not record': () => ({ recorded: 'nothing' }),
  'whose merge the forge records on another base': () => ({ recorded: 'elsewhere' }),
  'whose merge the forge records twice': () => ({ recorded: 'twice' }),
  'whose merge commit the forge records as a push': () => ({ recorded: 'push' }),
  'pushed by an App': () => ({ pusher: RESOLVER }),
  'pushed by an App without approval': () => ({ pusher: RESOLVER, approval: 'none' }),
};

/** One action of a history, as a row writes it. */
function play(world: LoopWorld, action: string): void {
  const told = story(world);
  const document = /^(merge|revert|push|open the pull request of) (intent|spec|plan)(?: (.*))?$/.exec(action);
  if (document !== null)
    return playDocument(told, document[1]!, document[2] as LoopDocument, document[3] ?? '');
  const last = (change: Partial<Story['pulls'][number]>) =>
    (told.pulls[told.pulls.length - 1] = { ...told.pulls.at(-1)!, ...change });
  const fixed: Record<string, () => unknown> = {
    'existing Step evidence': () => told.push(BRANCH, ['steps/demo/record.json']),
    'evidence for a longer name': () => told.push(BRANCH, ['steps/demo-extra/record.json']),
    'a legacy intent': () => told.merge(BRANCH, { paths: ['steps/demo/intent.md'] }),
    'a blocked Step path': () => told.push(BRANCH, ['steps/demo']),
    'a folded execution path': () => told.push(BRANCH, ['Steps/demo/record.json']),
    'an empty commit': () => told.push(BRANCH, []),
    'a separate pass report': () => told.push(BRANCH, [`reports/${NAME}/pass.json`]),
    'an unrelated commit': () => told.push(BRANCH, ['src/unrelated.ts']),
    'a workflow pushed on the branch': () => told.push(BRANCH, ['.github/workflows/loop-stage.yml']),
    'merge a pull request of another step': () =>
      told.merge(BRANCH, { paths: ['steps/_review/other/intent.md'] }),
    'merge a folded intent': () => told.merge(BRANCH, { paths: [`steps/_review/${NAME}/Intent.md`] }),
    'a folded Define': () => told.push(BRANCH, ['steps/_review/demo/DEFINE.json']),
    'a folded receipt': () => told.push(BRANCH, ['steps/_review/demo/Define-Review.json']),
    'replace the Define': () => told.push(BRANCH, ['steps/_review/demo/define.json']),
    'replace the receipt': () => told.push(BRANCH, ['steps/_review/demo/define-review.json']),
    'replace the Plan receipt': () => told.push(BRANCH, ['steps/_review/demo/reviewed-plan.json']),
    'replace the policy': () => told.push(BRANCH, ['steps/_review/demo/policy.json']),
    'a folded Plan receipt': () => told.push(BRANCH, ['steps/_review/demo/Reviewed-Plan.json']),
    'a folded policy': () => told.push(BRANCH, ['steps/_review/demo/POLICY.json']),
    'a report in a folded folder': () => told.push(BRANCH, ['Steps/_review/demo/report.md']),
    'a folded ancestor': () => told.push(BRANCH, ['Steps']),
    'a long s in the folder': () => told.push(BRANCH, ['ſteps/_review/demo/report.md']),
    'the merge is missing from the pull list': () => told.pulls.pop(),
    'merge a folded folder': () => told.merge(BRANCH, { paths: [`Steps/_review/${NAME}/intent.md`] }),
    'main moves on': () => told.push('main', ['src/main-moved.ts']),
    'main merged into the branch': () => mergeMain(told),
    'open the pull request of the build': () => openBuild(world, REPOSITORY),
    'open the pull request of the build from a fork': () => openBuild(world, 'stranger/architect-os'),
    'force push the commit below the head': () =>
      (told.refs[BRANCH] = told.commits[told.refs[BRANCH]!]!.parents[0]!),
    'the forge cuts every tree after 2 entries': () => (told.treeEntries = 2),
    'a push of 3001 files': () => told.push(BRANCH, MANY_FILES),
    'close it': () => last({ open: false }),
    'merge it': () => last({ open: false, mergeCommit: told.push('main', ['src/built.ts']) }),
    'push on it': () => last({ headSha: told.change(told.pulls.at(-1)!.headSha, ['src/pushed.ts']) }),
    'open a pull request into main from another branch': () =>
      told.open('main', told.refs[BRANCH]!, { paths: ['src/built.ts'], headRef: 'feature/other' }),
    'main is deleted': () => delete told.refs['main'],
    'a second pull request claims the merge of the head': () => claimTwice(told),
  };
  assert.ok(fixed[action], `no action "${action}"`);
  fixed[action]();
}

function playDocument(told: Story, verb: string, document: LoopDocument, how: string): void {
  const paths = artifactFiles(document);
  const shape = SHAPES[how];
  assert.ok(shape, `no way "${how}"`);
  if (verb === 'push') return void told.push(BRANCH, paths);
  if (verb === 'open the pull request of')
    return void told.open(BRANCH, told.refs[BRANCH]!, { paths, ...shape(paths) });
  told.merge(BRANCH, { paths, remove: verb === 'revert', ...shape(paths) });
}

function mergeMain(told: Story): void {
  const tip = told.refs[BRANCH]!;
  const main = told.refs['main']!;
  const tree = [...new Set([...told.treeOf(tip), ...told.treeOf(main)])].sort();
  const added = tree.filter((path) => !told.treeOf(tip).includes(path));
  told.refs[BRANCH] = told.write([tip, main], added, tree);
}

function openBuild(world: LoopWorld, headRepository: string): void {
  const told = story(world);
  told.open('main', told.refs[BRANCH]!, {
    paths: ['src/built.ts'],
    headRef: `deliver/${NAME}`,
    headRepository,
  });
  const built = [...(scene(world).built ?? []), told.pulls.at(-1)!.headSha];
  world.state['loop'] = { ...scene(world), built } satisfies Scene;
}

/** A second merged pull request into the branch whose merge commit the forge also gives as the head: two claims. */
function claimTwice(told: Story): void {
  const head = told.refs[BRANCH]!;
  const first = told.pulls.find((pull) => pull.mergeCommit === head)!;
  const number = told.pulls.length + 1;
  told.pulls.push({ ...first, number, headRef: `artifact-${number}` });
  told.pullFiles[number] = told.pullFiles[first.number]!;
  told.reviews[number] = told.reviews[first.number]!;
}

Given('a step branch cut from main', function () {
  this.state['loop'] = { story: new Story() } satisfies Scene;
});

Given('a step branch cut from main once it holds the intent', function () {
  const told = new Story();
  told.refs[BRANCH] = told.push('main', [documentPath('intent')]);
  this.state['loop'] = { story: told } satisfies Scene;
});

Given('a step branch cut from a history main does not share', function () {
  const told = new Story();
  told.refs[BRANCH] = told.write([], ['README.md'], ['README.md']);
  this.state['loop'] = { story: told } satisfies Scene;
});

Given('a step branch cut from a history main does not share, which then merges main', function () {
  const told = new Story();
  told.refs[BRANCH] = told.write([], ['README.md'], ['README.md']);
  mergeMain(told);
  this.state['loop'] = { story: told } satisfies Scene;
});

Given('the step branch then plays {string}', function (history: string) {
  if (history === 'nothing') return;
  for (const action of history.split(', then ')) play(this, action);
});

When('the loop decides on the commit below the head', function () {
  const told = story(this);
  scene(this).head = told.commits[told.refs[BRANCH]!]!.parents[0]!;
});

When('the loop decides on the head', function () {
  delete scene(this).head;
});

/** The context the job gives the decision: this repository's target, which declares two operators. */
function contextOf(world: LoopWorld): LoopContext {
  const told = story(world);
  const head = scene(world).head ?? told.refs[BRANCH]!;
  return {
    repository: REPOSITORY,
    branch: BRANCH,
    name: NAME,
    head,
    destination: 'main',
    workPrefix: 'deliver/',
    operators: [OPERATOR, SECOND_OPERATOR],
  };
}

const shown = (decision: LoopDecision): string =>
  'stage' in decision ? decision.stage : `nothing: ${decision.refusal}`;

Then(
  'the loop triggers {string}, in memory and through the API of GitHub',
  async function (expected: string) {
    await bothDecide(this, contextOf(this), expected);
  },
);

Then(
  'the delivery of the {word} built commit finds {string}, in memory and through the API of GitHub',
  async function (which: string, expected: string) {
    const delivered = scene(this).built!.at(which === 'first' ? 0 : -1)!;
    await bothDecide(this, contextOf(this), expected, delivered);
  },
);

Then(
  'the loop triggers {string} at the merge of the {word}, never at the head, in memory and through the API of GitHub',
  async function (stage: string, document: LoopDocument) {
    const told = story(this);
    const path = documentPath(document);
    const pull = told.pulls.find((each) => told.pullFiles[each.number]?.includes(path))!;
    assert.notEqual(pull.mergeCommit, told.refs[BRANCH]);
    assert.equal(told.lastDocument, pull.mergeCommit);
    await bothDecide(this, contextOf(this), stage);
  },
);

/** The decision on the forge in memory and through the API of GitHub: both the one expected. */
async function bothDecide(
  world: LoopWorld,
  context: LoopContext,
  expected: string,
  delivered?: string,
): Promise<void> {
  const told = story(world);
  async function decision(reader: ForgeReader) {
    const result = decide(reader, context, delivered);
    await assert.doesNotReject(
      result,
      'A complete history must produce a decision, including named refusals',
    );
    return result;
  }
  const memory = await decision(new InMemoryForge(told.history()));
  const github = await startGitHub(world, REPOSITORY, told);
  const remote = await decision(
    new GitHubForge({ api: github.api, repository: REPOSITORY, token: github.token }),
  );
  assert.equal(shown(memory), expected);
  assert.deepEqual(remote, memory);
  // The state the stage starts from: the commit that last changed a document, whatever was pushed after it.
  if ('since' in memory) assert.equal(memory.since, told.lastDocument);
}

Then('the path {string} collides with the anchor {string}', function (path: string, anchor: string) {
  assert.equal(foldedPath([path], [anchor]), path);
});
