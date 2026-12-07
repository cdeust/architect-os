-- Retain the host proof of the refused pass commit, a single artifact per Step.
ALTER TABLE step_artifacts
  DROP CONSTRAINT step_artifacts_kind_check,
  DROP CONSTRAINT step_artifacts_check,
  ADD CONSTRAINT step_artifacts_kind_check CHECK (kind IN (
    'scout.measure', 'scout.facts', 'build.brief', 'build.measure', 'build.report', 'build.claims',
    'check', 'fresh.runner', 'fresh.brief', 'fresh.measure', 'fresh.inputs', 'fresh.feature',
    'fresh.validate', 'fresh', 'review.brief', 'review.dimension', 'review.measure', 'review.replay',
    'review.verdict', 'pass.commit'
  )),
  ADD CONSTRAINT step_artifacts_check CHECK ((name = '') = (kind IN (
    'build.brief', 'build.measure', 'build.report', 'build.claims',
    'fresh.runner', 'fresh.brief', 'fresh.measure', 'fresh.inputs', 'review.brief', 'pass.commit'
  )));
