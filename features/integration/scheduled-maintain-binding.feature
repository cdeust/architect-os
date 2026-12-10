Feature: Read the scheduled watch output through the existing Maintain decision and writer
  Scenario: Only a confirmed advisory from this hosted run can supply a held draft
    Then only the configured watch job and matching receipt can reach the existing draft writer

  Scenario: The host passes a confirmed advisory to the existing Plan reader as a draft
    Then a typed advisory observation reaches the existing Plan reader only as a draft

  Scenario: The host refuses invalid scheduler provenance without holding a draft
    Then a foreign or malformed scheduled observation never supplies a draft

  Scenario: An unavailable advisory result keeps the date associated with its run attempt
    Then an unavailable advisory observation retains the date of its own attempt
