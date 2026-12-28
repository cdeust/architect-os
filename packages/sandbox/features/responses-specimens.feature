Feature: The direct Responses route proves Build and Review independently

  Scenario: A direct specimen pins the client and the complete launcher
    Then each direct Responses client asset changes the admitted replay binding

  Scenario: The host earns both proofs from separate bounded responses
    Then the direct Responses replay verifies the immutable slots of both roles
    And the direct Responses verifier refuses mismatched billing, usage and reused evidence

  Scenario: Only the successful owner dispatch can bind the six committed slots
    Given the direct Responses replay verifies the immutable slots of both roles
    Then the direct Responses replay refuses a missing or changed qualification file

  Scenario: A fresh dispatch renews all six slots without replacing evidence for the same client
    Then a new Responses dispatch records six fresh slots beside the previous six

  Scenario: A failure cannot start another charge
    Then the direct Responses replay refuses each unserved or failed slot before another invocation

  Scenario: A refused Step keeps its independently verified client through the next pass
    Given the direct Responses replay verifies the immutable slots of both roles
    When a refused direct Step carries its admitted proofs to the folder "delivery-p2"
    And the host issues the next-pass admission receipt
    Then the next-pass receipt is a private file named for "delivery-p2" in the authority directory
    And the Step authority reads the next-pass receipt and admits "delivery-p2"
    And the next-pass receipt carries forward define, plan, approval, manifest, specimens and target with relaunch pass 2 after "delivery"
    And both direct receipts pin the measured host client across both roles
