Feature: Compose one hosted Plan from the approved Git snapshot (§369)

  # expected because: §359 binds the transport to the reviewed Define. §362 preserves the policy and
  # the approved files. A newer branch tip must have no effect on a run or its final projection.
  Scenario: Only the selected commit is read and a lost final response costs no additional turns
    Given a bound run for the runtime entry check
    Then the hosted Plan adapter reads a fixed snapshot and returns the independently verified package

  Scenario Outline: Reject unusable inputs and unsuccessful reviews before publishing a Plan
    Given a bound run for the runtime entry check
    Then the hosted Plan adapter refuses "<case>" with "<code>" without spending a model turn

    Examples:
      | case                  | code                         |
      | branch instead of SHA | PLAN_DECISION_INVALID        |
      | invalid step          | PLAN_DECISION_INVALID        |
      | bad intent binding    | PLAN_DECISION_INVALID        |
      | invalid policy        | PLAN_POLICY_INVALID          |
      | invalid policy bytes  | PLAN_POLICY_INVALID          |
      | oversized policy      | PLAN_POLICY_INVALID          |
      | missing skills        | SPEC_STAGE_INVALID           |
      | changed skills        | SPEC_STAGE_INVALID           |
      | non-byte page         | PLAN_SPEC_FILE_INVALID       |
      | missing page          | PLAN_SPEC_FILE_INVALID       |
      | missing handoff       | PLAN_SPEC_FILE_INVALID       |
      | missing receipt       | PLAN_SPEC_FILE_INVALID       |
      | oversize              | PLAN_SPEC_FILE_INVALID       |
      | wrong page            | SPEC_STAGE_INVALID           |
      | wrong handoff         | SPEC_STAGE_INVALID           |
      | wrong receipt         | SPEC_STAGE_INVALID           |
      | changed grounding     | SPEC_STAGE_INVALID           |
      | changed intent        | SPEC_INTENT_CHANGED          |
      | question              | SPEC_UNEXPECTED_QUESTION     |
      | failed                | PLAN_REVIEW_REQUIRED         |
      | needs attention       | PLAN_REVIEW_REQUIRED         |

  # The fixture producer does not declare policy_skills. A matching receipt reaches MCP capability
  # negotiation, while a changed declaration or a missing proof fails at the Spec boundary above.
  Scenario: Matching skills still require a producer that understands the repository policy
    Given a bound run for the runtime entry check
    Then the hosted Plan adapter refuses "matching skills" with "SPEC_POLICY_UNAVAILABLE" without spending a model turn
