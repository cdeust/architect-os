Feature: the Claude review reads each head of a trusted pull request once, and the security review a pull request once, found by the API and the runs of the default branch's file
  The reviews run on `workflow_run`, from the files of the default branch (journal §201). The request that starts
  them is a file of the pull request, so scripts/ci_review_budget.py believes two things of it, the head branch and the
  head commit GitHub gives in the event. It reads the pull request of that branch by the API: one open pull request of this repository
  into main, by an author GitHub calls OWNER, MEMBER or COLLABORATOR (`author_association`, which no text of the pull
  request writes) or by the delivery App (its login, number and type; journal §404), no fork, no draft, not Dependabot's. It then looks for a review already paid for: a run of the
  default branch's file (its path, the event workflow_run, the branch main), bound by its title to this head, of which
  a session for each part ran the model and ended well in any attempt. A head commit is reviewed once, without a count of heads: a
  new push is reviewed again, so the head the resolver merges is one that was reviewed (journal §232, which lifts the
  cap of three reviews per pull request and the label claude-rereview). The security review, advisory, runs once per
  pull request. Run here against a table that stands for gh.

  Scenario Outline: the review of a head, with <situation>, skips: "<skip>"
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget skips the review: "<skip>"
    And the budget names the pull request "7"

    Examples:
      | situation                                                               | skip  |
      | no run                                                                  | false |
      | one review of this head                                                 | true  |
      | two runs of this head that each reviewed it                             | true  |
      | four earlier heads reviewed and this head new                           | false |
      | nine earlier heads reviewed and this head new                           | false |
      | four earlier heads reviewed, then this head reviewed                    | true  |
      | one review of this head and the label claude-rereview                   | true  |
      | a run of this head whose model step failed                              | false |
      | a run of this head whose input was refused, so no model ran             | false |
      | a run of this head whose session failed after its model step succeeded  | false |
      | a run of this head whose session ran its model and gave no answer       | false |
      | a run of this head whose input could not be written, so no session ran  | false |
      | a run of this head whose input could not be written, then was, and was reviewed | true |
      | a run of this head that failed after its session succeeded              | true  |
      | a run of this head whose model step succeeded in its first attempt only | true  |
      | its own run, which reviewed this head in an earlier attempt             | false |
      | a review of this head bound to another head branch                      | true  |
      | a review of this head bound to a branch whose name holds U+0085         | true  |
      | a run of another head whose branch name holds U+0085                    | false |
      | a run of this head started by a pull request event                      | false |
      | a run of this head on another branch than main                          | false |
      | a run of another workflow file with the title of a review of this head  | false |
      | a run whose title names no head                                         | false |
      | a security review of this head                                          | false |

  Scenario Outline: the security review, with <situation>, skips: "<skip>"
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget skips the review: "<skip>"
    And the budget names the pull request "7"

    Examples:
      | situation                                                            | skip  |
      | no security review yet                                               | false |
      | one security review of an earlier head                               | true  |
      | one security review of an earlier head and the label claude-rereview | true  |
      | a security review whose input was refused, so no model ran           | false |
      | a security review whose model step failed                            | false |
      | a security review whose session failed after its model step          | false |
      | a security review whose session ran its model and gave no answer     | false |
      | a security review of another head branch                             | false |
      | three reviews of claude-review.yml and no security review            | false |

  Scenario Outline: a pull request of <situation> is reviewed
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget skips the review: "false"
    And the budget names the pull request "7"

    Examples:
      | situation                                                   |
      | a pull request of its owner                                 |
      | a pull request of a member                                  |
      | a pull request of a collaborator                            |
      | a trusted pull request and one of a stranger on the same head |
      | a trusted pull request and another one of another branch on the same head |
      | a pull request of a branch whose name means something else in an address |
      | a pull request of the delivery App                          |
      | a security review asked by the delivery App                 |

  Scenario Outline: the budget runs no review for <situation>
    Nothing of the request says which pull request it is, nor who wrote it: the trust rule is read on what the API
    gives for the head. A maintainer has the change of a stranger reviewed by opening the pull request again, from a
    branch of this repository.
    When the budget of the Claude review counts a pull request with "<situation>"
    Then the budget skips the review: "true"
    And the budget names the pull request ""

    Examples:
      | situation                                                  |
      | a pull request of a contributor                            |
      | a pull request of a first-time contributor                 |
      | a pull request of a first-timer                            |
      | a pull request of a mannequin                              |
      | a pull request of an author without association           |
      | a pull request whose association GitHub does not give      |
      | a pull request whose association is written in lower case  |
      | a stranger whose title, body and head branch claim OWNER   |
      | a stranger whose pull request carries the label claude-rereview |
      | a security review asked by a stranger                      |
      | no pull request with this head                             |
      | a pull request of a fork                                   |
      | a pull request of a fork by a collaborator                 |
      | a draft                                                    |
      | a pull request of Dependabot                               |
      | a closed pull request                                      |
      | a pull request into another branch                         |
      | a pull request whose head is another commit                |
      | two trusted open pull requests of this branch              |
      | a security review asked for a draft                        |
      | a draft of the delivery App                                |
      | a pull request of the delivery App into another branch     |
      | an account under the login of the delivery App             |
      | another App under the login of the delivery App            |
      | another App under the number of the delivery App           |

  Scenario: the budget tells a review the pull request and whether to run, and nothing else
    Every review reads the whole pull request (journal §201, § 4) and a head is reviewed once whatever came before it
    (journal §232): neither the commit an earlier review read, nor a round, nor a cap has a reader.
    When the budget of the Claude review counts a pull request with "four earlier heads reviewed and this head new"
    Then the budget gives the pull request and no skip, and nothing else

  Scenario: what is reviewed once, and who may start a review, is the table of the reader of the review runs
    Then the reader of the review runs gives one review to each head, one security review to each pull request, and trusts the owner, members, collaborators and the delivery App alone
    And no workflow, script or review file names the label claude-rereview

  Scenario: two requests of one head are admitted one after the other, in a group a fork cannot join
    Then the reviews of one head branch wait for each other, and none is cancelled

  Scenario Outline: a copy of <file> that <kind> is refused
    GitHub keeps one waiting run of a group, and cancels it for the next one, unless the group asks for all of them.
    Then a copy of <file> that <kind> is refused

    Examples:
      | file                       | kind                                      |
      | claude-review.yml          | cancels a review that waits               |
      | claude-security-review.yml | cancels a review that waits               |
      | claude-review.yml          | cancels the review that runs              |
      | claude-security-review.yml | cancels the review that runs              |
      | claude-review.yml          | lets a fork wait in the group of a branch |
      | claude-security-review.yml | lets a fork wait in the group of a branch |

  Scenario Outline: the budget meets a gh that <how>, and says so by name
    When the budget meets a gh that "<how>"
    Then the budget stops with the one line "<line>", and no traceback

    Examples:
      | how                               | line                                                                    |
      | fails                             | CI_REVIEW_BUDGET_GH_FAILED: gh api exited 4                             |
      | times out                         | CI_REVIEW_BUDGET_GH_FAILED: gh api timed out                            |
      | gives an answer of another shape  | CI_REVIEW_BUDGET_PROTOCOL: an answer of GitHub has another shape        |

  Scenario Outline: the budget job of <file> takes nothing of the request but its branch and its commit
    Then the budget job of "<file>" takes the branch and the commit of the event alone, with read permissions

    Examples:
      | file                       |
      | claude-review.yml          |
      | claude-security-review.yml |
