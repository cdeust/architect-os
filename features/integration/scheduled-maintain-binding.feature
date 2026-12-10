Feature: Read the scheduled watch output through the existing Maintain decision and writer
  Scenario: Only a confirmed advisory from this hosted run can supply a held draft
    Then only the configured watch job and matching receipt can reach the existing draft writer
