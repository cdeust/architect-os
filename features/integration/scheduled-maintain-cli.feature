Feature: The Watch command consumes a schedule only from the host composition port
  Scenario: Schedule provenance is checked where the command makes the decision
    Then the real watch composition accepts only the supported producer and records unknown provenance without a draft

  Scenario: Observation time is replayable across processing midnight
    Then replaying the same observation across UTC midnight preserves its bytes and identifies its attempt
