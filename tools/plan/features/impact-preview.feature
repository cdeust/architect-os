Feature: Preview Spec impact context without granting authority
  Scenario: A matching snapshot displays advisory facts beside the ordinary Plan
    When I prepare the bundled Plan with Spec impact for "matching"
    Then the impact preview retains one advisory fact beside the unchanged Plan

  Scenario: A different snapshot does not display impact facts
    When I prepare the bundled Plan with Spec impact for "different"
    Then the impact preview refuses the snapshot without output
