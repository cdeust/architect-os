Feature: Preview Spec impact context without granting authority

  `plan prepare-impact` prints the Plan as `plan prepare` does and, beside it, the Spec impact projection the operator
  kept, only if it is the one expected for this Plan (journal §294). The documents are the ones Spec's own projection
  code wrote at the pinned producer. Any refusal prints nothing and names its cause.

  Scenario: A matching snapshot displays advisory facts beside the ordinary Plan
    When I prepare the bundled Plan with Spec impact for "matching"
    Then the impact preview retains one advisory fact beside the unchanged Plan

  Scenario Outline: Evidence for a different snapshot, planning run, Step or acknowledgement is not displayed
    When I prepare the bundled Plan with Spec impact for "<difference>"
    Then the impact preview refuses without output with "PLAN_IMPACT_CONTEXT_MISMATCH"

    Examples:
      | difference          |
      | different           |
      | different-run       |
      | different-step      |
      | different-digest    |
      | different-fact      |

  Scenario: A projection of a megabyte is read whole
    When I prepare the bundled Plan with Spec impact for "long-projection"
    Then the impact preview retains one advisory fact beside the unchanged Plan

  Scenario Outline: A document that is not a regular JSON file is not read: <case>
    When I prepare the bundled Plan with Spec impact for "<case>"
    Then the impact preview refuses without output with "<refusal>"

    Examples:
      | case                     | refusal                        |
      | missing-expected         | PLAN_IMPACT_CONTEXT_UNREADABLE |
      | linked-expected          | PLAN_IMPACT_CONTEXT_UNREADABLE |
      | folder-projection        | PLAN_IMPACT_CONTEXT_UNREADABLE |
      | malformed-projection     | PLAN_IMPACT_CONTEXT_INVALID    |
      | ill-formed-utf8-expected | PLAN_IMPACT_CONTEXT_INVALID    |
      | outside-schema-expected  | PLAN_IMPACT_CONTEXT_INVALID    |
