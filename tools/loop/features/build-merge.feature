Feature: the merge of the pull request of a Build is the agreement of the operator on the change
  `loop merged-build` is the one command of the job `decide` of upstream-branch.yml (docs/design/journal/506.md), on a
  push of the default branch of a target. It judges the merge from what the forge records, with the description the
  target had before it. Exit 0: the outputs name the Build, or there is none and the summary says why; 2: nothing read
  of the forge; 3: the forge could not be read, or does not show the merge yet. The history plays through the API of
  GitHub served on the loopback, and on the forge in memory.

  Rule: a Build merged and approved by a declared operator is named

    Scenario Outline: the pull request of the Build is merged <how>
      Given the default branch of a target, and the Build of "demo" merged into it <how>
      When the job judges the push
      Then the outputs name the step "demo", the commits around the merge and its pull request
      And the summary says "the merged Build of demo"

      Examples:
        | how                             |
        | as a squash                     |
        | as a merge of two parents       |
        | as a rebase of two commits      |
        | approved and commented on after |

  Rule: any other push proposes nothing, and is no failure

    Scenario Outline: the push is <push>
      Given the default branch of a target, and <push>
      When the job judges the push
      Then the job proposes nothing: "<reason>"

      Examples:
        | push                                                              | reason                |
        | a commit pushed on it                                             | NOT_A_MERGE           |
        | the Build of "demo" merged into it, recorded as a push            | NOT_A_MERGE           |
        | the Build of "demo" merged into it, recorded twice                | NOT_A_MERGE           |
        | the pull request of "feature/demo" merged into it                 | NOT_A_BUILD           |
        | the pull request of "step/demo" merged into it                    | NOT_A_BUILD           |
        | the pull request of "xdeliver/demo" merged into it                | NOT_A_BUILD           |
        | the pull request of "deliver/../main" merged into it              | NOT_A_BUILD           |
        | the pull request of "deliver/" merged into it                     | NOT_A_BUILD           |
        | the Build of "demo" merged into it from a fork                    | FORK                  |
        | the Build of "demo" merged into it from a deleted fork            | FORK                  |
        | the Build of "demo" merged into it by an undeclared account       | MERGED_BY_UNDECLARED  |
        | the Build of "demo" merged into it without approval               | NO_APPROVAL           |
        | the Build of "demo" merged into it approved on an earlier commit  | APPROVAL_STALE        |
        | the Build of "demo" merged into it with the approval withdrawn    | CHANGES_REQUESTED     |
        | the Build of "demo" merged into it, which two pull requests claim | SEVERAL_PULL_REQUESTS |

    Scenario Outline: the target <state>
      Given the default branch of a target, and the Build of "demo" merged into it as a squash
      And before the merge the target <state>
      When the job judges the push
      Then the job proposes nothing: "<reason>"

      Examples:
        | state                                 | reason                  |
        | had no description                    | NO_TARGET               |
        | had "upstream" absent                 | NO_UPSTREAM             |
        | had "operators" absent                | OPERATORS_UNDECLARED    |
        | had "destination" at "other"          | NOT_THE_DESTINATION     |
        | had "repository" at "someone/project" | TARGET_OTHER_REPOSITORY |

    Scenario: the merge that brings a description is not judged by it
      Given the default branch of a target, and the Build of "demo" merged into it as a squash
      And before the merge the target had no description, and after it the regular one
      When the job judges the push
      Then the job proposes nothing: "NO_TARGET"

  Rule: what cannot be judged fails the job, which is played again

    Scenario Outline: <case>
      Given the default branch of a target, and <push>
      When the job judges the push
      Then the job fails with code 3 and "<refusal>", and no output

      Examples:
        | case                                  | push                                                               | refusal                      |
        | the forge has not recorded the push   | the Build of "demo" merged into it, not recorded                   | LOOP_PUSH_UNRECORDED_AT_READ |
        | the forge does not show the merge yet | the Build of "demo" merged into it, missing from the pull requests | LOOP_MERGE_PULL_NOT_VISIBLE  |

    Scenario: the description before the merge is refused by its schema
      Given the default branch of a target, and the Build of "demo" merged into it as a squash
      And before the merge the target had "requires" at "none"
      When the job judges the push
      Then the job fails with code 3 and "LOOP_TARGET_INVALID: ", and no output

    Scenario Outline: the environment has <name> at "<value>"
      Given the default branch of a target, and the Build of "demo" merged into it as a squash
      And the job runs with "<name>" at "<value>"
      When the job judges the push
      Then the job fails with code 2 and "LOOP_ENVIRONMENT_MISSING", and no output
      And nothing was asked of the forge

      Examples:
        | name              | value             |
        | GITHUB_EVENT_NAME | workflow_dispatch |
        | GITHUB_REF        | refs/tags/v1      |
        | GITHUB_REF        | x/refs/heads/main |
        | GITHUB_REF        |                   |
        | GITHUB_SHA        |                   |
        | GITHUB_REPOSITORY |                   |
        | GITHUB_TOKEN      |                   |
        | GITHUB_API_URL    |                   |

    Scenario: the environment has no reference
      Given the default branch of a target, and the Build of "demo" merged into it as a squash
      And the job runs without "GITHUB_REF"
      When the job judges the push
      Then the job fails with code 2 and "LOOP_ENVIRONMENT_MISSING", and no output

    Scenario: a job without a summary and without outputs still says what it found
      Given the default branch of a target, and the Build of "demo" merged into it as a squash
      And the job runs with "GITHUB_STEP_SUMMARY" at ""
      And the job runs with "GITHUB_OUTPUT" at ""
      When the job judges the push
      Then the output of the command names the step "demo", and nothing else was written
