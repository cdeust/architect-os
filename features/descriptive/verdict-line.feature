Feature: The line of a verdict is written once, for the guard that refuses it and for whoever writes or names it
  A comment of the Claude review ends with a line `Verdict: approve` or `Verdict: block`. The guard of the comments
  (.github/claude-review/comment-guard.py) refuses that line where it may not stand: anywhere in an answer of the bot
  `@claude` and in an inline comment, and anywhere but the end of the comment of a review. The words are one file,
  .github/claude-review/verdict.json (a label, the word that approves, the word that blocks, each of ASCII letters),
  which every reader takes beside the guard, from the commit of its run. The merge resolver reads no such line since
  journal §201: its verdict is a step of the review run (features/descriptive/workflows.feature). A reader that
  cannot read the file decides nothing: the guard refuses every comment (journal §192).

  Scenario: the committed line of a verdict is the one the publisher of the review writes and the guard accepts there alone
    Then the publisher of the review ends its comment with the committed line of a verdict, for an approval and for a block
    And each line the publisher of the review can write is refused by the comment guard in an answer of the bot and in an inline comment, and accepted at the end of the comment of a review alone

  Scenario Outline: a line of a verdict <change> is refused by the guard and by the publisher of the review
    Then a copy of the line of a verdict <change> makes the comment guard refuse every comment
    And a copy of the line of a verdict <change> makes the publisher of the review post its fixed notice and write no verdict

    Examples:
      | change                                     |
      | that is not JSON                           |
      | that is a list                             |
      | with another key                           |
      | without its block                          |
      | whose label holds a space                  |
      | whose label is a regular expression        |
      | whose approval is not a string             |
      | whose approval is empty                    |
      | whose block ends with a newline            |
      | that approves and blocks with one word     |
      | that is missing                            |

  # One source, by behaviour and not by the equality of two patterns: a second valid file (Decision, accept, hold) is
  # given to the committed guard and to the committed publisher, with no other change. Each then holds the second line
  # and no longer the committed one. The value the publisher writes for the two steps of the verdict does not follow
  # the file: those steps are named by scripts/ci_review_runs.py. A publisher that writes the line itself is shown
  # not to follow the file. The model step of the bot, the third reader, is held the same way by
  # features/descriptive/claude-bot.feature.
  Scenario: a second line of a verdict changes what the guard refuses and what the publisher of the review writes
    Then with a second line of a verdict the comment guard refuses its approval and its block in an answer and in an inline comment, accepts each at the end of a tracking comment and lets the committed line through
    And with a second line of a verdict the publisher of the review ends its comment with its approval or its block, and writes the verdict of the workflow as before
    And a publisher of the review that writes the line of a verdict itself does not follow a second line of a verdict
