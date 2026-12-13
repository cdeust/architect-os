Feature: Preserve the provenance of a scheduled Maintain observation
  Scenario: Invalid operands and an absent host have distinct refusals before any observation
    Then the Maintain command refuses invalid identifiers before calling the observation port

  Scenario: Only an actual UTC calendar date can accompany a held intent
    Then the Maintain command holds findings only on a valid date from the same observation

  Scenario: An observation must come from the configured producer and attempt
    Then the Maintain command checks the advisory source and distinguishes writer failures from refusals

  Scenario: Only the named advisory dependency can attest its own observation
    Then the scheduler binding retains authenticated results and accepts only the bounded claims of their attempt

  Scenario: Queue eligibility is specific to the advisory job
    Then scheduling records known results and reads findings only for the configured advisory queue

  Scenario: A scheduled detector never receives another workflow's evidence
    Then only the full mutation queue receives the full finding and its evidence
