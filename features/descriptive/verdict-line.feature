Feature: The line of a verdict is written once, for the guard that refuses it and for whoever writes or names it
  A comment of the Claude review ends with a line `Verdict: approve` or `Verdict: block`. The guard of the comments
  (.github/claude-review/comment-guard.py) refuses that line where it may not stand: anywhere in an answer of the bot
  `@claude` and in an inline comment, and anywhere but the end of the comment of a review. The words are one file,
  .github/claude-review/verdict.json (a label, the word that approves, the word that blocks, each of ASCII letters),
  which every reader takes beside the guard, from the commit of its run. The merge resolver reads no such line since
  journal §201: its verdict is a step of the review run (features/descriptive/workflows.feature). A reader that
  cannot read the file decides nothing: the guard refuses every comment (journal §192).

  Scenario Outline: a line of a verdict <change> is refused by the guard
    Then a copy of the line of a verdict <change> makes the comment guard refuse every comment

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
  # given to the committed guard, with no other change. It then reads the second line and no longer the committed one;
  # with the committed file, in the same harness, it does the opposite.
  Scenario: a second line of a verdict changes what the guard refuses
    Then with a second line of a verdict the comment guard refuses its approval and its block in an answer and in an inline comment, accepts each at the end of a tracking comment and lets the committed line through
