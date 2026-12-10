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
      |   APPROVE  |
      | Approve    |

  Scenario Outline: plan approve refuses non-affirmative input without writing a decision file
    Given a minimal delivery Plan fixture
    When I run plan approve with confirmation "<reply>"
    Then plan approve refuses with "PLAN_APPROVAL_DECLINED" and writes no decision file

    Examples:
      | reply          |
      | no             |
      | yes            |
      | y              |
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
      | linked parent  |
      | absent parent  |
      | public parent  |
      | file parent    |

  Scenario Outline: plan approve writes its decision only in a private host directory outside every checkout
    Given a minimal delivery Plan fixture
    And the decision output path is "<target>"
    When I run plan approve with confirmation "approve"
    Then plan approve asks, refuses with "<error>" and writes no decision file

    Examples:
      | target              | error                            |
      | relative path       | PLAN_DECISION_ABSOLUTE_REQUIRED  |
      | dirty path          | PLAN_DECISION_CANONICAL_REQUIRED |
      | checkout directory  | PLAN_DECISION_INSIDE_CHECKOUT    |
      | checkout descendant | PLAN_DECISION_INSIDE_CHECKOUT    |
      | linked worktree     | PLAN_DECISION_INSIDE_CHECKOUT    |

  Scenario Outline: plan approve refuses invalid inputs without prompting or writing
    Given a minimal delivery Plan fixture
    And the human Plan fixture is corrupted with "<defect>"
    When I run plan approve with confirmation "approve"
    Then plan approve refuses with "<error>" and writes no decision file

    Examples:
      | defect           | error              |
      | malformed policy | PLAN_INPUT_INVALID |
      | unsafe step name | PLAN_STEP_INVALID  |

  Scenario: plan approve reads from the terminal stream when no reader is injected
    Given a minimal delivery Plan fixture
    When I run plan approve using the terminal input stream with "approve\n"
    Then plan approve succeeds and writes a valid sealed decision file

  Scenario Outline: the terminal reader requires a complete line and distinguishes EOF
    When I read a line from a simulated terminal containing "<raw>"
    Then the decoded line is "<expected>"

    Examples:
      | raw          | expected |
      | ap\\rprove\\n | ap<CR>prove |
      | approve\n    | approve  |
      | yes\r\n      | yes      |
      | y            | <null>   |
      | approve      | <null>   |
      | \n           |          |
      |              | <null>   |

  Scenario Outline: every significant approved input is visible in the Markdown
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I compare the human Plan before and after changing "<field>"
    Then the changed field appears in the new human Plan

    Examples:
      | field                |
      | verification         |
      | requirement          |
      | criterion links      |
      | check argv           |
      | budget               |
      | scout question       |
      | plan prose           |

  Scenario Outline: processing an approval refuses evidence drift
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I approve and then change the "<field>"
    Then materialize refuses with "<plan>", admission with "<admit>", and nothing is written

    Examples:
      | field             | plan                  | admit                       |
      | document digest   | PLAN_DOCUMENT_CHANGED | ADMIT_PLAN_DOCUMENT_CHANGED |
      | manifest digest   | PLAN_NOT_APPROVED     | ADMIT_NOT_APPROVED          |
      | missing digest    | PLAN_NOT_APPROVED     | ADMIT_NOT_APPROVED          |
      | input             | PLAN_NOT_APPROVED     | ADMIT_NOT_APPROVED          |

  Scenario: a decision approved under one Plan form names the change when the launcher's form renames a part
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I approve and then change the "Plan form"
    Then materialize refuses with "PLAN_DOCUMENT_CHANGED", admission with "ADMIT_PLAN_DOCUMENT_CHANGED", and nothing is written

  Scenario Outline: Plan approval fails closed if the terminal cannot ask the operator
    Given a minimal delivery Plan fixture
    When I attempt operator approval with "<source>"
    Then plan approve refuses with "<reason>" and writes no decision file

    Examples:
      | source              | reason                          |
      | missing input       | PLAN_APPROVAL_TERMINAL_REQUIRED |
      | redirected input    | PLAN_APPROVAL_TERMINAL_REQUIRED |
      | redirected output   | PLAN_APPROVAL_TERMINAL_REQUIRED |
      | read failure        | PLAN_APPROVAL_INPUT_UNAVAILABLE |
      | line too long       | PLAN_APPROVAL_DECLINED           |
      | unfinished command  | PLAN_APPROVAL_DECLINED           |

  Scenario: the exact maximum length is accepted on a split terminal line
    Given a minimal delivery Plan fixture
    When I approve with exactly 64 bytes before Enter using separate terminal chunks
    Then plan approve succeeds and writes a valid sealed decision file

  Scenario: the borrowed input stream remains open after approval
    Given a minimal delivery Plan fixture
    When the terminal stays open after Enter
    Then plan approve succeeds and writes a valid sealed decision file

  Scenario: the displayed Plan follows the order and the titles of the Plan form
    Given a minimal delivery Plan fixture
    When I run plan "summary" under a Plan form that "reverses and renames its parts"
    Then the summary shows the parts in the order and with the titles of that form

  Scenario Outline: a Plan that lacks a part the Plan form requires, or a broken form, is refused before anything is shown
    Given a minimal delivery Plan fixture
    When I run plan "<action>" under a Plan form that "<form>"
    Then the human Plan command refuses with "<error>"

    Examples:
      | action  | form                            | error                                              |
      | summary | requires the independent review | PLAN_SECTION_REQUIRED: Independent planning review |
      | approve | requires the scout questions    | PLAN_SECTION_REQUIRED: Scout questions             |
      | prepare | cannot be read                  | PLAN_FORM_INVALID                                  |

  Scenario Outline: admission reads the Plan form of the launcher and refuses by name
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I run plan approve with confirmation "approve"
    And admission proof runs under a Plan form that "<form>"
    Then admission refuses with "<error>"

    Examples:
      | form                         | error                       |
      | requires the scout questions | ADMIT_PLAN_SECTION_REQUIRED |
      | cannot be read               | ADMIT_PLAN_FORM_INVALID     |
