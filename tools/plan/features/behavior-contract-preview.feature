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

  Scenario Outline: An operator chooses a complete contract in the native Plan policy
    When I put behavior contract "<contract>" in the ordinary Plan policy
    Then the ordinary Plan binds "<mode>" as supplied, unexecuted obligations

    Examples:
      | contract             | mode        |
      | transform            | transform   |
      | reimagine-confirmed  | reimagine   |
      | uplift               | uplift      |

  Scenario Outline: Required contract input cannot become a native decision
    When I put behavior contract "<contract>" in the ordinary Plan policy
    Then the native Plan refuses with "<refusal>" before prompting for approval

    Examples:
      | contract           | refusal                                                             |
      | reimagine          | PLAN_BEHAVIOR_CONTRACT_INCOMPLETE: P0_REVIEW_UNRESOLVED:P0-ROUND       |
      | uplift-no-baseline | PLAN_BEHAVIOR_CONTRACT_INCOMPLETE: UPLIFT_BASELINE_OR_RESULTS_MISSING |
      | malformed          | PLAN_BEHAVIOR_CONTRACT_INVALID                                      |

  Scenario: Ordinary Plan without the optional contract keeps its bytes
    When I put behavior contract "none" in the ordinary Plan policy
    Then removing the opt-in leaves the native Plan bytes unchanged

  Scenario: The operator's Plan decision binds the shown contract and the materialized brief
    When a Plan terminal fixture approves and materializes a modernization contract using an in-memory authority
    Then the stored Plan decision and materialized brief match the exact modernization preview

  Scenario Outline: An unreadable or ambiguous preview never emits a partial Plan
    Then the behavior preview with "<input>" refuses "<reason>"

    Examples:
      | input            | reason                                                                                         |
      | no argument      | usage: plan prepare-behavior-contract <define> <proposal> <policy> <contract.json>             |
      | extra argument   | usage: plan prepare-behavior-contract <define> <proposal> <policy> <contract.json>             |
      | already selected | PLAN_BEHAVIOR_CONTRACT_ALREADY_IN_POLICY                                                       |
      | missing          | PLAN_BEHAVIOR_CONTRACT_INVALID                                                                 |
      | link             | PLAN_BEHAVIOR_CONTRACT_INVALID                                                                 |
      | invalid UTF-8    | PLAN_BEHAVIOR_CONTRACT_INVALID                                                                 |
      | invalid JSON     | PLAN_BEHAVIOR_CONTRACT_INVALID                                                                 |
      | invalid contract | PLAN_BEHAVIOR_CONTRACT_INVALID                                                                 |

  Scenario Outline: The same UTF-8 byte limit holds at both entry points
    Then a behavior contract of <bytes> bytes is "<verdict>" through the file and policy

    Examples:
      | bytes | verdict |
      | 65536 | read    |
      | 65537 | refused |

  Scenario: An incomplete policy identifies every missing obligation without echoing private notes
    Then the Plan refusal names the open question and both affected P0 obligations
