Feature: Only the owner's review of the proposed workstation page advances OpenAI
  The test uses an in-memory forge and a test account. Nothing is published or merged.

  Scenario: The host passes one review session from the two planning decisions to the Plan issuer
    Then the noninteractive launcher binds the reviewed planning sources to the same review session

  Scenario Outline: Review only the page that the private launcher committed
    Then the private review forge handles "<case>" without interactive input

    Examples:
      | case                 |
      | three approvals      |
      | public repository    |
      | renamed repository   |
      | transferred name     |
      | wrong owner          |
      | personal token       |
      | wrong App            |
      | head changed         |
      | base changed         |
      | fork                 |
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
