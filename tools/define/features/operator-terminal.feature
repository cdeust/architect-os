Feature: The operator answers Spec and passes the gates at the terminal, never through a file

  # expected because: journal §333, an answer is typed by a person: an option by its number or its exact label, else their own words; numbers that choose nothing are asked again
  Scenario Outline: A question of one choice read from the lines <lines>
    When the operator types <lines> to the question "Which source?" of the options "First, Second"
    Then the host sends the selection "<selected>" and the words "<words>"

    Examples:
      | lines               | selected | words      |
      | "2"                 | Second   |            |
      | " 1 "               | First    |            |
      | "Second"            | Second   |            |
      | "second"            |          | second     |
      | "use the cache"     |          | use the cache |
      | "", "1"             | First    |            |
      | "3", "1"            | First    |            |
      | "0", "2"            | Second   |            |
      | "1 2", "2"          | Second   |            |
      | "1,1", "1"          | First    |            |

  Scenario Outline: A question of several choices read from the line <line>
    When the operator types "<line>" to the question "Which sources?" of the options "First, Second, Third" with several choices
    Then the host sends the selection "<selected>" and the words ""

    Examples:
      | line    | selected      |
      | 1, 3    | First, Third  |
      | 3 1     | Third, First  |
      | 2       | Second        |

  Scenario: A number typed twice for a question of several choices is asked again
    When the operator types "1, 1" then "2" to the question "Which sources?" of the options "First, Second" with several choices
    Then the host sends the selection "Second" and the words ""
    And the terminal shows "Those numbers choose no option of this question. Type your answer again:" once

  Scenario: Numbers that choose nothing are asked again, and the operator is told so
    When the operator types "4", "2" to the question "Which source?" of the options "First, Second"
    Then the terminal shows "Those numbers choose no option of this question. Type your answer again:" once

  Scenario: A question with no option takes the line as the operator's own words, a number included
    When the operator types "1" to the question "Why?" of no option
    Then the host sends the selection "" and the words "1"
    And the terminal shows "Type your answer on one line:" once

  # expected because: journal §282 and §333, a text Spec or a model wrote reaches the operator with each character a person cannot see written by its code; <RLO>, <ZWSP> and <RLM> stand for U+202E, U+200B and U+200F
  Scenario: The question, its options and their descriptions are shown with each hidden character by its code
    When the operator types "1" to the question "Pick<RLO> one" of the options "Fir<ZWSP>st, Second" described "the first, the<RLM> second"
    Then the terminal shows "Pick\u{202e} one" once
    And the terminal shows "1. Fir\u{200b}st — the first" once
    And the terminal shows "2. Second — the\u{200f} second" once
    And the terminal shows "Type the number of your choice, or your own answer, on one line:" once

  Scenario Outline: No answer is read without a terminal: <case>
    When the operator answers the question "Which source?" with "<case>"
    Then the answer is refused with "<code>"

    Examples:
      | case                       | code                          |
      | input redirected           | SPEC_ANSWER_TERMINAL_REQUIRED |
      | error output redirected    | SPEC_ANSWER_TERMINAL_REQUIRED |
      | no input                   | SPEC_ANSWER_TERMINAL_REQUIRED |
      | input closed before a line | SPEC_ANSWER_UNREAD            |
      | a line past 4096 bytes     | SPEC_ANSWER_UNREAD            |

  # expected because: journal §333, one process reads the gate of the intent, the answers and the gate of the specification: what one chunk typed at the gate gives after its line is the next read's
  Scenario: Two answers given in one chunk are read one after the other
    When the operator gives "accept\n2\n" in one chunk to a gate, then to the question "Which source?" of the options "First, Second"
    Then the gate is passed and the host sends the selection "Second"

  Scenario Outline: The gate of the specification is passed only by the word accept: <word>
    When the operator types "<word>" at the gate of the specification
    Then the gate is <outcome>

    Examples:
      | word    | outcome |
      | accept  | passed  |
      | Accept  | refused |
      | accept. | refused |
      | stop    | refused |

  # expected because: journal §333, an empty line is no word: the gate asks again, and never answers stop for the operator
  Scenario: An empty line at the gate of the specification asks again
    When the operator types "" at the gate of the specification, then "accept" once it asks again
    Then the gate is passed after asking 2 times

  # expected because: journal §333, only a word typed after the specification is shown decides: what was typed before is dropped
  Scenario Outline: What was typed before the gate of the specification asked does not answer it: <chunk>, then <word>
    When the operator types "<chunk>" in one chunk to the question "Which source?" of the options "First, Second", then "<word>" at the gate
    Then the gate is <outcome> with the selection "First"

    Examples:
      | chunk       | word   | outcome |
      | 1\naccept\n | stop   | refused |
      | 1\n\n       | accept | passed  |

  Scenario: An accept typed ahead and alone does not pass the gate of the specification
    When the operator types "1\naccept\n" in one chunk to the question "Which source?" of the options "First, Second", then "" at the gate
    Then the gate refuses with "SPEC_DEFINE_UNREAD" after the selection "First"

  Scenario: What the terminal held before the gate asked does not answer it
    When the terminal held "accept\n" unread when the gate of the specification asks
    Then the answer is refused with "SPEC_DEFINE_UNREAD"

  Scenario Outline: The gate of the specification refuses by name without a terminal: <case>
    When the gate of the specification is asked with "<case>"
    Then the answer is refused with "SPEC_DEFINE_TERMINAL_REQUIRED"

    Examples:
      | case                    |
      | input redirected        |
      | error output redirected |
      | no input                |

  # expected because: journal §333, a closed or dropped terminal types no word: it must not answer stop for the operator
  Scenario: The gate of the specification refuses by name an input that ends before a line
    When the gate of the specification is asked with "input closed before a line"
    Then the answer is refused with "SPEC_DEFINE_UNREAD"
