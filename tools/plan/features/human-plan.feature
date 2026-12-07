Feature: Human-readable Plan summary and interactive approval

  Scenario: plan summary renders a complete Markdown summary without raw JSON
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I run plan summary twice
    Then both summaries are identical and no Step folder exists
    And the summary renders all Plan sections without raw JSON

  Scenario: plan summary renders clean defaults when optional sections are absent
    Given a minimal delivery Plan fixture
    When I run plan summary once
    Then the summary shows empty tickets, checks, reviews, and unreviewed provenance

  Scenario Outline: plan summary refuses invalid inputs
    Given a minimal delivery Plan fixture
    And the human Plan fixture is corrupted with "<defect>"
    When I run plan summary once
    Then the human Plan command refuses with "<error>"

    Examples:
      | defect            | error              |
      | malformed policy  | PLAN_INPUT_INVALID |
      | unsafe step name  | PLAN_STEP_INVALID  |

  Scenario Outline: plan summary and approve refuse wrong invocation shapes
    Given a minimal delivery Plan fixture
    When I invoke the human Plan command with invalid "<shape>"
    Then the human Plan command prints usage

    Examples:
      | shape         |
      | summary-extra |
      | approve-short |
      | approve-extra |
      | approve-empty |

  Scenario Outline: plan approve accepts human confirmation and writes a decision accepted by materialize
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I run plan approve with confirmation "<reply>"
    Then plan approve succeeds and writes a valid sealed decision file
    And plan materialize accepts the written decision file

    Examples:
      | reply      |
      | approve    |
      | yes        |
      | y          |
      |   YES      |
      | Approve    |

  Scenario Outline: plan approve refuses non-affirmative input without writing a decision file
    Given a minimal delivery Plan fixture
    When I run plan approve with confirmation "<reply>"
    Then plan approve refuses with "PLAN_APPROVAL_DECLINED" and writes no decision file

    Examples:
      | reply          |
      | no             |
      |                |
      | <whitespace>   |
      | approve please |
      | <EOF>          |

  Scenario Outline: plan approve refuses to overwrite an existing file or symlink
    Given a minimal delivery Plan fixture
    And the decision output path is "<target>"
    When I run plan approve with confirmation "approve"
    Then plan approve refuses with "PLAN_DECISION_WRITE_REFUSED" without replacing the target

    Examples:
      | target         |
      | existing file  |
      | symlink        |
      | absent parent  |

  Scenario Outline: plan approve refuses invalid inputs without prompting or writing
    Given a minimal delivery Plan fixture
    And the human Plan fixture is corrupted with "<defect>"
    When I run plan approve with confirmation "approve"
    Then plan approve refuses with "<error>" and writes no decision file

    Examples:
      | defect           | error              |
      | malformed policy | PLAN_INPUT_INVALID |
      | unsafe step name | PLAN_STEP_INVALID  |

  Scenario: plan approve reads from stdin descriptor when no reader is injected
    Given a minimal delivery Plan fixture
    When I run plan approve using the default stdin descriptor with "yes\n"
    Then plan approve succeeds and writes a valid sealed decision file

  Scenario Outline: readLineFromFd decodes lines and EOF cleanly
    When I read a line from a descriptor containing "<raw>"
    Then the decoded line is "<expected>"

    Examples:
      | raw          | expected |
      | approve\n    | approve  |
      | yes\r\n      | yes      |
      | y            | y        |
      | \n           | <null>   |
      |              | <null>   |
