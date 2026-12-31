Feature: Native PR review runs one bounded provider turn with exact input and observed evidence
  These fixtures simulate the provider. The model never receives tools or its credential and does not sign a verdict.

  Scenario: Invalid part, model or duration is refused before opening the account
    Then malformed native PR review requests never reach the provider

  Scenario Outline: The host consumes the selected input only
    Then the native PR review part fixture "<case>" keeps only observed evidence

    Examples:
      | case |
      | complete |
      | lower limits |
      | a very large change |
      | wrong input |
      | foreign account |
      | account refused |
      | wrong model |
      | wrong receipt |
      | different model in both |
      | second request |
      | incomplete |
      | missing session |
      | session prefix |
      | session suffix |
      | empty answer |
      | blank answer |
