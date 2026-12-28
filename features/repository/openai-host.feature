Feature: Only the trusted GitHub host can spend the authorized OpenAI grant
  No account, external network or issued credential is used by these cases. The fake server checks
  the two identity endpoints, input counter and Responses stream separately.

  Scenario: Test the GitHub identity without requesting a model
    Then the direct OpenAI host passes the "identity" contract

  Scenario: Keep a wrong runner, claim, mapping or credential out of the model path
    Then the direct OpenAI host passes the "authority" contract

  Scenario: Bound every request and stop before using a paid fallback
    Then the direct OpenAI host passes the "budget" contract

  Scenario: Bind a build and an independent review to the actual Git tree and their receipts
    Then the direct OpenAI host passes the "edits" contract

  Scenario: Reject an out of scope or ambiguous edit and undo a failed publication
    Then the direct OpenAI host passes the "isolation" contract
