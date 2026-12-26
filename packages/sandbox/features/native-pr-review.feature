Feature: Native PR review runs one bounded provider turn with exact input and observed evidence
  These fixtures simulate the provider. The model never receives tools or its credential and does not sign a verdict.

  Scenario Outline: The host consumes the selected input only
    Then the native PR review part fixture "<case>" keeps only observed evidence

    Examples:
      | case |
      | complete |
      | wrong input |
      | foreign account |
      | account refused |
      | wrong model |
      | wrong receipt |
      | missing session |
      | empty answer |
