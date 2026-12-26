Feature: The forms of the intent and of the Plan are descriptive files of Plan (journal, §191)
  tools/plan/intent-form.json and tools/plan/plan-form.json give titles, order and what is required. The host reads an
  intent in its form and refuses by name what it lacks; the plugin's template is written whole from the same form.

  Scenario: the committed intent form follows the playbook's template and maps to Spec's feature form
    When I load the committed intent form
    Then the intent form has the parts "Problem, Proposed outcome, Affected users and systems, Constraints, Alternatives considered, Open questions" in that order
    And the intent form requires every part but "Alternatives considered, Open questions"
    And the intent form answers Spec's feature form "Problem, Proposed solution, Scope assessment, Alternatives considered"
    And the intent form asks for the fields "Author, Status, Provider"
    And the intent form closes the field "Status" to "draft, ready", of which the host plans "ready"

  Scenario: the committed Plan form reproduces the parts of the displayed Plan
    When I load the committed Plan form
    Then the Plan form has the parts "What will be done, How it will be checked, What is required, Work items, Acceptance criteria, Files that will change, Risks, How the work is carried out, Questions answered before building, Independent review of this plan" in that order
    And the Plan form requires every part but "Work items, Files that will change, Risks, Questions answered before building, Independent review of this plan"

  Scenario Outline: a broken copy of the intent form is rejected
    Given a broken copy of the intent form "<defect>"
    When I attempt to load that intent form
    Then loading that form fails

    Examples:
      | defect                 |
      | missing file           |
      | malformed json         |
      | byte order mark        |
      | wrong version          |
      | extra field            |
      | no section             |
      | duplicate section      |
      | duplicate field        |
      | nothing required       |
      | comment in prompt      |
      | two-line title         |
      | markdown in title      |
      | title of 65 characters |
      | section extra field    |
      | prompt opens a comment |
      | prompt with a carriage return |
      | empty prompt           |
      | value extra field      |
      | duplicate value        |
      | no accepted value      |
      | empty values           |
      | value in capitals      |
      | value with a space     |
      | value prompt opens a comment |
      | value ending with a hyphen   |
      | value with two hyphens in a row |

  Scenario: a form whose titles reach the edges of the title rule is accepted
    Given a copy of the intent form whose titles reach the edges of the title rule
    Then that intent form is accepted with those titles

  Scenario: a form whose values join words with single hyphens is accepted
    Given a copy of the intent form whose field "Status" closes to "draft, needs-review, ready-to-plan"
    Then that intent form closes the field "Status" to "draft, needs-review, ready-to-plan"

  Scenario: an ill-formed byte in a form is refused by the decoder, never repaired
    Given a broken copy of the intent form "invalid utf8"
    When I attempt to load that intent form
    Then the form loader refuses the invalid UTF-8

  Scenario Outline: a broken copy of the Plan form is rejected
    Given a broken copy of the Plan form "<defect>"
    When I attempt to load that Plan form
    Then loading that form fails

    Examples:
      | defect                         |
      | missing file                   |
      | malformed json                 |
      | wrong version                  |
      | extra field                    |
      | missing part                   |
      | duplicate part                 |
      | unknown part                   |
      | duplicate title                |
      | part extra field               |
      | missing lead                   |
      | lead with a link               |
      | lead with HTML                 |
      | lead without a full stop       |
      | preface on two lines           |
      | plan without its operator sentence |
      | operator sentence with a backtick  |
      | missing spec                   |
      | spec holds a part of the plan  |
      | spec repeats a part            |
      | empty glossary                 |
      | duplicate glossary term        |
      | glossary meaning with emphasis |
      | missing report                 |
      | report with six parts          |
      | report part unknown            |
      | report duplicate part          |
      | report duplicate title         |
      | report lead with HTML          |
      | report without limits          |
      | report limit with a link       |
      | report quoted sentence on two lines |
      | report without terms           |
      | report term already in the glossary |

  Scenario: the plugin's intent template is the one the command writes from the form
    Then the committed plugin intent template equals the template rendered from the intent form

  Scenario: a complete intent is accepted and given to Spec in its canonical form
    When the host reads the intent "complete"
    Then the intent is accepted with the canonical text "complete"

  Scenario: an optional field left empty is left out of the text Spec receives
    Given a copy of the intent form whose field "Author" is optional
    When the host reads, in that form, the complete intent without its line "Author"
    Then the canonical text has no line "Author"

  Scenario: an intent without its optional parts is accepted
    When the host reads the intent "required parts only"
    Then the intent is accepted with the canonical text "required parts only"

  Scenario Outline: a fenced code block in a part is text, never a part, and keeps its comment delimiters
    When the host reads the intent "<intent>"
    Then the intent is accepted with its Problem "<intent>" kept as written

    Examples:
      | intent                            |
      | backtick fence                    |
      | tilde fence                       |
      | longer closing fence              |
      | shorter fence inside a longer one |
      | indented fence                    |
      | tilde inside a backtick fence     |
      | a line ending in backticks inside a fence |
      | a line of backticks with text inside a fence |
      | a closing fence with trailing spaces |

  Scenario Outline: outside a fence the host reads code spans, escapes and comments by its closed grammar
    When the host reads the intent "<intent>"
    Then the intent is accepted with its Problem "<intent>" read by the grammar

    Examples:
      | intent                                        |
      | a code span holding a comment                 |
      | a code span holding a comment opener          |
      | a longer code span holding a backtick         |
      | two code spans on one line                    |
      | an escaped comment opener                     |
      | escaped backticks around a comment            |
      | a backslash before a letter                   |
      | indented code                                 |
      | an inline comment                             |
      | empty comments                                |
      | a block comment between two paragraphs        |
      | a block comment indented by three spaces      |
      | a block comment that spans a heading          |
      | a block comment closed with spaces after it   |
      | a code span left open without a comment       |
      | a code span left open, then a new paragraph   |
      | a code span left open, then a heading         |
      | trailing spaces of a line kept                |
      | a closed code span, then a comment            |
      | a code span left open, then a fence           |
      | a code span left open, then a block comment   |
      | a third-level heading in a part               |
      | text indented by three spaces with a comment  |
      | two tildes starting a line                    |
      | a tab inside a line with a comment            |
      | a backslash at the end of a line              |
      | code spans of two lengths, then a comment     |
      | a backslash before a space, then a comment    |
      | a block comment closed on a line that starts with its closer |

  Scenario Outline: a heading of a part may be indented as CommonMark allows
    When the host reads the intent "<intent>"
    Then the intent is accepted with the canonical text "complete"

    Examples:
      | intent                            |
      | a heading indented by three spaces |
      | a heading after a tab             |
      | a heading with a comment          |

  Scenario Outline: the header keeps its title and its fields, without its blank lines and comments
    When the host reads the intent "<intent>"
    Then the intent is accepted with the canonical text "complete"

    Examples:
      | intent                                              |
      | a title line with a comment, first in the document |
      | a header line of spaces                             |

  Scenario Outline: an intent that lacks what the form requires is refused by name
    When the host reads the intent "<intent>"
    Then the intent is refused with "<refusal>"

    Examples:
      | intent                 | refusal                                      |
      | without Problem        | INTENT_SECTION_MISSING: Problem              |
      | empty Problem          | INTENT_SECTION_MISSING: Problem              |
      | without Constraints    | INTENT_SECTION_MISSING: Constraints          |
      | unfilled template      | INTENT_TITLE_MISSING                         |
      | without heading        | INTENT_TITLE_MISSING                         |
      | without Author         | INTENT_FIELD_MISSING: Author                 |
      | Status twice           | INTENT_FIELD_DUPLICATE: Status               |
      | Status draft           | INTENT_FIELD_VALUE_NOT_ACCEPTED: Status      |
      | Status outside its values | INTENT_FIELD_VALUE_UNKNOWN: Status        |
      | Status in capitals     | INTENT_FIELD_VALUE_UNKNOWN: Status           |
      | stray header line      | INTENT_LINE_UNEXPECTED                       |
      | unknown part           | INTENT_SECTION_UNKNOWN                       |
      | Problem twice          | INTENT_SECTION_DUPLICATE: Problem            |
      | Problem again at the end | INTENT_SECTION_ORDER: Problem              |
      | parts out of order     | INTENT_SECTION_ORDER: Problem                |
      | a fence left open      | INTENT_SECTION_MISSING: Proposed outcome     |
      | a comment left open    | INTENT_COMMENT_UNCLOSED                      |
      | a comment that spans lines | INTENT_COMMENT_UNCLOSED                  |
      | a block comment left open | INTENT_COMMENT_UNCLOSED                   |
      | a code span left open before a comment | INTENT_COMMENT_AMBIGUOUS     |
      | a code span that spans lines over a comment | INTENT_COMMENT_AMBIGUOUS |
      | a comment on an indented line | INTENT_COMMENT_AMBIGUOUS              |
      | a comment after a tab  | INTENT_COMMENT_AMBIGUOUS                     |
      | text after a block comment | INTENT_TEXT_AFTER_COMMENT                |
      | text after a block comment's closing line | INTENT_TEXT_AFTER_COMMENT |
      | a heading glued after a comment | INTENT_TEXT_AFTER_COMMENT           |
      | a comment opening a line indented by four spaces | INTENT_COMMENT_AMBIGUOUS |
      | a heading indented by four spaces | INTENT_SECTION_MISSING: Proposed outcome |
      | a heading without a title | INTENT_SECTION_UNKNOWN                     |
      | a fence with backticks in its info string | INTENT_SECTION_UNKNOWN    |
      | a fence indented by four spaces | INTENT_SECTION_UNKNOWN              |
      | a comment after a tab at the start of a line | INTENT_COMMENT_AMBIGUOUS |
      | an empty document      | INTENT_TITLE_MISSING                         |
