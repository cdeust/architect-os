Feature: the budget of the Claude review counts every review, and no run the action skipped
  The owner's rule (ADR-1119): three automatic reviews per pull request. scripts/ci_review_budget.py counts every run
  whose action step succeeded. The pinned action skips itself, its step still in success, when the run's workflow
  file differs from the default branch's: a pull request that changes claude-review.yml (the three runs of #164, 29
  November 2026), which the budget counted as reviews. Such a run is known by the line the action writes in its job
  log, and nothing of a run past the token exchange (the prompt banner, the SDK's init): the action prints the pull
  request's body and comments in the log, so a line they hold can only make a run count. A log that cannot be read
  counts the run. The budget job reads the logs with the permissions it holds, so claude-review.yml is not changed.
  Run here against a table that stands for gh.

  Scenario Outline: the budget counts a pull request with <situation>
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget gives round <round>, and skips the review: "<skip>"

    Examples:
      | situation                                                    | round | skip  |
      | no run                                                       | 1     | false |
      | one run reviewed                                             | 2     | false |
      | three runs reviewed                                          | 4     | true  |
      | three runs skipped by the action                             | 1     | false |
      | two runs reviewed and one skipped by the action              | 3     | false |
      | three runs reviewed whose pull request body holds the lines of the skip                   | 4 | true  |
      | three runs reviewed whose pull request body holds the skip as a workflow command          | 4 | true  |
      | three runs reviewed whose comments hold the lines of the skip                             | 4 | true  |
      | three runs whose log holds the warning of the skip and not its exit                       | 4 | true  |
      | three runs whose job log is gone                                                          | 4 | true  |
      | three runs whose job log is not UTF-8                                                     | 4 | true  |
      | three runs whose job log read times out                                                   | 4 | true  |
      | three runs skipped by the action whose job log is too large to read                       | 4 | true  |
      | three runs whose action step failed                          | 1     | false |
      | three runs from before the review contract                   | 1     | false |

  Scenario: the budget job keeps its permissions
    Then the budget job reads the job logs with the permissions it already holds, and no more

  Scenario: the lines the budget matches were read at the pin of the action that claude-review.yml runs
    Then the lines the budget matches were read at the pin claude-review.yml runs
