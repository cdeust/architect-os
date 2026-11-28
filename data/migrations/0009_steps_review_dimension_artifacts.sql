-- 0009: allow the review-by-dimension artifacts (O.3d, docs/design/orchestration-fable-5-2.md, §13-§14) in
-- step_artifacts, matching packages/contracts/src/steps.ts.
ALTER TABLE step_artifacts
  DROP CONSTRAINT step_artifacts_kind_check,
  ADD CONSTRAINT step_artifacts_kind_check CHECK (kind IN (
    'scout.measure', 'scout.facts', 'build.brief', 'build.measure', 'build.report', 'build.claims',
    'check', 'fresh.runner', 'fresh.brief', 'fresh.measure', 'fresh.inputs', 'fresh.feature',
    'fresh.validate', 'fresh', 'review.brief', 'review.dimension', 'review.measure', 'review.replay',
    'review.verdict'
  ));
