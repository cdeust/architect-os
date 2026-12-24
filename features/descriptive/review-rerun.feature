Feature: a review stopped by the rate limit is run again, a bounded number of times
  From 28 to 29 November 2026, 22 of 42 runs of the Claude review failed on the rate limit of their credential, and
  nothing ran them again: claude-review.yml runs when a review is requested only, and the resolver of
  pipeline-after-merge.yml finds no verdict in a review that failed. scripts/ci_review_retry.py, on the schedule of
  claude-review-retry.yml, runs again a review whose failed job wrote the category RATE_LIMIT, until GitHub's
  run_attempt reaches 4, and writes the wait on the head as the commit status "Claude review wait", visible on the pull request. It runs here against a table
  that stands for gh.

  Scenario Outline: the retry of the Claude review, for a pull request where <situation>
    When the retry of the Claude review sweeps a pull request where "<situation>"
    Then the retry runs the review again: "<again>", and writes the wait "<wait>"

    Examples:
      | situation                                                                  | again | wait                                                       |
      | its review failed on the rate limit at attempt 1                           | yes   | pending: rate limit: run again, attempt 2 of 4             |
      | its review failed on the rate limit, and a pull request event ran a newer run of the review file | yes | pending: rate limit: run again, attempt 2 of 4 |
      | its review failed on the rate limit, and a newer review of another head succeeded | yes | pending: rate limit: run again, attempt 2 of 4 |
      | its review failed on the rate limit, and the branch of a newer review holds U+0085 | yes | pending: rate limit: run again, attempt 2 of 4 |
      | its review failed on the rate limit at attempt 3                           | yes   | pending: rate limit: run again, attempt 4 of 4             |
      | its review failed on the rate limit at attempt 4                           | no    | failure: rate limit: 4 attempts spent; push again or rerun |
      | its review failed on the rate limit at attempt 4, the wait already written | no    |                                                            |
      | its review failed on an authentication error                               | no    |                                                            |
      | its review failed with the category written by another step                | no    |                                                            |
      | its review is still running                                                | no    |                                                            |
      | its review succeeded after a wait                                          | no    | success: the review ran                                    |
      | its review succeeded at once                                               | no    |                                                            |
      | its head has no review run                                                 | no    |                                                            |
      | it is a draft whose review failed on the rate limit                        | no    |                                                            |
      | it comes from a fork and its review failed on the rate limit               | no    |                                                            |

  Scenario: the retry reads the job and the category that claude-review.yml writes
    Then the step names the retry reads are those claude-review.yml writes

  Scenario: claude-review-retry.yml runs on its schedule alone, from main, with the permissions it names
    Then the retry workflow runs on its schedule alone, with the permissions it names

  Scenario Outline: a copy of claude-review-retry.yml <kind> is rejected
    Then a copy of the retry workflow <kind> is rejected

    Examples:
      | kind                                    |
      | triggered by a pull request too         |
      | with a write permission on the contents |
      | with a secret                           |
      | running the script of the pull request  |
      | running the script of a branch by its name |
