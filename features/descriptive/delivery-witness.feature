Feature: publish a delivery trial from Architect OS to its witness
  The publisher runs with a substitute for gh and different commits in the two repositories.
  A refusal must stop at the indicated request, before the next write or the success link.

  Scenario Outline: the witness publisher checks the target before reporting success
    Then the witness publisher with "<case>" stops after "<last>" with result "<result>"

    Examples:
      | case       | last               | result  |
      | app        | none               | refusal |
      | no-token   | none               | refusal |
      | extra      | compare            | refusal |
      | moved      | git/ref/heads/main | refusal |
      | read-error | git/ref/heads/main | refusal |
      | occupied   | git/refs           | refusal |
      | refused    | pulls              | refusal |
      | author     | pulls/8            | refusal |
      | fork       | pulls/8            | refusal |
      | base       | pulls/8            | refusal |
      | head       | pulls/8            | refusal |
      | ok         | pulls/8            | success |
