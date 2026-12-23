Feature: A job whose Claude session stopped for want of the model or of time is run again, until it is done
  From 28 to 29 November 2026, 22 of 42 runs of the Claude review failed on the limit of their account, and nothing ran
  them again: the event of a run is past. scripts/ci_claude_retry.py, on the schedule of claude-retry.yml, reads the word
  the failed job left and runs it again. The wait doubles, so no limit is too long and no number of attempts is written
  anywhere (docs/design/journal/426.md). It runs here against a GitHub in memory.

  Scenario Outline: a run of <file> that says <word>, swept at <now>
    Given a run of "<file>" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "<word>"
    When the retry sweeps at "2026-12-20T<now>Z", the last sweep having run at "2026-12-20T<last>Z"
    Then it runs "<again>" again, and the pull request reads "<wait>"

    Examples:
      | file              | word        | last     | now      | again | wait                                                                   |
      | claude-review.yml | RATE_LIMIT  | 00:17:00 | 01:17:00 |       | pending: the model did not answer: runs again after 2026-12-20T02:00:00Z |
      | claude-review.yml | RATE_LIMIT  | 01:17:00 | 02:17:00 | 41    | pending: the model did not answer: attempt 2 started                   |
      | claude-review.yml | PROVIDER    | 01:17:00 | 02:00:00 | 41    | pending: the model did not answer: attempt 2 started                   |
      | claude-review.yml | RATE_LIMIT  | 00:17:00 | 05:17:00 | 41    | pending: the model did not answer: attempt 2 started                   |
      | claude-review.yml | RATE_LIMIT  | 01:17:00 | 01:59:59 |       |                                                                        |
      | claude-review.yml | RATE_LIMIT  | 02:00:00 | 02:17:00 |       |                                                                        |
      | claude-review.yml | AUTH        | 00:17:00 | 05:17:00 |       |                                                                        |
      | claude-review.yml | ACCOUNT     | 00:17:00 | 05:17:00 |       |                                                                        |
      | claude-review.yml | REQUEST     | 00:17:00 | 05:17:00 |       |                                                                        |
      | claude-review.yml | UNAVAILABLE | 00:17:00 | 05:17:00 |       |                                                                        |
      | oncall.yml        | RATE_LIMIT  | 01:17:00 | 02:17:00 | 41    |                                                                        |
      | loop.yml          | UNREACHED   | 01:17:00 | 02:17:00 | 41    |                                                                        |
      | loop.yml          | UNREACHED   | 00:17:00 | 01:17:00 |       |                                                                        |
      | loop.yml          | TIME_SPENT  | 00:17:00 | 01:17:00 | 41    |                                                                        |

  Scenario Outline: a review where <change>
    Given a run of "claude-review.yml" created at "2026-12-20T00:00:00Z" whose attempt 2 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And <change>, for that run
    When the retry sweeps at "2026-12-20T05:17:00Z", the last sweep having run at "2026-12-20T00:17:00Z"
    Then it runs "<again>" again, and the pull request reads "<wait>"

    Examples:
      | change                             | again | wait                                                 |
      | another failed job says it         | 41    | pending: the model did not answer: attempt 3 started |
      | the note has another title         |       |                                                      |
      | the run is of another branch       |       |                                                      |
      | the run is of the main branch of a fork |       |                                                      |
      | its pull request is a draft        |       |                                                      |
      | its pull request is closed         |       |                                                      |
      | its pull request has another head  |       |                                                      |
      | its pull request comes from a fork |       |                                                      |
      | it succeeded, its wait written     |       | success: the review ran                              |
      | it succeeded, no wait written      |       |                                                      |

  Scenario: the first sweep ever looks at the thirty days GitHub runs a run again
    Given a run of "claude-review.yml" created at "2026-12-01T00:00:00Z" whose attempt 1 failed at "2026-12-01T01:00:00Z", saying "RATE_LIMIT"
    When the retry sweeps at "2026-12-20T05:17:00Z", the last sweep having run at ""
    Then it runs "41" again, and the pull request reads "pending: the model did not answer: attempt 2 started"

  Scenario Outline: a wait that would end after GitHub stops running the run is told to a person: <ended>
    Given a run of "claude-review.yml" created at "2026-12-01T00:00:00Z" whose attempt 9 failed at "<ended>", saying "RATE_LIMIT"
    When the retry sweeps at "2026-12-16T00:17:00Z", the last sweep having run at "2026-12-15T22:17:00Z"
    Then it runs "" again, and the pull request reads "<wait>"

    Examples:
      | ended                | wait                                                                                             |
      | 2026-12-15T23:59:00Z | pending: the model did not answer: runs again after 2026-12-30T23:58:00Z                         |
      | 2026-12-16T00:00:00Z | failure: the model did not answer: GitHub runs it again no more, a person starts a new run |

  Scenario Outline: a limit of <what> is met without a number for it
    Given a run of "loop.yml" created at "2026-12-01T00:00:00Z" whose attempt 1 failed at "2026-12-01T00:02:00Z", saying "UNREACHED"
    Then swept every hour, a limit that lasts <limit> hours is met by the attempts that start at the hours "<hours>"

    Examples:
      | what       | limit | hours                    |
      | an instant | 0     | 0                        |
      | five hours | 5     | 0 1 3 7                  |
      | a week     | 168   | 0 1 3 7 15 31 63 127 255 |

  Scenario: thousands of runs of the month cost a sweep a few calls
    Given a run of "claude-review.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And 5000 runs of the month that failed for another reason
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs "41" again, and the pull request reads "pending: the model did not answer: attempt 2 started"
    And it looked into 1 runs, in fewer than 40 calls

  Scenario: a run GitHub refuses to run again holds back no other
    Given a run of "oncall.yml" created at "2026-12-20T00:00:00Z" whose attempt 1 failed at "2026-12-20T01:00:00Z", saying "RATE_LIMIT"
    And 1000 other runs like it, the first of which GitHub refuses
    When the retry sweeps at "2026-12-20T02:17:00Z", the last sweep having run at "2026-12-20T01:17:00Z"
    Then it runs 1000 again and names the one it could not

  Scenario: every job that calls the model says why it failed, by the one program that names it
    Then every job that calls the model says why it failed, by the one program that names it

  Scenario: claude-retry.yml runs on its schedule alone, from main, with the permissions it names
    Then the retry workflow runs on its schedule alone, with the permissions it names

  Scenario Outline: a copy of claude-retry.yml <kind> is rejected
    Then a copy of the retry workflow <kind> is rejected

    Examples:
      | kind                                       |
      | triggered by a pull request too            |
      | with a write permission on the contents    |
      | with a secret                              |
      | running the script of the pull request     |
      | running the script of a branch by its name |
