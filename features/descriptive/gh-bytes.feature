Feature: the reviews read what gh writes, whatever its bytes
  `gh` writes what GitHub, or a machine between the two, answered it, and a byte of that may be no text in UTF-8. Read
  as strict text, one such byte ended the program that called `gh` with an error of its own: the budget named another
  cause than the failure of `gh`, the publisher of the security review stopped without its line in the job summary, or
  after a comment that GitHub had taken, and the receipt counted no review of Codex. A byte that is no text is now read
  as the replacement character, and everything around it as it is.

  Scenario: the budget names the failure of a gh whose message holds a byte that is no text
    When the budget of a review asks a gh that fails with a byte that is no text in its message
    Then the budget stops with the one line "CI_REVIEW_BUDGET_GH_FAILED: gh api exited 4", and no traceback

  Scenario: the reader of the review runs gives an answer of gh with a byte that is no text
    When the reader of the review runs asks a gh that answers "a title é", a byte that is no text and "the end"
    Then it reads "a title é", the replacement character and "the end"

  Scenario Outline: the publisher of the security review knows how a gh that writes such a byte ended: <ended>
    When the publisher of the security review posts with a gh that writes a byte that is no text and ends with <code>
    Then the publisher ends with <status>, and the job summary says "<summary>"

    Examples:
      | ended                      | code | status | summary                                              |
      | GitHub took the comment    | 0    | 0      |                                                      |
      | GitHub refused the comment | 1    | 3      | The findings could not be posted (gh exited with 1). |

  Scenario: the receipt counts the reviews of Codex when gh warns with a byte that is no text
    When the receipt of a review asks a gh that gives one review of Codex and a warning with a byte that is no text
    Then the receipt counts "1" review of Codex
