Feature: Host the pinned planning server over MCP stdio

  Scenario Outline: Forward only the selected routes and planning locations
    Then the pinned planning server sees the intended request "<panel>"

    Examples:
      | panel         |
      | with panel    |
      | without panel |

  # expected because: journal §492; the client of the SDK closes at 10 MiB unless told (client/stdio.d.ts, 1.32.2)
  Scenario: A tool response of more than 10 MiB is read whole
    Then the planning transport reads a response that repeats a text of 11534336 characters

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

  Scenario: The trusted planning launcher forwards grant reservation to the Spec host
    Given a bound run for the runtime entry check
    Then native planning saves the grant reservation before invoking its single-use turn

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

  Scenario: The merged intent reaches a fresh Define producer without any terminal
    Given a bound run for the runtime entry check
    Then hosted planning reads the selected merge and stops at its independent review

  Scenario Outline: An unbound intent or incompatible producer cannot start Define
    Given a bound run for the runtime entry check
    Then hosted planning refuses "<change>" with "<code>" before starting Spec

    Examples:
      | change                  | code                                 |
      | unsafe step             | SPEC_DECISION_INVALID                |
      | unsafe session          | SPEC_SESSION_INVALID                 |
      | branch ref              | SPEC_DECISION_INVALID                |
      | short commit            | SPEC_DECISION_INVALID                |
      | prefix before commit    | SPEC_DECISION_INVALID                |
      | suffix after commit     | SPEC_DECISION_INVALID                |
      | nonhex commit           | SPEC_DECISION_INVALID                |
      | missing blob            | SPEC_INTENT_FILE_INVALID             |
      | other blob above 64 KiB | SPEC_INTENT_CHANGED                  |
      | invalid UTF-8           | SPEC_INTENT_FILE_INVALID             |
      | changed comment         | SPEC_INTENT_CHANGED                  |
      | changed projection      | SPEC_INTENT_CHANGED                  |
      | wrong drafter billing   | SPEC_BILLING_MISMATCH                |
      | wrong reviewer billing  | SPEC_BILLING_MISMATCH                |
      | wrong panel billing     | SPEC_BILLING_MISMATCH                |
      | missing Define stage    | SPEC_DEFINE_STAGE_UNAVAILABLE        |
      | different stage         | SPEC_DEFINE_STAGE_UNAVAILABLE        |
      | no independent review   | SPEC_REVIEWED_PROJECTION_UNAVAILABLE |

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
