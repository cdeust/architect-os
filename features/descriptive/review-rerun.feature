Feature: a review stopped by the rate limit is run again, a bounded number of times
  From 28 to 29 November 2026, 22 of 42 runs of the Claude review failed on the rate limit of their credential, and
  nothing ran them again: claude-review.yml runs when a review is requested only, and the resolver of
  pipeline-after-merge.yml finds no verdict in a review that failed. scripts/ci_review_retry.py, on the schedule of
  claude-review-retry.yml, runs again a review when each session that gave no answer wrote the category RATE_LIMIT, until
  GitHub's run_attempt reaches 4, and writes the wait on the head as the commit status "Claude review wait", visible on the
  pull request. It runs here against a table that stands for gh, which refuses any call but those written there.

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
      | its review failed on the rate limit at attempt 4                           | no    | failure: rate limit on part 1 of 1: 4 attempts spent; push again or rerun |
      | its review, from before the parts, failed on the rate limit at attempt 4   | no    | failure: rate limit on the review: 4 attempts spent; push again or rerun |
      | its review failed on the rate limit at attempt 4, the wait already written | no    |                                                            |
      | two of its three parts stopped on the rate limit                           | yes   | pending: rate limit: run again, attempt 2 of 4 |
      | two of its three parts stopped on the rate limit, and one of them again at each attempt | yes | pending: rate limit: run again, attempt 4 of 4 |
      | two of its three parts are on the rate limit at attempt 4                  | no    | failure: rate limit on part 2 of 3, part 3 of 3: 4 attempts spent; push again or rerun |
      | its review failed on an authentication error                               | no    |                                                            |
      | its review failed with the category written by another step                | no    |                                                            |
      | its review is still running                                                | no    |                                                            |
      | its review succeeded after a wait                                          | no    | success: the review ran                                    |
      | its review succeeded at once                                               | no    |                                                            |
      | its head has no review run                                                 | no    |                                                            |
      | it is a draft whose review failed on the rate limit                        | no    |                                                            |
      | it comes from a fork and its review failed on the rate limit               | no    |                                                            |

  Scenario Outline: a part that failed for another reason is never started again by the retry: <situation>
    GitHub starts every failed session of a run at once, and one that failed for good would fail again. The script starts
    none, and says which part waits for the limit and which one asks for a person.
    When the retry of the Claude review sweeps a pull request where "<situation>"
    Then the retry runs the review again: "no", and writes the wait "<wait>"

    Examples:
      | situation                                                                                | wait |
      | one part stopped on the rate limit and another failed for good                           | failure: rate limit on part 2 of 3; part 3 of 3 failed for another reason; push again or rerun |
      | one part stopped on the rate limit and another failed for good, the wait already written | |
      | one part stopped on the rate limit and another went over its time                        | failure: rate limit on part 2 of 3; part 3 of 3 failed for another reason; push again or rerun |
      | one part stopped on the rate limit and another lost its machine                          | failure: rate limit on part 2 of 3; part 3 of 3 failed for another reason; push again or rerun |
      | one part stopped on the rate limit and another gave no answer                            | failure: rate limit on part 2 of 3; part 3 of 3 failed for another reason; push again or rerun |
      | one part stopped on the rate limit and another failed for good at attempt 4              | failure: rate limit on part 2 of 3; part 3 of 3 failed for another reason; push again or rerun |
      | its parts are 256, one in two on the rate limit and the others failed for good           | failure: rate limit on part 1 of 256 and 127 more; part 2 of 256 and 127 more failed for another reason; push again or rerun |

  Scenario Outline: what the head says of a wait follows what became of its parts: <situation>
    GitHub copies the sessions that it does not start again into the new attempt, without the category they wrote.
    When the retry of the Claude review sweeps a pull request where "<situation>"
    Then the retry runs the review again: "<again>", and writes the wait "<wait>"

    Examples:
      | situation                                                                | again | wait |
      | a person started again the part that had failed for good, and it answered | yes  | pending: rate limit: run again, attempt 3 of 4 |
      | a person started again the part on the rate limit, and it answered        | no   | failure: part 3 of 3 failed for another reason; push again or rerun |
      | a part that waited for the rate limit failed for good at attempt 2        | no   | failure: part 2 of 2 failed for another reason; push again or rerun |
      | a part that waited for the rate limit gave no answer at attempt 2         | no   | failure: part 2 of 2 failed for another reason; push again or rerun |
      | its parts answered after a wait, and what publishes them failed           | no   | failure: the review failed outside its sessions; push again or rerun |
      | a newer review of it, after a wait, failed before any session             | no   | failure: the review failed outside its sessions; push again or rerun |

  Scenario Outline: the retry stops at an answer of GitHub without the documented shape: a session without its <field>
    When the retry of the Claude review sweeps a pull request where GitHub gives a session without its "<field>"
    Then the retry stops with the error "protocol", having started and written nothing

    Examples:
      | field       |
      | id          |
      | run_attempt |
      | started_at  |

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
