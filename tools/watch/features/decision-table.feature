Feature: The watch reads each decision from the table that its proved program printed (journal §430)
  `rattle/` proves what each table says, and that this rule of reading gives back the decision itself. Here: that the
  reader follows the rule on the committed tables, and refuses what the rule has no answer for.

  Scenario: the reader finds every line of the committed tables
    Then each answer of these programs is found from its cells:
      | program     | decisions | answers |
      | github_wait | 2         | 132     |
      | scan_rhythm | 8         | 68      |

  Scenario Outline: a decision <decision> is refused as "<refusal>"
    Given a table that holds:
      """
      turn	ended	days_over	answer
      turn	0	0	due
      turn	1	0	waits
      """
    When the decision <decision> is taken
    Then it is refused as "<refusal>"

    Examples:
      | decision                      | refusal                                        |
      | "due" of ended:1              | DECISION_UNKNOWN: due: ended answer            |
      | "turn" of ended:1             | DECISION_UNKNOWN: turn: ended answer           |
      | "turn" of days_over:0 ended:1 | DECISION_UNKNOWN: turn: days_over ended answer |
      | "turn" of ended:1 days_gone:0 | DECISION_UNKNOWN: turn: ended days_gone answer |
      | "turn" of ended:1 days_over:1 | DECISION_UNKNOWN: turn: ended days_over answer |

  Scenario: a decision is what follows its cells
    Given a table that holds:
      """
      turn	ended	days_over	answer
      turn	0	0	due
      turn	1	0	waits
      """
    When the decision "turn" of ended:1 days_over:0 is taken
    Then the answer is "waits"

  Scenario: a program without a table is refused
    Then the table of the program "none" is refused as "DECISIONS_ABSENT: rattle/tables/none.tsv"

  Scenario: a defect of the code that asks is not called a refusal
    Then an error that is no refusal goes out of the reader as it is
