Feature: the budget of the Claude reviews finds the pull request by the API and counts the runs of the default branch's file
  The reviews run on `workflow_run`, from the files of the default branch (journal §201). The request that starts
  them is a file of the pull request, so scripts/ci_review_budget.py believes one thing of it, the head commit GitHub
  gives in the event. It reads the pull request of that commit by the API (one open pull request of this repository
  into main, no fork, no draft, not Dependabot's), then counts the reviews it received: runs of the default branch's
  file (its path, the event workflow_run, the branch main), bound to the head branch by their title, in success, whose
  model step succeeded. The owner's rule (ADR-1119): three automatic reviews per pull request, one more with the
  label claude-rereview; one security review. Run here against a table that stands for gh.

  Scenario Outline: the budget counts a pull request with <situation>
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget gives round <round>, and skips the review: "<skip>"
    And the budget names the pull request "7"

    Examples:
      | situation                                                      | round | skip  |
      | no run                                                         | 1     | false |
      | one run reviewed                                               | 2     | false |
      | three runs reviewed                                            | 4     | true  |
      | three runs reviewed and the label claude-rereview              | 4     | false |
      | four runs reviewed and the label claude-rereview               | 5     | true  |
      | three runs whose model step failed                             | 1     | false |
      | three runs that did not end in success                         | 1     | false |
      | three runs reviewed of another head branch                     | 1     | false |
      | three runs of the review file started by a pull request event  | 1     | false |
      | three runs of the review file on another branch than main      | 1     | false |
      | three runs of another workflow file with the title of a review | 1     | false |
      | three runs whose title names no head                           | 1     | false |
      | three runs whose title is that of the other review             | 1     | false |
      | its own run alone                                              | 1     | false |
      | no security review yet                                         | 1     | false |
      | one security review                                            | 2     | true  |
      | one security review and the label claude-rereview              | 2     | true  |
      | three reviews of claude-review.yml and no security review      | 1     | false |

  Scenario Outline: the budget runs no review for <situation>
    Nothing of the request says which pull request it is: the trust rule is read on what the API gives for the head.
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget gives round 0, and skips the review: "true"
    And the budget names the pull request ""

    Examples:
      | situation                                   |
      | no pull request with this head              |
      | a pull request of a fork                    |
      | a draft                                     |
      | a pull request of Dependabot                |
      | a closed pull request                       |
      | a pull request into another branch          |
      | a pull request whose head is another commit |
      | two open pull requests with this head       |
      | a security review asked for a draft         |

  Scenario: the budget tells a later review its round, and nothing of what the earlier one read
    Every review reads the whole pull request (journal §201, § 4): the commit an earlier review read has no reader.
    When the budget of the Claude review counts a pull request with "one run reviewed"
    Then the budget gives the pull request, round 2, the cap and no skip, and nothing else

  Scenario Outline: the budget job of <file> takes nothing of the request but its head commit
    Then the budget job of "<file>" takes the head commit of the event alone, with read permissions

    Examples:
      | file                       |
      | claude-review.yml          |
      | claude-security-review.yml |
