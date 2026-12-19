// The decision of the loop, played on a history the scenario writes (features/decision.feature), on the forge in memory
// and through the API of GitHub served on the loopback: both must give the decision the row expects.
import assert from 'node:assert/strict';
import { foldedPath } from '../../src/domain/fold.js';
import { decide, type LoopContext } from '../../src/domain/decide.js';
import type { LoopDecision, LoopDocument } from '../../src/domain/ports.js';
import { GitHubForge } from '../../src/infrastructure/github-forge.js';
import { InMemoryForge } from '../../src/infrastructure/in-memory-forge.js';
import { startGitHub } from './github-server.js';
import {
  BRANCH,
  documentPath,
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
}

const scene = (world: LoopWorld): Scene => world.state['loop'] as Scene;
const story = (world: LoopWorld): Story => scene(world).story;

/** How a pull request of a document departs from the regular one: merged by an operator, approved on its head. */
const SHAPES: Readonly<Record<string, (path: string) => Partial<PullShape>>> = {
  '': () => ({}),
  'by the resolver': () => ({ by: RESOLVER }),
  'by an undeclared account': () => ({ by: STRANGER }),
  'with another file': (path) => ({ paths: [path, 'src/other.ts'] }),
  'with a workflow': (path) => ({ paths: [path, '.github/workflows/loop-stage.yml'] }),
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
  'as a rebase of two commits': (path) => ({ rebase: [[path], [path]] }),
  'as a rebase starting with only a workflow': (path) => ({
    rebase: [['.github/workflows/extra.yml'], [path]],
  }),
  'as a rebase whose first commit adds a workflow': (path) => ({
    rebase: [[path, '.github/workflows/evil.yml'], [path]],
  }),
  'as a rebase whose last commit adds a workflow': (path) => ({
    rebase: [[path], [path, '.github/workflows/evil.yml']],
  }),
  'whose merge the forge does not record': () => ({ recorded: 'nothing' }),
  'whose merge the forge records on another base': () => ({ recorded: 'elsewhere' }),
  'whose merge the forge records twice': () => ({ recorded: 'twice' }),
  'whose merge commit the forge records as a push': () => ({ recorded: 'push' }),
  'pushed by an undeclared account and again by the operator': () => ({ pusher: 'twice' }),
  'pushed by an undeclared account': () => ({ pusher: STRANGER }),
  'pushed by a deleted account': () => ({ pusher: null }),
  'whose head the forge does not record': () => ({ pusher: 'unrecorded' }),
  'pushed first by an undeclared account and last by the operator': () => ({ pusher: 'under' }),
  'whose first push the forge does not record': () => ({ pusher: 'cut' }),
  'whose head the forge records on a commit the branch never held': () => ({ pusher: 'gap' }),
  'on a branch with two operator pushes': () => ({ pusher: 'two' }),
  'with a deletion at merge time': () => ({ pusher: 'deleted' }),
  'with a head re-created after the merge': () => ({ pusher: 'later' }),
  'with a push at merge time': () => ({ pusher: 'same' }),
  'with a nonzero creation base': () => ({ pusher: 'badOrigin' }),
  'with a push instead of a creation': () => ({ pusher: 'invalidCreation' }),
  'with another recorded head': () => ({ pusher: 'missingHead' }),
  'pushed on by an undeclared account after its merge': () => ({ pusher: 'after' }),
  'on a branch name an undeclared account used before': () => ({ pusher: 'reused' }),
};

/** One action of a history, as a row writes it. */
function play(world: LoopWorld, action: string): void {
  const told = story(world);
  const document = /^(merge|revert|push|open the pull request of) (intent|spec|plan)(?: (.*))?$/.exec(action);
  if (document !== null)
    return playDocument(told, document[1]!, document[2] as LoopDocument, document[3] ?? '');
  const fixed: Record<string, () => unknown> = {
    'an empty commit': () => told.push(BRANCH, []),
    'a pass report under the folder': () => told.push(BRANCH, [`steps/${NAME}/reports/pass.json`]),
    'an unrelated commit': () => told.push(BRANCH, ['src/unrelated.ts']),
    'a workflow pushed on the branch': () => told.push(BRANCH, ['.github/workflows/loop-stage.yml']),
    'merge a pull request of another step': () => told.merge(BRANCH, { paths: ['steps/other/intent.md'] }),
    'merge a folded intent': () => told.merge(BRANCH, { paths: [`steps/${NAME}/Intent.md`] }),
    'a report in a folded folder': () => told.push(BRANCH, ['Steps/demo/report.md']),
    'a folded ancestor': () => told.push(BRANCH, ['Steps']),
    'a long s in the folder': () => told.push(BRANCH, ['ſteps/demo/report.md']),
    'the merge is missing from the pull list': () => told.pulls.pop(),
    'merge a folded folder': () => told.merge(BRANCH, { paths: [`Steps/${NAME}/intent.md`] }),
    'main moves on': () => told.push('main', ['src/main-moved.ts']),
    'main merged into the branch': () => mergeMain(told),
    'open the pull request of the build': () => openBuild(told, REPOSITORY),
    'open the pull request of the build from a fork': () => openBuild(told, 'stranger/architect-os'),
    'force push the commit below the head': () =>
      (told.refs[BRANCH] = told.commits[told.refs[BRANCH]!]!.parents[0]!),
    'the forge truncates the tree of the head': () => truncate(told, 'tree'),
    'the forge truncates the files of the head': () => truncate(told, 'paths'),
    'close it': () => (told.pulls[told.pulls.length - 1] = { ...told.pulls.at(-1)!, open: false }),
    'cut its files': () => (told.pullFiles[told.pulls.length] = 'truncated'),
    'open a pull request into main from another branch': () =>
      told.open('main', told.refs[BRANCH]!, { paths: ['src/built.ts'], headRef: 'feature/other' }),
    'main is deleted': () => delete told.refs['main'],
    'a second pull request claims the merge of the head': () => claimTwice(told),
  };
  assert.ok(fixed[action], `no action "${action}"`);
  fixed[action]();
}

function playDocument(told: Story, verb: string, document: LoopDocument, how: string): void {
  const path = documentPath(document);
  const shape = SHAPES[how];
  assert.ok(shape, `no way "${how}"`);
  if (verb === 'push') return void told.push(BRANCH, [path]);
  if (verb === 'open the pull request of')
    return void told.open(BRANCH, told.refs[BRANCH]!, { paths: [path], ...shape(path) });
  told.merge(BRANCH, { paths: [path], remove: verb === 'revert', ...shape(path) });
}

function mergeMain(told: Story): void {
  const tip = told.refs[BRANCH]!;
  const main = told.refs['main']!;
  const tree = [...new Set([...told.treeOf(tip), ...told.treeOf(main)])].sort();
  const added = tree.filter((path) => !told.treeOf(tip).includes(path));
  told.refs[BRANCH] = told.write([tip, main], added, tree);
}

function openBuild(told: Story, headRepository: string): void {
  told.open('main', told.refs[BRANCH]!, {
    paths: ['src/built.ts'],
    headRef: `deliver/${NAME}`,
    headRepository,
  });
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

function truncate(told: Story, key: 'tree' | 'paths'): void {
  const head = told.refs[BRANCH]!;
  told.commits[head] = { ...told.commits[head]!, [key]: 'truncated' };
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

Then(
  'the loop triggers a refusal of the truncated head, in memory and through the API of GitHub',
  async function () {
    const context = contextOf(this);
    await bothDecide(this, context, `nothing: LOOP_COMMIT_TRUNCATED: ${context.head}`);
  },
);

const shown = (decision: LoopDecision): string =>
  'stage' in decision ? decision.stage : `nothing: ${decision.refusal}`;

Then(
  'the loop triggers {string}, in memory and through the API of GitHub',
  async function (expected: string) {
    await bothDecide(this, contextOf(this), expected);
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
async function bothDecide(world: LoopWorld, context: LoopContext, expected: string): Promise<void> {
  const told = story(world);
  const memory = await decide(new InMemoryForge(told.history()), context);
  const github = await startGitHub(world, REPOSITORY, () => told.history());
  const remote = await decide(
    new GitHubForge({ api: github.api, repository: REPOSITORY, token: github.token }),
    context,
  );
  assert.equal(shown(memory), expected);
  assert.deepEqual(remote, memory);
  // The state the stage starts from: the commit that last changed a document, whatever was pushed after it.
  if ('since' in memory) assert.equal(memory.since, told.lastDocument);
}

Then('the path {string} collides with the anchor {string}', function (path: string, anchor: string) {
  assert.equal(foldedPath([path], [anchor]), path);
});
