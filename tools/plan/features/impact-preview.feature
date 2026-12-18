Feature: Preview Spec impact context without granting authority
  Scenario: A matching snapshot displays advisory facts beside the ordinary Plan
    When I prepare the bundled Plan with Spec impact for "matching"
    Then the impact preview retains one advisory fact beside the unchanged Plan

  Scenario Outline: Evidence for a different snapshot, planning run, Step or acknowledgement is not displayed
    When I prepare the bundled Plan with Spec impact for "<difference>"
    Then the impact preview refuses the snapshot without output

    Examples:
      | difference          |
      | different           |
      | different-run       |
      | different-step      |
      | different-digest    |
      | different-fact      |
