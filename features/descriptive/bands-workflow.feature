Feature: the hosted part of the control bands
  Journal §406, gap C-3 (the playbook, p. 48-51). tools/watch detects and holds (tools/watch/features/bands.feature).
  Here: the names bands.yml shares with that code, the guard of the one command of the model, and the script that
  reverts one commit on a new branch. Nothing here reaches GitHub or a model: the guard is run by python3 as Claude Code
  runs it, the revert against a bare repository of this machine. What a real Claude Code does with the guard is in
  features/integration/review-restriction.feature; who may start the workflow and with which permission, in
  review-from-main.feature and subprocess-token.feature.

  Scenario: the workflow and the detection name the same jobs, the same step, the same tools and the same queue
    The budget counts the calls of the model by these names: a job renamed on one side alone would be counted as none.
    Then the control bands and their workflow agree on every name they share

  Scenario Outline: a workflow of the control bands with <change> no longer agrees with the detection
    Then a workflow of the control bands with <change> is refused

    Examples:
      | change                                  |
      | another name for the job of the model   |
      | another name for the job that holds     |
      | another name for the step of the model  |
      | another name for the queue              |
      | a step that runs another entry          |
      | the two runs side by side               |
      | an error reported on success            |
      | no error annotation                     |
      | a log kept only on success              |

  Scenario: the steps the metric reads are steps of the gate
    The definition of the metric names the step that refuses a dispatch and the steps that repeat a verdict.
    Then every step the metric names is in the workflows of the gate

  Scenario Outline: the guard lets through <command>
    Then the guard of the runs lets through "<command>"

    Examples:
      | command                                           |
      | gh run view 42                                    |
      | gh run view 42 --log-failed --job 7               |
      | gh run view 42 --log --attempt 2                  |
      | gh run view 42 --verbose --exit-status            |
      | gh run view 42 --json jobs,conclusion             |

  Scenario Outline: the guard refuses <command>
    Then the guard of the runs refuses "<command>"

    Examples:
      | command                                      |
      | gh run view                                  |
      | gh run view 0                                |
      | gh run view 42 --web                         |
      | gh run view 42 --repo other/repository       |
      | gh run view 42 -R other/repository           |
      | gh run view 42 --json jobs --jq env          |
      | gh run view 42 --json jobs --template x      |
      | gh run view 42 --log > steps/x               |
      | gh run view 42; cat /proc/self/environ       |
      | gh run view 42 && gh auth token              |
      | gh run view 42 \| sh                         |
      | gh run view $(gh auth token)                 |
      | gh run view 42 --job `id`                    |
      | gh run view 42 &                             |
      | gh run view 42\ngh auth token                |
      | gh run view 42\n                             |
      | gh  run view 42                              |
      | gh run rerun 42                              |
      | gh auth token                                |
      | cat /proc/self/environ                       |
      | GH_REPO=o/r gh run view 42                   |

  Scenario Outline: the guard refuses a call it cannot read: <call>
    Then the guard of the runs refuses the call <call>

    Examples:
      | call                                                                   |
      | not JSON                                                               |
      | []                                                                     |
      | {"tool_name":"Bash"}                                                   |
      | {"tool_name":"Bash","tool_input":{"command":["gh run view 42"]}}       |
      | {"tool_name":"Monitor","tool_input":{"command":"gh run view 42"}}      |

  Scenario Outline: the revert of <situation> pushes one new branch whose tree is the one before the commit
    When the script reverts <situation>
    Then the branch of the breach holds one commit on main, which undoes that commit alone

    Examples:
      | situation                               |
      | the last commit                         |
      | a commit under a later one              |
      | the last commit, a second time          |

  Scenario Outline: the revert of <situation> stops with <refusal> and leaves the remote as it was
    When the script reverts <situation>
    Then it stops with "<refusal>" and the remote is unchanged

    Examples:
      | situation                                       | refusal                    |
      | a commit outside main                           | REVERT_NOT_ON_MAIN         |
      | a commit that is no full SHA                    | REVERT_COMMIT_INVALID      |
      | a merge                                         | REVERT_NOT_ONE_PARENT      |
      | the first commit                                | REVERT_NOT_ONE_PARENT      |
      | a commit that changes a workflow                | REVERT_CHANGES_A_WORKFLOW  |
      | a commit that moves a workflow away             | REVERT_CHANGES_A_WORKFLOW  |
      | a commit a later one rewrote                    | REVERT_NOT_APPLIED         |
      | a commit already reverted                       | REVERT_NOT_APPLIED         |
      | the last commit for a breach of 2 sigma         | REVERT_ENVIRONMENT_INVALID |
      | the last commit for a breach that is no name    | REVERT_ENVIRONMENT_INVALID |
      | the last commit without a token                 | REVERT_ENVIRONMENT_INVALID |
      | the last commit from another checkout           | REVERT_BASE_MOVED          |
      | the last commit onto a branch that exists       | REVERT_BRANCH_EXISTS       |
      | the last commit onto a remote that refuses      | REVERT_PUSH_FAILED         |
      | the last commit onto a remote that is gone      | REVERT_REMOTE_UNREAD       |
