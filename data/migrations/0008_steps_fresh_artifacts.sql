-- 0008: allow the fresh-inputs phase artifacts (docs/design/orchestration-fable-5-2.md, §4) in step_artifacts,
-- matching packages/contracts/src/steps.ts.
ALTER TABLE step_artifacts
  DROP CONSTRAINT step_artifacts_kind_check,
  DROP CONSTRAINT step_artifacts_check,
  ADD CONSTRAINT step_artifacts_kind_check CHECK (kind IN (
    'scout.measure', 'scout.facts', 'build.brief', 'build.measure', 'build.report', 'build.claims',
    'check', 'fresh.runner', 'fresh.brief', 'fresh.measure', 'fresh.inputs', 'fresh.feature',
    'fresh.validate', 'fresh', 'review.brief', 'review.measure', 'review.verdict'
  )),
  ADD CONSTRAINT step_artifacts_check CHECK ((name = '') = (kind IN (
    'build.brief', 'build.measure', 'build.report', 'build.claims',
    'fresh.runner', 'fresh.brief', 'fresh.measure', 'fresh.inputs', 'review.brief'
  )));
