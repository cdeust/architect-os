Feature: Every session that a schedule starts accepts the account GitHub gives its run (journal §454)
  GitHub gives a scheduled run the account that last changed its cron. The robot merges with the token of its workflow,
  so that account is github-actions[bot]. The action opens no session for an account that is no person, unless
  allowed_bots names it: the first scheduled scan was refused in each of its parts (run 51759481146). The rule finds these
  sessions from the files: each workflow that holds a schedule, then each workflow one of these calls, to the last. What
  a session may do is in review-from-main.feature and subprocess-token.feature.

  Scenario: the sessions that a schedule starts name that account and nobody else
    Then the workflows whose session a schedule starts accept "github-actions[bot]" alone, and are exactly:
      | bands.yml                |
      | codebase-scan-part.yml   |
      | codebase-scan-report.yml |

  Scenario Outline: the scheduled session of "<file>" is refused when it accepts <bots>
    Then a copy of "<file>" whose session accepts <bots> is refused, because a schedule starts it

    Examples:
      | file                     | bots                               |
      | bands.yml                | nobody                             |
      | bands.yml                | ""                                 |
      | bands.yml                | "*"                                |
      | bands.yml                | "claude[bot]"                      |
      | bands.yml                | "github-actions[bot],claude[bot]"  |
      | codebase-scan-part.yml   | nobody                             |
      | codebase-scan-part.yml   | ""                                 |
      | codebase-scan-part.yml   | "*"                                |
      | codebase-scan-part.yml   | "claude[bot]"                      |
      | codebase-scan-part.yml   | "github-actions[bot],claude[bot]"  |
      | codebase-scan-report.yml | nobody                             |
      | codebase-scan-report.yml | ""                                 |
      | codebase-scan-report.yml | "*"                                |
      | codebase-scan-report.yml | "claude[bot]"                      |
      | codebase-scan-report.yml | "github-actions[bot],claude[bot]"  |

  Scenario Outline: the next scheduled session cannot be forgotten: <change>
    Then the workflows with <change> are refused: "<refusal>"

    Examples:
      | change                                                              | refusal                                                               |
      | a schedule on the bot of the comments, which accepts nobody         | a schedule starts the session of claude.yml                           |
      | a schedule on the review, which accepts other bots                  | a schedule starts the session of claude-review.yml                    |
      | a session in the watch, which has a schedule                        | a schedule starts the session of watch.yml                            |
      | a second session in the diagnosis of the bands, which accepts nobody | a schedule starts the session of bands.yml                           |
      | a session in the publication of the scan, three calls away          | a schedule starts the session of codebase-scan-publish.yml            |
      | a call of the bot of the comments from the watch                    | a schedule starts the session of claude.yml                           |
      | a new file that has a schedule and a session                        | a schedule starts the session of nightly.yml                          |
      | a call of a file nobody wrote from the watch                        | a schedule starts a workflow that no rule reads: job away of watch.yml |
      | a call of another repository from the watch                         | a schedule starts a workflow that no rule reads: job away of watch.yml |
