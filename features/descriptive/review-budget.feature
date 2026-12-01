Feature: the budget of the Claude review counts every review, and no run the action skipped
  The owner's rule (ADR-1119): three automatic reviews per pull request. scripts/ci_review_budget.py counts every run
  whose action step succeeded. The pinned action skips itself, its step still in success, when the run's workflow
  file differs from the default branch's: a pull request that changes claude-review.yml (the three runs of #164, 29
  November 2026), which the budget counted as reviews. Such a run is known by the line the action writes in its job
  log; the budget job reads the logs with the permissions it holds, so claude-review.yml is not changed. Run here
  against a table that stands for gh.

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
      | three runs reviewed whose model wrote the words of the skip  | 4     | true  |
      | three runs whose action step failed                          | 1     | false |
      | three runs from before the review contract                   | 1     | false |

  Scenario: the budget job keeps its permissions
    Then the budget job reads the job logs with the permissions it already holds, and no more
