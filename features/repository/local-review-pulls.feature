Feature: Only the owner's review of the proposed workstation page advances OpenAI
  The test uses an in-memory forge and a test account. Nothing is published or merged.

  Scenario: Resuming a reviewed Plan requires the pull request channel
    Then the grounded planning command refuses a standalone resume and shows the review options in order

  Scenario: The review command preserves a refusal reported by the planning host
    Then the grounded review command reports an invalid session once and publishes no Plan

  Scenario: A second launcher or a missing Plan prevents review after planning finishes
    Then the Plan review reports a busy journal and an invalid revision without exposing private state

  Scenario: An unexpected exception cannot publish the approved sources or expose the private session
    Then the planning handoff reports only a controlled diagnostic for each failed operation

  Scenario: The host passes one review session from the two planning decisions to the Plan issuer
    Then the noninteractive launcher binds the reviewed planning sources to the same review session

  Scenario: Only the launcher's committed delivery target can receive a workstation page
    Then the launcher needs no separate review repository and blocks disclosure of its private paths

  Scenario Outline: Review only the page that the trusted launcher committed
    Then the delivery repository handles "<case>" without interactive input

    Examples:
      | case                 |
      | three approvals      |
      | private repository   |
      | changed visibility   |
      | missing visibility   |
      | wrong destination    |
      | wrong ref            |
      | credential in page   |
      | credential in title  |
      | archived             |
      | renamed repository   |
      | transferred name     |
      | wrong owner          |
      | personal token       |
      | wrong App            |
      | head changed         |
      | base changed         |
      | destination advanced |
      | destination moved    |
      | between stages       |
      | fork                 |
      | foreign base         |
      | closed               |
      | stale approval       |
      | dismissed            |
      | changes requested    |
      | bot                  |
      | undeclared reviewer  |
      | comment              |
      | unavailable          |
      | unexpected order     |
      | approval on page two |
      | gate absent          |
      | gate still running   |
      | failed Linux         |
      | skipped macOS        |
      | missing macOS        |
      | other head           |
      | other pull           |
      | other workflow       |
      | old run green        |
      | gate cancelled       |
      | unknown conclusion   |
      | red on recheck       |
      | red after green      |
      | red rerun            |
      | changed attempt      |
      | approval withdrawn   |
      | existing page        |
      | moved page           |
      | changed page         |
      | wrong parent         |
      | revised plan         |
      | resumed revision     |
      | approved plan        |
      | missing proposal     |
      | old plan approval    |
      | wrong original       |
      | wrong old tree       |
      | wrong predecessor    |
      | second revision      |
      | undeclared revision  |
      | script in prose      |
      | truncated tree       |
      | extra file           |
      | wrong document       |
      | missing file         |
      | approval after green |
      | missing Intent pull  |
      | refused Intent pull  |
