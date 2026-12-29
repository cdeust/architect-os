-- 0011: a Step keeps every byte of an artifact, and a run, a Step and a session keep the whole of their name. The form of
-- a name stays, as packages/contracts/src/ids.ts and steps.ts write it. The names are those Postgres gave the checks of
-- 0006, `<table>_<column>_check`.
ALTER TABLE steps
  DROP CONSTRAINT steps_run_check,
  DROP CONSTRAINT steps_step_check,
  ADD CONSTRAINT steps_run_check CHECK (run ~ '^[\x21-\x7e]+$'),
  ADD CONSTRAINT steps_step_check CHECK (step ~ '^[a-z][a-z0-9-]*$');
ALTER TABLE step_artifacts
  DROP CONSTRAINT step_artifacts_content_check,
  DROP CONSTRAINT step_artifacts_name_check,
  ADD CONSTRAINT step_artifacts_name_check CHECK (name = '' OR name ~ '^[a-z][a-z0-9-]*$');
