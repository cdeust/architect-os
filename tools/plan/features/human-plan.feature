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
      | named file           |
      | named risk           |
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

  Scenario Outline: the Plan shows each file and each risk a <source> names, each as quoted data on its own line
    Given a delivery Plan fixture whose "<source>" names files and risks
    When I run plan summary once
    Then the summary shows the named files and risks, each on its own quoted line

    Examples:
      | source            |
      | reviewed plan     |
      | operator proposal |

  Scenario: a Plan whose proposal names empty lists of files and risks shows both parts as None
    Given a delivery Plan fixture whose "operator proposal" names the empty lists of files and risks
    When I run plan summary once
    Then the summary shows None under its Files and Risks parts

  Scenario Outline: a Plan whose proposal names no file nor risk keeps its brief and its fingerprint, and shows both parts as None
    Given <fixture>
    When I run plan summary once
    Then the Plan keeps the pinned brief "<brief>" and fingerprint "<approval>", and without its Files and Risks parts the summary is the pinned "<document>"

    Examples:
      | fixture                                                                              | brief                                                            | approval                                                         | document                                                         |
      | a minimal delivery Plan fixture                                                      | da805ad99ce2e89e0f09ee047206a19b451dc2bddc2015425193c19e12342ff1 | bbfe5c97d51d022d69c93428be3de03dc3d7b44fc2f10cf6b95c82de7617b9c2 | 29ec2e4449249038e51dde49bced93d45947bef88c8ac7468fa646d566877404 |
      | a delivery Plan fixture with tickets, checks, reviews, and independent planning review | 85fc515e901f3d92810b573858b20e9698fc9392da86ae5f7df94744ab6c1826 | fdbc82082a623b363454330cb36e8c8d043856e46a9d3f48cb624746902037cb | 6b3ae2d4eed933cf759c00867eb311ebcc6131212e98d66e7ba6768f33c921ae |

  Scenario Outline: an approval of a Plan is refused once a file or a risk it names changes
    Given a delivery Plan fixture whose "reviewed plan" names files and risks
    When I approve and then change the "<field>"
    Then materialize refuses with "PLAN_NOT_APPROVED", admission with "ADMIT_NOT_APPROVED", and nothing is written

    Examples:
      | field               |
      | named file renamed  |
      | named file added    |
      | named files emptied |
      | named files dropped |
      | named risk reworded |
      | named risk removed  |

  Scenario Outline: a <source> naming a <kind> the rule refuses is refused by name before anything is shown
    Given a delivery Plan fixture whose "<source>" names the <kind> "<entry>"
    When I run plan summary once
    Then the human Plan command refuses with "PLAN_INPUT_INVALID: <error>"

    Examples:
      | source            | kind | entry       | error                    |
      | operator proposal | file | :(top)x     | PLAN_FILE_COLON          |
      | operator proposal | file | -rf         | PLAN_FILE_OPTION_SEGMENT |
      | reviewed plan     | file | :(top)x     | PLAN_FILE_COLON          |
      | reviewed plan     | file | -rf         | PLAN_FILE_OPTION_SEGMENT |
      | reviewed plan     | file | ../x        | PLAN_FILE_PARENT_SEGMENT |
      | reviewed plan     | file | .Git/config | PLAN_FILE_GIT_SEGMENT    |
      | reviewed plan     | risk | a\nb        | PLAN_RISK_FORBIDDEN_CHARACTER |
      | operator proposal | risk |             | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |
      | reviewed plan     | risk | !!!         | PLAN_RISK_WITHOUT_LETTER_OR_DIGIT |
      | reviewed plan     | file | .git~1/x    | PLAN_FILE_GIT_SEGMENT    |

  Scenario: text the reader refuses is shown inert all the same if it reaches the renderer
    Given a minimal delivery Plan fixture
    Then a file and a risk holding an ANSI escape, a bidirectional override, a line break and a line separator render as one quoted line each
