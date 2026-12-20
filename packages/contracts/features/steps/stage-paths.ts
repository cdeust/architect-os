import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { INTENT_MAX_BYTES } from '../../src/intent.js';
import { STEP_ARTIFACT_MAX_BYTES, StepNameSchema } from '../../src/steps.js';
import { completeReviewTree, REVIEW_ROOT, reviewFolder } from '../../src/stage-paths.js';

const item = (path: string, size = 1, mode = '100644') => ({ path, size, mode });
const files = (step: string, names: string[]) =>
  names.map((file) => item('steps/_review/' + step + '/' + file));
const intent = ['intent.md'];
const spec = ['spec.md', 'define-review.json', 'define.json', ...intent];
const plan = ['policy.json', ...spec, 'reviewed-plan.json', 'plan.md'];

Then('the review root is not a Step and only valid Step names can be reviewed', function () {
  assert.equal(REVIEW_ROOT, 'steps/_review');
  assert.equal(StepNameSchema.safeParse('_review').success, false);
  assert.equal(reviewFolder('change-1'), 'steps/_review/change-1');
  for (const name of ['', '_review', 'Change', '../a', 'a/b', 'a'.repeat(33)]) {
    assert.throws(() => reviewFolder(name));
  }
});

Then('the review tree admits the three successive layouts together', function () {
  for (const names of [intent, spec, plan]) assert.ok(completeReviewTree(files('a', names)));
  assert.ok(completeReviewTree([...files('a', intent), ...files('b', spec), ...files('c', plan)].reverse()));
});

Then('review documents must respect their own inclusive byte limits and Git mode', function () {
  for (const path of ['steps/_review/a/intent.md', 'steps/_review/a/spec.md']) {
    const remaining = files('a', spec).filter((file) => file.path !== path);
    const limit = path.endsWith('intent.md') ? INTENT_MAX_BYTES : STEP_ARTIFACT_MAX_BYTES;
    assert.ok(completeReviewTree([...remaining, item(path, limit)]));
    for (const size of [0, limit + 1])
      assert.equal(completeReviewTree([...remaining, item(path, size)]), false);
    for (const mode of ['100755', '120000', '160000'])
      assert.equal(completeReviewTree([...remaining, item(path, 1, mode)]), false);
  }
});

Then('an unknown, misplaced, duplicate or incomplete document refuses the whole review tree', function () {
  assert.equal(completeReviewTree([]), false);
  for (const path of [
    'steps/_review',
    'steps/_review/a',
    'steps/_review/Bad/intent.md',
    'steps/_review/a/intent.md/x',
    'steps/_other/a/intent.md',
    'other/_review/a/intent.md',
  ]) {
    assert.equal(completeReviewTree([item(path)]), false, path);
  }
  for (const names of [
    ['step.json'],
    ['record.json'],
    [...intent, ...intent],
    [...spec, 'report.md'],
    [...plan, 'record.json'],
    [...intent, 'plan.md'],
  ]) {
    assert.equal(
      completeReviewTree([...files('valid', intent), ...files('other', names)]),
      false,
      names.join(', '),
    );
  }
  for (const names of [spec, plan]) {
    for (const missing of names)
      assert.equal(
        completeReviewTree(
          files(
            'a',
            names.filter((name) => name !== missing),
          ),
        ),
        false,
        missing,
      );
  }
});
