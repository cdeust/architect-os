Feature: the Claude reviews run from the files of the default branch
  Journal §201. On `pull_request` GitHub runs the workflow file of the pull request's merge commit, so everything a
  review held for sure was written by what it reviewed. The reviews now run on `workflow_run`, which GitHub serves
  from the default branch with the default branch's commit: the rule below is a closed list of what a workflow that
  holds a credential may be started by and may check out, not a list of what it may not. One reader says what a run
  of a review is and what it reviewed; the workflows, the scripts and the resolver are held equal to it. The pull
  request reaches the reviewer as data written by one script, under names the script makes. The model of each session
  is one descriptive file. Each rule has a broken copy refused.

  Scenario: every workflow that names a secret or asks for an identity token is started by the events written for it
    A workflow that names a stored credential is started only by events GitHub serves from the default branch
    (workflow_run, schedule, issue_comment, issues); one that exchanges under the rule of the reviews, by workflow_run
    alone. broker-live.yml names the four identifiers of its own rule and nothing else: its own scenario holds it to
    main (features/descriptive/workflows.feature).
    Then the workflows that name a secret or ask for an identity token, and the events that start each, are exactly:
      | broker-live.yml            | push schedule workflow_dispatch |
      | claude-review.yml          | workflow_run                    |
      | claude-security-review.yml | workflow_run                    |
      | claude.yml                 | issue_comment issues            |

  Scenario Outline: a copy of "<file>" <kind> is refused by the rule of the default branch
    Then a copy of "<file>" <kind> is refused by the rule of the default branch

    Examples:
      | file                       | kind                                                    |
      | claude-review.yml          | started by a pull request event too                     |
      | claude-security-review.yml | started by a pull request event too                     |
      | claude.yml                 | started by a review of a pull request too               |
      | claude.yml                 | started by a comment of a review too                    |
      | claude-review.yml          | started by pull_request_target                          |
      | claude-review.yml          | started by hand too                                     |
      | claude-review.yml          | that checks out the default branch by its name          |
      | claude-review.yml          | that checks out the head commit of the request          |
      | claude-security-review.yml | that checks out the head branch of the request          |
      | claude-review-retry.yml    | that checks out the default branch by its name          |
      | claude.yml                 | that checks out the default branch by its name          |
      | claude-review.yml          | whose model job names an environment                    |
      | claude-security-review.yml | whose model job names an environment                    |
      | claude-review.yml          | whose action asks for the token of the Claude app       |
      | watch.yml                  | that names the subscription token                       |
      | gate.yml                   | that names the subscription token                       |
      | watch.yml                  | that exchanges under the rule of the reviews            |

  Scenario: the request is the one file of the reviews that GitHub takes from the pull request, and it holds nothing
    Then the request of the reviews holds no permission, no secret, no checkout and no action, and both reviews wait for it alone

  Scenario Outline: a request of the reviews <kind> is refused
    Then a request of the reviews <kind> is refused

    Examples:
      | kind                        |
      | with a permission           |
      | that names a secret         |
      | with a checkout             |
      | under another name          |
      | started by a pull request target |

  Scenario: what a run of a review is, is written once, and the workflows and the resolver say the same
    scripts/ci_review_runs.py holds the title, the job, the step and the cap of each review, and the job and the steps
    of the verdict. The budget and the retry import it; the resolver, one script of its own, repeats its words.
    Then the two review workflows write the title, the job and the step the reader of the review runs names
    And the resolver of pipeline-after-merge.yml reads a review run by the words of that reader

  Scenario Outline: a copy <kind> is refused by the rule of the one reader
    Then a copy <kind> is refused by the rule of the one reader

    Examples:
      | kind                                                          |
      | of claude-review.yml whose title does not name the head       |
      | of claude-review.yml whose title names the head before the branch |
      | of claude-review.yml whose model job has another name         |
      | of claude-security-review.yml whose model step has another name |
      | of claude-review.yml whose verdict job has another name       |
      | of claude-review.yml whose step of approval has another name  |
      | of the resolver that reads another title                      |
      | of the resolver that reads the verdict in another job         |
      | of the resolver that reads a third step as an approval        |

  Scenario Outline: the reader of the review runs keeps a run <run>: <kept>
    When the reader of the review runs is given a run "<run>"
    Then the reader keeps that run: "<kept>"

    Examples:
      | run                                             | kept |
      | of the default branch's file, bound to a head   | yes  |
      | started by a pull request event                 | no   |
      | on another branch than main                     | no   |
      | of another workflow file                        | no   |
      | whose title names no head                       | no   |
      | whose title holds a third word after the head   | no   |
      | whose title is that of the security review      | no   |

  Scenario: the input of a review is written from the head commit asked for, the diff bounded
    When the input of a review is written for a pull request that "changes two files"
    Then the input holds the diff as GitHub gives it, the paths it changes, and no file of the head
    When the input of a review is written for a pull request that "has a diff above the bound"
    Then the diff of the input keeps its first bytes behind a line that says what was cut

  Scenario: the input of a later review is the whole pull request again
    The reviewer is given nothing of an earlier review, so a diff narrowed to the last push would hide the commit an
    earlier Blocker sits in. The writer reads no commit of an earlier review, even one its environment names: the
    table that stands for `gh` has no answer for a comparison of two commits, and none is asked.
    When the input of a review is written for a pull request that "was reviewed before"
    Then the input holds the whole diff of the pull request again, and no diff since an earlier review

  Scenario: no file of the head is written under a name the pull request chose
    A CLAUDE.md, a .claude directory, a .mcp.json, a path that climbs out: Claude Code loads some by their name, and a
    list of the names to refuse would be open. The names are made by the script; the index says which path each holds.
    When the input of a review is written, with the files of the head, for a pull request that "changes files Claude Code would load by their name"
    Then every file of the input is one the script names, and the index gives the path of each file of the head
    And a file the pull request removes, one GitHub does not give and one above the bound are in the index without a file

  Scenario Outline: the input of a review is not written for a pull request that <situation>
    When the input of a review is written for a pull request that "<situation>"
    Then the writer of the input fails with "<refusal>"

    Examples:
      | situation                              | refusal                                                                            |
      | has another head than the one asked for | the head of the pull request is no longer the commit this review was asked for    |
      | moves its head while the diff is written | the head of the pull request moved while its diff was written                    |
      | is named by something else than a number | PR is not a number or HEAD_SHA is not a commit                                   |

  Scenario: the model of each Claude session is one descriptive file, read by every workflow that runs the action
    Given the committed models of the Claude sessions
    Then the reader of the models gives a model for each session, and every action takes its model from it

  Scenario Outline: models of the Claude sessions <kind> are refused
    Given the committed models of the Claude sessions
    Then models of the Claude sessions <kind> are refused

    Examples:
      | kind                                           |
      | without the model of the bot                   |
      | with a session no workflow runs                |
      | whose model carries an argument of the command line |
      | whose model is not a text                      |
      | that are not JSON                              |

  Scenario Outline: a copy of "<file>" with its model written in the workflow is refused
    Then a copy of "<file>" with its model written in the workflow is refused

    Examples:
      | file                       |
      | claude.yml                 |
      | claude-review.yml          |
      | claude-security-review.yml |

  Scenario Outline: the publisher of the review renders an answer <answer> with the verdict <verdict>
    When the publisher of the review renders an answer "<answer>"
    Then the comment of the review ends with the link of its run, then the verdict "<verdict>"
    And nothing of the answer is outside a code span

    Examples:
      | answer                                              | verdict |
      | that approves                                       | approve |
      | that blocks with a blocker                          | block   |
      | that approves and yet holds a blocker               | block   |
      | that blocks without a blocker                       | block   |
      | whose summary mentions an app                       | approve |
      | whose summary holds a verdict line of its own       | block   |
      | whose note holds a link, an image and HTML          | approve |
      | whose blocker closes its code span                  | block   |

  Scenario Outline: the publisher of the review refuses an answer <answer>
    When the publisher of the review renders an answer "<answer>"
    Then the publisher of the review refuses it and prints nothing

    Examples:
      | answer                                  |
      | that is not JSON                        |
      | without a verdict                       |
      | with a verdict that is neither          |
      | with four notes                         |
      | with a key the shape does not hold      |
      | that holds the shape of a credential    |
      | that holds a credential cut by a zero-width space |

  Scenario Outline: the publisher of the review, when <situation>, writes the verdict "<verdict>" and exits <code>
    The verdict is written for the workflow only once the comment is posted: a verdict no reader can see merges nothing.
    When the publisher of the review posts an answer when "<situation>"
    Then the publisher of the review exits <code>, having written the verdict "<verdict>"

    Examples:
      | situation                                   | verdict | code |
      | the answer approves                         | approve | 0    |
      | the answer blocks                           | block   | 0    |
      | the answer is refused                       |         | 0    |
      | gh fails                                    |         | 3    |
      | the number of the pull request is not one   |         | 2    |
      | the round is not what the workflow writes   |         | 0    |

  Scenario: a refused answer of the review is replaced by a fixed notice, and nothing of it is published
    When the publisher of the review posts an answer when "the answer is refused"
    Then the comment posted is the fixed notice of a refused review, without a verdict

  Scenario: the shape of the review is a schema its publisher checks and the command line can carry
    Then the shape of the review holds a verdict, a summary, bounded blockers and at most three notes
