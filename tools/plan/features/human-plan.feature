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

  Scenario Outline: plan approve accepts human confirmation and the issuer records a decision materialize accepts
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I run plan approve with confirmation "<reply>"
    Then plan approve succeeds and the authority directory holds the decision alone
    And plan materialize accepts the recorded decision

    Examples:
      | reply      |
      | approve    |
      |   APPROVE  |
      | Approve    |

  Scenario Outline: plan approve refuses non-affirmative input and records no decision
    Given a minimal delivery Plan fixture
    When I run plan approve with confirmation "<reply>"
    Then plan approve refuses with "PLAN_APPROVAL_DECLINED" and records no decision

    Examples:
      | reply          |
      | no             |
      | yes            |
      | y              |
      |                |
      | <whitespace>   |
      | approve please |
      | <EOF>          |

  Scenario Outline: plan approve never records over what the authority holds, nor in an unsafe one: <held>
    Given a minimal delivery Plan fixture
    And the authority directory already holds "<held>"
    When I run plan approve with confirmation "approve"
    Then plan approve refuses with "<error>" and leaves the authority as it was

    Examples:
      | held                               | error                 |
      | the approval of this Plan          | PLAN_APPROVAL_EXISTS  |
      | a link at the name of the approval | PLAN_APPROVAL_EXISTS  |
      | a mode that others can read        | PLAN_AUTHORITY_UNSAFE |
      | a link in place of the directory   | PLAN_AUTHORITY_UNSAFE |

  Scenario Outline: A failure of the issuer that names no refusal is Plan's own refusal: <failure> on <action>
    Given a minimal delivery Plan fixture
    When the issuer fails with "<failure>" when plan runs "<action>"
    Then the human Plan command refuses with "<code>" after its prompt when it asks

    Examples:
      | action      | failure            | code                       |
      | approve     | an unnamed error   | PLAN_APPROVAL_WRITE_FAILED |
      | approve     | a code with a tail | PLAN_APPROVAL_WRITE_FAILED |
      | approve     | a code with a head | PLAN_APPROVAL_WRITE_FAILED |
      | approve     | a thrown string    | PLAN_APPROVAL_WRITE_FAILED |
      | approve     | a named refusal    | PLAN_AUTHORITY_UNSAFE      |
      | materialize | an unnamed error   | PLAN_NOT_APPROVED          |
      | materialize | a code with a tail | PLAN_NOT_APPROVED          |
      | materialize | a code with a head | PLAN_NOT_APPROVED          |
      | materialize | a thrown string    | PLAN_NOT_APPROVED          |
      | materialize | a named refusal    | PLAN_AUTHORITY_UNSAFE      |

  Scenario: plan approve names, after the refusal, each name the writer of the authority created and left behind
    Given a minimal delivery Plan fixture
    When the issuer fails with "a named refusal that left two created names" when plan runs "approve"
    Then the human Plan command refuses with "PLAN_AUTHORITY_UNSAFE" after its prompt, then names the two left behind

  Scenario: plan approve refuses the path of a decision file by name, before it prompts, and records nothing
    Given a minimal delivery Plan fixture
    When I run plan approve with the path of a decision file to write
    Then the human Plan command refuses with "PLAN_DECISION_ARGUMENT_REFUSED"
    And plan approve recorded no decision and wrote no decision file

  Scenario Outline: plan approve refuses invalid inputs without prompting or writing
    Given a minimal delivery Plan fixture
    And the human Plan fixture is corrupted with "<defect>"
    When I run plan approve with confirmation "approve"
    Then plan approve refuses with "<error>" and records no decision

    Examples:
      | defect           | error              |
      | malformed policy | PLAN_INPUT_INVALID |
      | unsafe step name | PLAN_STEP_INVALID  |

  Scenario: plan approve reads from the terminal stream when no reader is injected
    Given a minimal delivery Plan fixture
    When I run plan approve using the terminal input stream with "approve\n"
    Then plan approve succeeds and the authority directory holds the decision alone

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

  Scenario Outline: processing an approval refuses evidence drift: <field>
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I approve and then change the "<field>"
    Then materialize and admission refuse the changed approval with "<code>" and write nothing

    Examples:
      | field           | code                     |
      | document digest | APPROVAL_MISMATCH        |
      | manifest digest | APPROVAL_MISMATCH        |
      | missing digest  | APPROVAL_INVALID         |
      | version         | APPROVAL_VERSION_REFUSED |
      | name            | NOT_APPROVED             |
      | input           | NOT_APPROVED             |

  Scenario: a decision approved under one Plan form is refused when the launcher's form renames a part
    Given a delivery Plan fixture with tickets, checks, reviews, and independent planning review
    When I approve and then change the "Plan form"
    Then materialize and admission refuse the changed approval with "APPROVAL_MISMATCH" and write nothing

  Scenario Outline: Plan approval fails closed if the terminal cannot ask the operator
    Given a minimal delivery Plan fixture
    When I attempt operator approval with "<source>"
    Then plan approve refuses with "<reason>" and records no decision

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
    Then plan approve succeeds and the authority directory holds the decision alone

  Scenario: the borrowed input stream remains open after approval
    Given a minimal delivery Plan fixture
    When the terminal stays open after Enter
    Then plan approve succeeds and the authority directory holds the decision alone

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
