Feature: Prepare and explicitly approve one step from Define v1
  Scenario: The public first Plan example yields a stable pending preview
    Given a recorded delivery Plan input
    And the Plan uses the bundled first Plan example
    When I prepare the Plan twice
    Then the Plan digest is stable and no Step folder exists
    And the first Plan preview covers the documented criterion
  Scenario: Tickets affect the preview and approval but leave the operator policy intact
    Given a recorded delivery Plan input
    And the saved Define handoff contains ticket estimates
    When I prepare the Plan once
    Then the approved Step inputs contain the tickets and the operator build configuration

  Scenario: A changed estimate invalidates the old approval
    Given a recorded delivery Plan input
    And the saved Define handoff contains ticket estimates
    When I prepare the Plan once
    And the operator records an approval of the preview
    And the ticket estimate changes after approval
    And I materialize the Plan
    Then Plan refuses with "PLAN_NOT_APPROVED" and publishes nothing

  Scenario: Preparing twice gives the same approval digest without creating Step inputs
    Given a recorded delivery Plan input
    When I prepare the Plan twice
    Then the Plan digest is stable and no Step folder exists

  Scenario: Approval publishes the exact preview with the host's scout question
    Given a recorded delivery Plan input
    And the Plan policy includes a named scout
    When I prepare the Plan twice
    And the operator records an approval of the preview
    And I materialize the Plan
    Then the materialized files match the preview and its manifest
    And the Step folder contains the exact host scout question

  Scenario Outline: Invalid inputs do not produce a preview
    Given a recorded delivery Plan input
    And the Plan input is changed to "<change>"
    When I prepare the Plan once
    Then Plan refuses with "<error>" and publishes nothing

    Examples:
      | change                 | error              |
      | invalid utf8           | PLAN_INPUT_INVALID |
      | byte order mark        | PLAN_INPUT_INVALID |
      | historical refusal     | PLAN_INPUT_INVALID |
      | unlinked acceptance    | PLAN_INPUT_INVALID |
      | invalid handoff tickets| PLAN_INPUT_INVALID |
      | unknown criterion      | PLAN_INPUT_INVALID |
      | incomplete coverage    | PLAN_INPUT_INVALID |
      | repeated criterion     | PLAN_INPUT_INVALID |
      | proposal command       | PLAN_INPUT_INVALID: PLAN_PROPOSAL_UNKNOWN_KEY |
      | proposal tickets       | PLAN_INPUT_INVALID: PLAN_PROPOSAL_UNKNOWN_KEY |
      | policy tickets         | PLAN_INPUT_INVALID |
      | policy acceptance      | PLAN_INPUT_INVALID |
      | policy command         | PLAN_INPUT_INVALID |
      | malformed policy       | PLAN_INPUT_INVALID |
      | prototype question     | PLAN_INPUT_INVALID |
      | extra question         | PLAN_INPUT_INVALID |
      | wrong question         | PLAN_INPUT_INVALID |
      | missing question       | PLAN_INPUT_INVALID |
      | blank question         | PLAN_INPUT_INVALID |
      | blank objective        | PLAN_INPUT_INVALID |
      | blank verification     | PLAN_INPUT_INVALID |
      | unsafe step name       | PLAN_STEP_INVALID  |

  Scenario Outline: Only the approval the authority holds for these sources authorizes materialization: <decision>
    Given a recorded delivery Plan input
    When I prepare the Plan once
    And the Plan decision is "<decision>"
    And I materialize the Plan
    Then Plan refuses with "<code>" and publishes nothing

    Examples:
      | decision                | code                          |
      | missing                 | PLAN_NOT_APPROVED             |
      | rejected                | PLAN_NOT_APPROVED             |
      | another approval digest | PLAN_APPROVAL_MISMATCH        |
      | another document        | PLAN_APPROVAL_MISMATCH        |
      | version 1               | PLAN_APPROVAL_VERSION_REFUSED |
      | injected command        | PLAN_APPROVAL_INVALID         |
      | changed Define          | PLAN_NOT_APPROVED             |
      | changed proposal        | PLAN_NOT_APPROVED             |
      | changed policy          | PLAN_NOT_APPROVED             |
      | changed question        | PLAN_NOT_APPROVED             |

  Scenario: The path of a decision file is refused by name, even with the approval recorded, and nothing is published
    Given a recorded delivery Plan input
    When I prepare the Plan once
    And the operator records an approval of the preview
    And I materialize the Plan with the path of a decision file
    Then Plan refuses with "PLAN_DECISION_ARGUMENT_REFUSED" and publishes nothing

  Scenario Outline: Materialization only claims a fresh matching folder outside the Step archive
    Given a recorded delivery Plan input
    When I prepare the Plan once
    And the operator records an approval of the preview
    And the Plan destination is "<destination>"
    And I materialize the Plan
    Then Plan refuses the destination without replacing existing files

    Examples:
      | destination   |
      | relative      |
      | different name|
      | already exists|
      | worktree       |
      | worktree alias |
      | archive alias |
      | absent parent |

  Scenario Outline: Invocations of the wrong shape are refused
    Given a recorded delivery Plan input
    When I call Plan with an invalid "<mode>" invocation
    Then Plan prints usage and publishes nothing

    Examples:
      | mode        |
      | action      |
      | define      |
      | proposal    |
      | policy      |
      | prepare     |
      | materialize |
      | unknown materialize |
      | materialize with three more |
      | approve with two more |

  Scenario Outline: Direct validation identifies a coverage or scout mismatch
    Given a recorded delivery Plan input
    And the Plan input is changed to "<change>"
    Then the Plan validation identifies the rejected coverage or question

    Examples:
      | change           |
      | unknown criterion|
      | wrong question   |

  Scenario: A failed policy write removes the claimed destination
    Given a recorded delivery Plan input
    When I prepare the Plan once
    And the operator records an approval of the preview
    And I simulate a failed write of the approved Step policy
    Then Plan refuses with "PLAN_PUBLISH_REFUSED" and publishes nothing

  Scenario: The publisher detects the reserved path behind a symlink
    Given a recorded delivery Plan input
    When I prepare the Plan once
    And the Plan destination is "archive alias"
    Then the Plan publisher detects the archived destination

  Scenario: The publisher reports a malformed path
    Given a recorded delivery Plan input
    When I prepare the Plan once
    And the Plan destination is "relative"
    Then the Plan publisher detects the invalid destination

  Scenario: Preview the exact independently reviewed Spec Plan
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When I prepare the Plan once
    Then the Plan preview binds the complete review receipt

  Scenario: Refuse a changed proposal despite its earlier independent review
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When the reviewed Plan bytes are changed after review
    And I prepare the Plan once
    Then Plan refuses with "PLAN_INPUT_INVALID" and publishes nothing

  Scenario: Operator approval materializes the paired Spec Plan, which no receipt yet admits
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    When I prepare the Plan once
    And the operator records an approval of the preview
    And I materialize the Plan
    Then the reviewed Plan folder holds exactly the approved files of the preview
    When the host runs admit with "no specimens"
    Then admit refuses with "ADMIT_SPECIMENS_REQUIRED" before the issuer

  Scenario Outline: Each reviewed binding must match the independently read sources
    Given a recorded delivery Plan input
    And the recorded proposal carries independent Define and Plan reviews
    Then preparing the independently reviewed receipt with a changed "<field>" rejects the binding

    Examples:
      | field           |
      | run             |
      | Define digest   |
      | proposal digest |
      | binding digest  |

  Scenario Outline: JSON primitives reach contract validation
    Given a recorded delivery Plan input
    Then Plan reports a schema error for the JSON primitive "<proposal>"

    Examples:
      | proposal |
      | null     |
      | true     |

  Scenario Outline: Reviewed criteria must match the original Define sequence as written
    Given a recorded delivery Plan input
    And the proposal uses "<change>" criterion IDs
    And the recorded proposal carries independent Define and Plan reviews
    Then Plan preparation reports "PLAN_COVERAGE_INVALID"

    Examples:
      | change          |
      | padded          |
      | reordered       |
      | extra trailing  |

  Scenario Outline: Legacy unreviewed input still supports unordered, trimmed criterion IDs
    Given a recorded delivery Plan input
    And the proposal uses "<change>" criterion IDs
    When I prepare the Plan once
    Then the prepared Plan contains the normalized criteria in the supplied order

    Examples:
      | change    |
      | padded    |
      | reordered |

  Scenario: The host binds a check to every criterion before approval
    Given a recorded delivery Plan input
    And the host binds the Plan checks "AC-001=syntax AC-002=behavior"
    When I prepare the Plan twice
    Then the Plan digest is stable and no Step folder exists
    And the Step binds the two checks to the approved criteria
    When the operator records an approval of the preview
    And the host binds the Plan checks "AC-001=behavior AC-002=syntax"
    And I materialize the Plan
    Then Plan refuses with "PLAN_NOT_APPROVED" and publishes nothing

  Scenario: An empty list of acceptance checks fails policy validation
    Given a recorded delivery Plan input
    And the host binds the Plan checks "none"
    When I prepare the Plan once
    Then Plan refuses with "PLAN_INPUT_INVALID" and publishes nothing

  Scenario Outline: An incomplete or ambiguous check map cannot enter a Plan
    Given a recorded delivery Plan input
    And the host binds the Plan checks "<bindings>"
    When I prepare the Plan once
    Then Plan refuses with "PLAN_INPUT_INVALID" and publishes nothing
    And Plan preparation reports "PLAN_CHECK_COVERAGE_INVALID"

    Examples:
      | bindings                                      |
      | AC-001=syntax                                 |
      | AC-001=syntax AC-001=behavior                 |
      | AC-002=syntax AC-001=behavior                 |
      | AC-001=syntax AC-003=behavior                 |
      | AC-001=syntax AC-002=missing                  |
      | AC-001=syntax AC-002=behavior AC-003=syntax    |
