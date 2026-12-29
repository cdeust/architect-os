Feature: The hosted Responses launcher and Step share one admission policy

  Scenario: The local native CLI cannot issue a hosted Responses receipt
    When the host asks admit for a native specimen with model "gpt-6.2-astra" and backend "responses"
    Then admit refuses an invalid native specimen route before issuance

  Scenario: One narrow Build receipt, six independent slots and a committed policy proof
    Then the direct Responses replay verifies the immutable slots of both roles
    And only six successful slots publish a qualification manifest
    And the hosted Responses issuer and preflight accept only the committed pair of direct proofs

  Scenario: A new qualification of the same client can be imported beside the expired one
    Given a new Responses dispatch records six fresh slots beside the previous six
    And only six successful slots publish a qualification manifest
    Then the hosted Responses issuer and preflight accept only the committed pair of direct proofs
