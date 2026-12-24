Feature: the reviews say how gh ended, whatever it wrote
  `gh` writes what GitHub, or a machine between the two, answered it, and a byte of that may be no text in UTF-8. Read
  as strict text, one such byte ended the program that called `gh` with an error of its own: the budget named another
  cause than the failure of `gh`, the publisher of the security review stopped without its line in the job summary, or
  after a comment that GitHub had taken, and the receipt counted no review of Codex. What each program reads around such
  a byte is features/descriptive/gh-answers.feature. The publisher stopped in the same way when `gh` gave no answer in
  its time, or was not there.

  Scenario: the budget names the failure of a gh whose message holds a byte that is no text
    When the budget of a review asks a gh that fails with a byte that is no text in its message
    Then the budget stops with the one line "CI_REVIEW_BUDGET_GH_FAILED: gh api exited 4", and no traceback

  Scenario Outline: the writer of the input says what it was given, when gh answers <what>
    When the writer of the input of a review asks a gh that answers <what>
    Then the writer of the input ends with the line "<line>" alone

    Examples:
      | what                                                              | line                                                                   |
      | with a byte that is no text in the name of the branch it goes to  | the pull request does not go, or no longer goes, to the default branch |
      | with a byte that is no text in the commit of its base             | the pull request does not have the documented shape                    |
      | with nothing                                                      | the pull request does not have the documented shape                    |

  Scenario Outline: the publisher of the security review knows how a gh that writes such a byte ended: <ended>
    When the publisher of the security review posts with a gh that writes a byte that is no text and ends with <code>
    Then the publisher ends with <status>, and the job summary says "<summary>"

    Examples:
      | ended                      | code | status | summary                                              |
      | GitHub took the comment    | 0    | 0      |                                                      |
      | GitHub refused the comment | 1    | 3      | The findings could not be posted (gh exited with 1). |

  Scenario Outline: a publisher says so when it posts on a machine where <gh>
    The two reviews post with this one function.
    When the publisher of the security review posts on a machine where <gh>
    Then the publisher ends with 3, and the job summary says "<summary>"

    Examples:
      | gh                             | summary                                                            |
      | gh gives no answer in its time | The findings could not be posted (gh gave no answer in 2 seconds). |
      | there is no gh                 | The findings could not be posted (gh could not be started).        |

  Scenario: the receipt counts the reviews of Codex when gh warns with a byte that is no text
    When the receipt of a review asks a gh that gives one review of Codex and a warning with a byte that is no text
    Then the receipt counts "1" review of Codex
