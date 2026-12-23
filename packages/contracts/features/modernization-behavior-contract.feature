Feature: Inspect phase obligations before the operator can select them for a Plan
  Scenario Outline: Evidence must identify an exact revision, rule and repository file
    Then a modernization contract refuses "<field>" with JSON value <value>

    Examples:
      | field         | value                                                                |
      | digest        | "xaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccdd" |
      | digest        | "aabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddx" |
      | commit        | "x0123456789012345678901234567890123456789"                         |
      | commit        | "0123456789012345678901234567890123456789x"                         |
      | commit        | "xaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccdd" |
      | commit        | "aabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddaabbccddx" |
      | id            | "9NO"                                                               |
      | id            | "P0-lowercase"                                                      |
      | path          | "src\\\\billing"                                                     |
      | path          | "/billing"                                                          |
      | path          | "src//billing"                                                      |
      | path          | "src/./billing"                                                     |
      | path          | "src/../billing"                                                    |
      | path          | "src/.Git/config"                                                   |
      | path          | "src/.git/config"                                                   |
      | rule          | "   "                                                               |
      | rule          | "line\\nother"                                                       |
      | rule          | "zero\\u200bwidth"                                                   |
      | note          | "\\n\\r\\n"                                                           |
      | note          | "stray\\rreturn"                                                     |
      | note          | "unseen\\u2028separator"                                             |

  Scenario: Two P0 obligations cannot share the same identifier
    Then duplicating a P0 rule identifier is refused even when the rules differ

  Scenario Outline: Each independent validation method is a supported option
    Then a modernization contract keeps the supplied "<method>" validation instructions

    Examples:
      | method           |
      | characterization |
      | contract         |
      | dual_execution   |
      | property_based   |
      | manual_uat       |

  Scenario Outline: Every missing input has its own diagnostic
    Then a modernization contract with "<missing>" reports exactly "<blocker>"

    Examples:
      | missing              | blocker                               |
      | modules              | PHASE_BOUNDARIES_MISSING              |
      | entry conditions     | PHASE_BOUNDARIES_MISSING              |
      | exit conditions      | PHASE_BOUNDARIES_MISSING              |
      | dependent validation | INDEPENDENT_VALIDATION_PLAN_MISSING  |
      | no validation        | INDEPENDENT_VALIDATION_PLAN_MISSING  |
      | question             | HUMAN_QUESTIONS_OPEN                  |
      | baseline for P0      | BASELINE_BASIS_REQUIRES_UPLIFT        |
      | rules for uplift     | UPLIFT_BASELINE_REQUIRED              |
      | baseline             | UPLIFT_BASELINE_OR_RESULTS_MISSING    |
      | results              | UPLIFT_BASELINE_OR_RESULTS_MISSING    |
      | baseline inputs      | BASELINE_BEHAVIOR_MISSING             |
      | baseline outputs     | BASELINE_BEHAVIOR_MISSING             |
      | no rules             | P0_RULES_MISSING                      |
      | evidence             | P0_SOURCE_MISSING                     |
      | rule inputs          | P0_BEHAVIOR_MISSING                   |
      | rule outputs         | P0_BEHAVIOR_MISSING                   |

  Scenario Outline: Confidence never overrules an explicit objection
    Then a "<confidence>" confidence P0 marked "<review>" has the outcome "<result>"

    Examples:
      | confidence | review     | result                   |
      | high       | unreviewed | contract_inputs_present  |
      | low        | confirmed  | contract_inputs_present  |
      | medium     | confirmed  | contract_inputs_present  |
      | medium     | unreviewed | P0_CONFIRMATION_REQUIRED |
      | low        | unreviewed | P0_CONFIRMATION_REQUIRED |
      | high       | wrong      | P0_REVIEW_UNRESOLVED     |
      | low        | discuss    | P0_REVIEW_UNRESOLVED     |

  Scenario: A disputed rule with no note has no note property before serialization
    Then the P0 blocker for a disputed rule with no note has only its code and rule id

  Scenario: A line break cannot combine two isolated UTF-16 surrogates into valid text
    Then a reviewer note with isolated surrogates across a newline is refused

  Scenario: A phase of a thousand rules is read whole
    Then a modernization contract of 1000 rules, sources, names, results and validations is read whole
