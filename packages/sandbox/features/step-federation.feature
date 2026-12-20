Feature: Only the trusted Step launcher supplies a federated Claude identity
  Scenario: The trusted launcher selects federation for both roles
    Then the builder and reviewer use the session credential without consulting a local login

  Scenario: Multiple sessions encounter the same rejected credential
    Then one Step refresh replaces the rejected token and ignores a late refusal

  Scenario: A failed refresh never restores the credential that was refused
    Then the next Step call after a failed refresh must exchange again

  Scenario: The issuer returns the token that Messages already refused
    Then Step refuses the duplicate and forgets it before another turn

  Scenario: Each exchange is bounded by the request and its parent session
    Then cancelling a Step exchange releases only its own callers

  Scenario: The caller disconnects during the credential exchange
    Then closing the Step proxy abandons its pending exchange

  Scenario: A session cannot select an upstream for the federated credential
    Then a Step credential rejects another upstream and the API key scheme

  Scenario: The host proxy retries a Messages call once, without the subscription beta
    Then the Step relay sends one renewed bearer and only the permitted headers to Messages
