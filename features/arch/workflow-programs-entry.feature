Feature: The programs of the merge chain, started as pipeline-after-merge.yml starts them
  A job of the chain checks out a few paths of the commit GitHub serves the workflow from, sets up the Node of `.nvmrc`
  and runs its one command: no install, no loader, no node_modules (docs/design/journal/407.md). These scenarios copy
  those paths alone, as the workflow lists them, into an empty directory that no node_modules is above, and start the
  command the workflow names with the Node of this suite. A child process kills no mutant: the decisions are judged in
  process by tools/workflow-programs/features.

  Scenario Outline: the command of the job <job> <does>
    Given a directory that holds only what the jobs of the merge chain check out
    When the command of the job "<job>" runs there on the event '<event>' with the variables '<variables>'
    Then it ends with <code>, printing "<stdout>" and "<stderr>"
    And it wrote the outputs "<outputs>"

    Examples:
      | job          | does                                                      | event                              | variables                                                                                                                                                                               | code | stdout                                                                               | stderr                                           | outputs        |
      | resolve      | fails without the event of the step                       | {}                                 | (none)                                                                                                                                                                                  | 1    | (none)                                                                               | post-merge: the step sets no GITHUB_EVENT_PATH\n | (none)         |
      | resolve      | fails on an event of another repository, before any call  | {"repository":{"full_name":"x/r"}} | GITHUB_EVENT_PATH=<dir>/event.json GITHUB_REPOSITORY=o/r GITHUB_RUN_ATTEMPT=1 GH_TOKEN=t                                                                                                | 1    | (none)                                                                               | post-merge: event repository differs\n           | (none)         |
      | verdict      | fails without the token of the App                        | {}                                 | GITHUB_REPOSITORY=o/r GH_TOKEN=t                                                                                                                                                        | 1    | (none)                                                                               | verdict: CHECKS_TOKEN is required\n              | (none)         |
      | merge        | fails without the gate that the resolver was given        | {}                                 | GITHUB_REPOSITORY=o/r GITHUB_RUN_ATTEMPT=1 GH_TOKEN=t DECISION=approve PR_NUMBERS=7 HEAD_SHA=1111111111111111111111111111111111111111 REVIEW=12/1                                       | 1    | (none)                                                                               | merge: the step sets no GATE\n                   | (none)         |
      | test         | fails on a merge that has no commit, before any call      | {}                                 | GITHUB_OUTPUT=<dir>/output GITHUB_REPOSITORY=o/r GH_TOKEN=t TESTED_SHAS=main                                                                                                            | 1    | (none)                                                                               | test: invalid merge commits\n                    | settled=true\n |
      | close-issues | fails on a pull request without a number, before any call | {}                                 | GITHUB_OUTPUT=<dir>/output GITHUB_REPOSITORY=o/r GH_TOKEN=t PR_NUMBERS=x                                                                                                                | 1    | (none)                                                                               | close-issues: invalid PR numbers\n               | settled=true\n |
      | decide-again | starts nothing when each job said what it came to         | {"workflow_run":{"id":50}}         | GITHUB_EVENT_PATH=<dir>/event.json GITHUB_OUTPUT=<dir>/output GITHUB_REPOSITORY=o/r GITHUB_RUN_ATTEMPT=1 GH_TOKEN=t NEEDS={"resolve":{"result":"failure","outputs":{"settled":"true"}}} | 0    | ::notice title=Decide again::no new run: each job of this one said what it came to\n | (none)                                           | (none)         |
      | decide-again | fails without the jobs of its run                         | {"workflow_run":{"id":50}}         | GITHUB_EVENT_PATH=<dir>/event.json GITHUB_OUTPUT=<dir>/output GITHUB_REPOSITORY=o/r GITHUB_RUN_ATTEMPT=1 GH_TOKEN=t                                                                     | 1    | (none)                                                                               | decide-again: the step sets no NEEDS\n           | settled=true\n |

  Scenario: a command that names no program of the chain is refused before any read
    Given a directory that holds only what the jobs of the merge chain check out
    When the command of the job "resolve", its operand replaced by "release", runs there
    Then it ends with 2, printing "(none)" and "workflow-programs: USAGE resolve | verdict | merge | test | close | again\n"

  Scenario: the three commands, one after the other, decide on a pull request, post its check and merge it
    Given a directory that holds only what the jobs of the merge chain check out
    And a GitHub where the pull request 7 is approved by its review and its owner, and judged green by its gate
    When the commands of the jobs run there in turn, each with the outputs of the job before it
    Then each ends with 0, and the merge of #7 is to be tested
    And the writes GitHub was asked for, with the token of each, are:
      | app-token | POST | /repos/o/r/check-runs    | success                                  |
      | job-token | PUT  | /repos/o/r/pulls/7/merge | 1111111111111111111111111111111111111111 |
    And gh was asked to verify the receipts of the runs:
      | review-verdict/v1 | 12 |
      | gate-receipt/v3   | 50 |
      | gate-receipt/v3   | 50 |

  Scenario: the three commands merge the second pull request of a commit when a person holds the first
    Each pull request rests on the gate of its own branch: run 50 is that of the first, run 60 that of the second.
    Given a directory that holds only what the jobs of the merge chain check out
    And a GitHub with two open pull requests, the first held by a person
    When the commands of the jobs run there in turn, each with the outputs of the job before it
    Then each ends with 0, and the merge of #8 is to be tested
    And the writes GitHub was asked for, with the token of each, are:
      | app-token | POST | /repos/o/r/check-runs    | success                                  |
      | job-token | PUT  | /repos/o/r/pulls/8/merge | 1111111111111111111111111111111111111111 |
    And gh was asked to verify the receipts of the runs:
      | review-verdict/v1 | 12 |
      | gate-receipt/v3   | 50 |
      | gate-receipt/v3   | 60 |
      | gate-receipt/v3   | 60 |

  Scenario: the three commands hand on what a lost run merged, and merge the other pull request of the commit
    Given a directory that holds only what the jobs of the merge chain check out
    And a GitHub with a merge of a run before this one, beside an open pull request
    When the commands of the jobs run there in turn, each with the outputs of the job before it
    Then each ends with 0, and the merge of #8 is to be tested
    And the resolver wrote first "merged_numbers=7\nuntested_shas=3333333333333333333333333333333333333333\n"
    And the writes GitHub was asked for, with the token of each, are:
      | app-token | POST | /repos/o/r/check-runs    | success                                  |
      | job-token | PUT  | /repos/o/r/pulls/8/merge | 1111111111111111111111111111111111111111 |

  Scenario: every held merge the sources of the programs can raise is played by a scenario of the programs
    Then each text "merge held: …" of tools/workflow-programs/src is written in tools/workflow-programs/features/programs.feature

  Scenario: every workflow file the programs name is a file of this repository
    A look-up of a file that does not exist answers 404 on the one path that reads it.
    Then each workflow file tools/workflow-programs/src names is a file of .github/workflows

  Scenario: a comment of a review, the security review's or anyone's, is never read as a verdict
    The verdict is the step of a review run of the default branch's file. That the chain asks for no comment while
    GitHub holds some is played in features/descriptive/bot-guard.feature; here, that no source names one but the program
    that closes the issues once the merge is made, and that no other program is given what it reads.
    Then no source of tools/workflow-programs/src names a verdict line, one alone reads the reviews people give, and the program of the issues alone their comments
