Feature: Host the pinned planning server over MCP stdio

  Scenario Outline: Forward only the selected routes and planning locations
    Then the pinned planning server sees the intended request "<panel>"

    Examples:
      | panel         |
      | with panel    |
      | without panel |

  Scenario Outline: A tool response must be a single successful text part
    Then the planning transport refuses the "<reply>" response

    Examples:
      | reply    |
      | error    |
      | multiple |
      | empty    |
      | image    |

  Scenario Outline: Only the verified physical bundle can start
    Then the planning transport refuses a "<bundle>" bundle before running it

    Examples:
      | bundle     |
      | substituted |
      | linked     |

  Scenario: A pinned planning bundle that starts and exits is a transport failure
    Then the planning transport starts a pinned bundle that exits and reports no tool answer

  Scenario: A private admitted session journals its native dispatch and releases its lease
    Given a bound run for the runtime entry check
    Then native planning validates admission, routes the subscription turn and releases the session

  Scenario Outline: A producer cannot start a reviewed workflow without both exact projections
    Then the planning transport refuses a producer missing "<projection>" before starting its pipeline

    Examples:
      | projection       |
      | define_handoff_v1 |
      | reviewed_plan_v1  |

  Scenario: An unconfigured memory service is not required by the reviewed planning host
    Then the planning transport refuses a producer that cannot disable Cortex


  Scenario Outline: Refuse ambiguous or incomplete producer capability metadata
    Then the planning transport refuses "<metadata>" without starting the producer pipeline

    Examples:
      | metadata                   |
      | absent projection tool     |
      | absent projection properties |
      | absent format              |
      | null format                |
      | scalar format              |
      | format without enum        |
      | scalar enum                |
      | absent start tool          |
      | absent start properties    |
      | null Cortex schema         |
      | scalar Cortex schema       |
      | Cortex schema without type  |
      | wrong Cortex type          |

  Scenario: A rejected startup preflight leaves the same session reusable
    Given a bound run for the runtime entry check
    Then native planning can retry the same fresh session after a startup preflight refusal

  Scenario: A lost startup response is not retried
    Given a bound run for the runtime entry check
    Then native planning records the start intent before sending the request and refuses to replay it

  Scenario Outline: Only an unambiguous budget refusal closes a policy start before any run
    Then the policy budget reply "<reply>" leaves "<outcome>" on resume

    Examples:
      | reply            | outcome |
      | exact            | known   |
      | ordinary request | unknown |
      | other refusal    | unknown |
      | missing message  | unknown |
      | run allocated    | unknown |
      | plain text       | unknown |
      | two parts        | unknown |
      | structured       | unknown |
      | non-error        | unknown |
      | other tool       | unknown |
