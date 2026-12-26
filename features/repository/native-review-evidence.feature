Feature: Only the host derives the native CI review verdict from observed evidence
  The signer must authenticate the artifact origin before invoking this validator. The fixtures use fake
  native responses, not real reviews; no publication or signing is performed.

  Scenario Outline: Validate exact part evidence and derive the whole verdict
    Then the trusted native review predicate fixture "<case>" is checked

    Examples:
      | case |
      | ok |
      | cut |
      | blocker |
      | explicit block |
      | wrong model |
      | wrong input |
      | wrong provider |
      | wrong receipt |
      | incomplete |
      | missing session |
      | wrong output digest |
      | duplicate key |
      | wrong schema |
      | same builder |
      | missing part |

  Scenario: All three ports keep the identical receipt across language boundaries
    Then the OpenAI review producer, independent validator and reader agree on the exact simulated receipt
