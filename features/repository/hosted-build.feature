Feature: A hosted Build requires a current review and the exact seven merged files
  The test process uses the launcher's policy, the GitHub adapter with an in-memory HTTP transport
  and the real intake writer. A recording issuer never touches the host's approval directory.

  Scenario Outline: The Build issuer handles <case> only after verification
    Then hosted Build admission for "<case>" yields "<result>" with "<calls>"

    Examples:
      | case                       | result                                          | calls                |
      | current review             | issued                                          | approve, proof, step |
      | destination not integrated | BUILD_DESTINATION_NOT_INTEGRATED                | none                 |
      | delivery started again     | issued                                          | approve, proof, step |
      | Build started again        | LOOP_OUTPUT_EXISTS: build                       | none                 |
      | delivery of another commit | LOOP_OUTPUT_EXISTS: build                       | none                 |
      | pull request moved on      | LOOP_OUTPUT_EXISTS: build                       | none                 |
      | destination advanced       | BUILD_DESTINATION_MOVED                         | none                 |
      | runner handoff             | refused by Step                                 | approve, proof, step |
      | install failed             | BUILD_INSTALL_FAILED                            | approve, proof, step |
      | compilation failed         | BUILD_COMPILE_FAILED                            | approve, proof, step |
      | verified candidate         | transferred                                     | approve, proof, step |
      | invalid record             | BUILD_RESULT_INVALID                            | approve, proof, step |
      | lost output                | BUILD_CONTEXT_INVALID                           | none                 |
      | replayed job               | BUILD_ATTEMPT_MISMATCH                          | none                 |
      | wrong stage                | BUILD_ATTEMPT_MISMATCH                          | none                 |
      | approval withdrawn         | LOOP_DOCUMENT_UNVALIDATED: plan: NO_APPROVAL    | none                 |
      | approval on another commit | LOOP_DOCUMENT_UNVALIDATED: plan: APPROVAL_STALE | none                 |
      | legacy review              | issued                                          | approve, proof, step |
      | legacy claim               | BUILD_STAGE_INVALID                             | none                 |
      | missing grounding          | BUILD_CONTEXT_INVALID                           | none                 |
      | changed grounding          | BUILD_STAGE_INVALID                             | none                 |
      | changed Plan               | BUILD_STAGE_INVALID                             | none                 |
      | changed policy             | BUILD_STAGE_INVALID                             | none                 |
      | dirty worktree             | BUILD_WORKTREE_INVALID                          | none                 |
      | missing revision           | BUILD_CHECKOUT_FAILED                           | none                 |
      | missing destination        | BUILD_CHECKOUT_FAILED                           | none                 |
      | occupied branch            | BUILD_CHECKOUT_FAILED                           | none                 |
      | another local commit       | BUILD_WORKTREE_INVALID                          | none                 |
      | another branch             | BUILD_WORKTREE_INVALID                          | none                 |
      | another launcher           | BUILD_CONTEXT_INVALID                           | none                 |
      | another ref                | BUILD_CONTEXT_INVALID                           | none                 |
      | another workflow           | BUILD_CONTEXT_INVALID                           | none                 |
      | another workspace          | BUILD_CONTEXT_INVALID                           | none                 |
      | another folder             | BUILD_CONTEXT_INVALID                           | none                 |
