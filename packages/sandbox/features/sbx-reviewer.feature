Feature: A Codex review keeps its independent native thread and structured answer

  Scenario Outline: The host reviewer uses the read-only guest role and only accepts a structured completed native turn
    Then the Codex reviewer preserves its native verdict and refuses case "<case>"

    Examples:
      | case             |
      | completed        |
      | malformed report |
      | null verdict     |
      | array verdict    |
      | missing schema   |
      | missing thread   |
