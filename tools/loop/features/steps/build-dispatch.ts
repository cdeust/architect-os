// The accepted merges a Build and its delivery read again before they act (features/command.feature).
import assert from 'node:assert/strict';
import { BuildDispatchRefusal, verifyBuildDispatch } from '../../src/main.js';
import { digest, feature, jobInputs, runOf, scene, serveIntent, source } from './command-scene.js';
import { BRANCH, OPERATOR, REPOSITORY, STRANGER } from './story.js';
import { Then } from './support.js';

Then(
  /^the (Build|delivery) reread after "(.+)" returns "(.+)" without publishing a check$/,
  async function (reader: string, change: string, result: string) {
    const found = scene(this);
    const github = found.github!;
    const story = found.story!;
    const plan = story.pulls[2]!;
    const spec = story.pulls[1]!;
    const original = {
      step: 'demo',
      base_sha: found.base!,
      execution_sha: story.lastDocument!,
      accepted_intent_v1: { source_sha256: digest(source), feature_sha256: digest(feature) },
      provider: 'anthropic' as 'anthropic' | 'openai' | 'google',
    };
    const expected = structuredClone(original);
    let delivered = 'b'.repeat(40);
    const openBuild = () => {
      story.open('main', story.refs[BRANCH]!, { paths: ['src/built.ts'], headRef: 'deliver/demo' });
      return story.pulls.at(-1)!.headSha;
    };
    const changes: Record<string, () => void> = {
      'its pull request opened': () => (delivered = openBuild()),
      'another pull request opened': openBuild,
      'main advances': () => story.push('main', ['main-advanced.md']),
      'stale Plan approval': () => {
        story.reviews[plan.number] = [{ reviewer: OPERATOR, state: 'APPROVED', commit: plan.mergeCommit! }];
      },
      'revoked Plan approval': () => {
        story.reviews[plan.number] = [{ reviewer: OPERATOR, state: 'DISMISSED', commit: plan.headSha }];
      },
      'undeclared merger': () => {
        story.pulls[2] = { ...plan, mergedBy: STRANGER };
      },
      'withdrawn Spec approval': () =>
        story.reviews[spec.number]!.push({
          reviewer: OPERATOR,
          state: 'CHANGES_REQUESTED',
          commit: spec.headSha,
        }),
      'new branch head': () => story.push(BRANCH, ['new.md']),
      'wrong event': () => {
        found.event = { workflow_run: { ...runOf(story.refs[BRANCH]!), event: 'pull_request' } };
      },
      'missing target accounts': () => {
        delete found.target!['operators'];
      },
      'another step': () => {
        expected.step = 'other';
      },
      'another execution': () => {
        expected.execution_sha = story.refs[BRANCH]!;
      },
      'another base': () => {
        expected.base_sha = plan.headSha;
      },
      'another source digest': () => {
        expected.accepted_intent_v1.source_sha256 = digest(feature);
      },
      'another provider': () => {
        expected.provider = 'openai';
      },
      'another feature digest': () => {
        expected.accepted_intent_v1.feature_sha256 = digest(source);
      },
      'substituted intent': () => serveIntent(github, story, 'substituted content'),
      'API failure': () => github.faults.set(`/repos/${REPOSITORY}/pulls/`, { status: 502, body: 'private' }),
    };
    changes[change]!();
    const start = github.requests.length;
    const inputs = jobInputs(found);
    const reread =
      reader === 'Build'
        ? verifyBuildDispatch(expected, inputs)
        : verifyBuildDispatch(expected, inputs, delivered);
    if (result === 'verified') {
      const actual = await reread;
      assert.deepEqual(actual, original);
      assert.notEqual(actual, expected);
      assert.notEqual(actual.accepted_intent_v1, expected.accepted_intent_v1);
      const requests = github.requests.slice(start);
      for (const pull of story.pulls.slice(0, 3)) {
        const prefix = '/repos/' + REPOSITORY + '/pulls/' + pull.number;
        assert.ok(requests.some((r) => r.path === prefix));
        assert.ok(requests.some((r) => r.path.startsWith(prefix + '/reviews?')));
      }
    } else {
      const refused = await reread.then(
        () => undefined,
        (error: unknown) => error as Error,
      );
      assert.equal(refused?.message, result);
      // The one refusal whose text a job may write in its log: it names a move, and nothing else.
      const code = refused instanceof BuildDispatchRefusal ? refused.code : undefined;
      assert.equal(code, result === 'LOOP_HEAD_SUPERSEDED' ? result : undefined);
    }
    assert.ok(github.requests.slice(start).every((r) => r.method === 'GET'));
  },
);
