Feature: Preview the P0 or baseline contract before modernization
  Scenario Outline: An opt-in contract lists inputs without approving or proving a phase
    When I prepare the pending Plan with behavior contract "<contract>"
    Then the behavior contract preview is "<status>" at exit <code> with blocker "<blocker>"
    And the P0 review question for "<contract>" preserves only the supplied note
    And the ordinary Plan has not changed

    Examples:
      | contract           | status                  | code | blocker                            |
      | transform          | contract_inputs_present | 0    | none                               |
      | reimagine          | incomplete              | 1    | P0_REVIEW_UNRESOLVED               |
      | reimagine-no-note  | incomplete              | 1    | P0_REVIEW_UNRESOLVED               |
      | low-confidence     | incomplete              | 1    | P0_CONFIRMATION_REQUIRED           |
      | uplift             | contract_inputs_present | 0    | none                               |
      | uplift-no-baseline | incomplete              | 1    | UPLIFT_BASELINE_OR_RESULTS_MISSING |

  Scenario Outline: A multiline reviewer note remains exact without changing the Plan
    When I prepare the pending Plan with behavior contract "<contract>"
    Then the behavior contract preview is "incomplete" at exit 1 with blocker "P0_REVIEW_UNRESOLVED"
    And the P0 review question for "<contract>" preserves only the supplied note
    And the ordinary Plan has not changed

    Examples:
      | contract       |
      | reimagine-lf   |
      | reimagine-crlf |
