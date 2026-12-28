Feature: Check the Codebase and Spec releases together before inference
  A public sample exercises the production transport on GitHub without a subscription or a Step.
  Only the signal that Spec has acknowledged this particular source is relevant to this check.

  Scenario: The sample receives an acknowledgement for its intent and observations
    Then the MCP pair check accepts a matching Define receipt
    And the MCP pair requires both the Intent and the Step reader at their exact source paths

  Scenario Outline: An unrelated or incomplete acknowledgement cannot attest to the pair
    Then the MCP pair check rejects a Define receipt with "<change>"

    Examples:
      | change                  |
      | no receipt              |
      | invalid run             |
      | missing summary         |
      | another stage           |
      | unsolicited policy      |
      | missing intent          |
      | different intent source |
      | different feature       |
      | missing observations    |
      | changed observations    |

  Scenario: The public check has no delivery authority
    Then the GitHub MCP pair check only reads the repository and hands no token to either producer
