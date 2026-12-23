-- An artifact is as large as a file GitHub accepts at most, 100 MiB, matching STEP_ARTIFACT_MAX_BYTES of
-- packages/contracts/src/steps.ts: `steps/` goes into the repository, so a larger one could never be delivered.
ALTER TABLE step_artifacts
  DROP CONSTRAINT step_artifacts_content_check,
  ADD CONSTRAINT step_artifacts_content_check CHECK (octet_length(content) <= 104857600);
