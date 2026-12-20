Feature: Check the producer's one commit without transferring the private Step authority
  The test uses real Git repositories and bundles. Only the public fetch and the gate adapter are
  replaced. A separate set of scenarios exercises the actual adapter, including its private receipt.

  Scenario: Only the current job's candidate on the integrated destination can pass
    Then the isolated Build gate checks the following handoffs
      | case                 | result                         | gate calls |
      | original             | passed                         | 1          |
      | previous attempt     | BUILD_ATTEMPT_MISMATCH         | 0          |
      | failed job           | BUILD_ARTIFACT_INVALID         | 0          |
      | invalid step         | BUILD_ARTIFACT_INVALID         | 0          |
      | invalid digest       | BUILD_ARTIFACT_INVALID         | 0          |
      | invalid parent       | BUILD_ARTIFACT_INVALID         | 0          |
      | invalid child        | BUILD_ARTIFACT_INVALID         | 0          |
      | same revision        | BUILD_ARTIFACT_INVALID         | 0          |
      | different launcher   | BUILD_GATE_LAUNCHER_INVALID    | 0          |
      | different base       | BUILD_GATE_LAUNCHER_INVALID    | 0          |
      | unrelated main       | BUILD_BUNDLE_GIT_FAILED        | 0          |
      | different bytes      | BUILD_BUNDLE_DIGEST_MISMATCH   | 0          |
      | gate refuses         | BUILD_GATE_COMMAND_FAILED      | 1          |
      | modified checkout    | BUILD_BUNDLE_CHECKOUT_CHANGED  | 1          |
      | destination moved    | BUILD_GATE_DESTINATION_CHANGED | 1          |
