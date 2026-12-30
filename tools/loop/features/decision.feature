Feature: the merge of an artifact into step/<name> decides the stage it triggers
  The founder: « je ne lance pas l'étape suivante, le commit trigger l'étape suivante », and « en local c'est pas
  suffisant, c'est sur le git que ça doit être fait » (docs/design/journal/336.md). On GitHub, the push of
  `step/<name>` asks the loop which stage the head triggers. A document is validated when the last first-parent commit
  that touched it is the merge of one pull request of this repository into the branch which brought its exact files
  onto the branch, every commit of the merge judged from the base the forge records for it, whatever the method,
  merged by a declared operator and approved by a declared developer on the exact head that was merged.
  No request for changes from a declared developer may remain open (journal §353).
  A revert is a pull request like any other. GitHub is the state: the newest head triggers the stage of the state of
  its chain until the pull request of output of that state exists, and never after. Every row is decided on the forge in memory and through the
  API of GitHub served on the loopback, from the same history.

  Rule: the validated documents trigger the next stage, once per state of the chain

    # expected because: journal §336, the intent alone triggers the specification, the intent and the specification
    # the Plan, the three the build; a revert triggers again the stage that wrote what it removed, and a document
    # restored needs another reviewed merge. A developer can approve a pull request pushed by an App.
    Scenario Outline: the chain <history> triggers <trigger>
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                                     | trigger                              |
        | merge intent                                                                | spec                                 |
        | merge intent, then evidence for a longer name                               | spec                                 |
        | merge intent, then merge spec                                               | plan                                 |
        | merge intent, then merge spec, then merge plan                              | build                                |
        | merge intent, then merge spec as a squash                                   | plan                                 |
        | merge intent, then merge spec as a rebase of one commit                     | plan                                 |
        | merge intent, then merge spec, then merge plan as a rebase of one commit    | build                                |
        | merge intent as a rebase of two commits                                     | spec                                 |
        | merge intent pushed by an App                                               | spec                                 |
        | merge intent, then merge spec, then revert spec pushed by an App            | spec                                 |
        | merge intent, then merge spec approved and commented on after             | plan                                 |
        | nothing                                                                     | nothing: LOOP_CHAIN_MISSING: intent  |
        | merge intent, then revert intent                                            | nothing: LOOP_CHAIN_MISSING: intent  |
        | merge intent, then merge spec, then revert spec                             | spec                                 |
        | merge intent, then merge spec, then merge plan, then revert plan            | plan                                 |
        | merge intent, then merge spec, then merge plan, then revert plan, then revert spec | spec                          |
        | merge intent, then merge spec, then revert spec, then merge spec            | plan                                 |
        | merge intent, then merge spec, then revert spec, then push spec             | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST |
        | merge intent, then main moves on                                            | spec                                 |

    # expected because: journal §336, a stage is triggered by the state of the chain, the commit that last changed one
    # of its documents, as long as its pull request of output does not exist: a commit after it that changes none of
    # its documents (an empty commit, a separate pass report, an unrelated commit, a workflow, the document of
    # another step, main merged in) triggers that stage again while the output is missing, never once it exists, open
    # or merged; a pull request from another repository is not the output of a stage
    Scenario Outline: the loop does not trigger again: <history>
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                                          | trigger                             |
        | merge intent, then open the pull request of spec                                 | nothing: LOOP_OUTPUT_EXISTS: spec   |
        | merge intent, then open the pull request of spec, then an empty commit           | nothing: LOOP_OUTPUT_EXISTS: spec   |
        | merge intent, then open the pull request of spec, then a separate pass report | nothing: LOOP_OUTPUT_EXISTS: spec |
        | merge intent, then open the pull request of spec, then an unrelated commit       | nothing: LOOP_OUTPUT_EXISTS: spec   |
        | merge intent, then an unrelated commit                                           | spec                                |
        | merge intent, then a workflow pushed on the branch                               | spec                                |
        | merge intent, then merge a pull request of another step                          | spec                                |
        | merge intent, then main moves on, then main merged into the branch               | spec                                |
        | merge intent, then merge spec, then an empty commit                              | plan                                |
        | merge intent, then merge spec, then merge plan, then open the pull request of the build | nothing: LOOP_OUTPUT_EXISTS: build |
        | merge intent, then merge spec, then merge plan, then open the pull request of the build from a fork | build      |
        | merge intent, then open the pull request of spec from a fork                     | spec                                |
        | merge intent, then open the pull request of spec, then close it                  | spec                                |
        | merge intent, then open the pull request of spec among 3001 files                | spec                                |
        | merge intent, then open the pull request of spec with another file               | spec                                |
        | merge intent, then merge spec, then merge plan, then open a pull request into main from another branch | build |
        | merge intent, then merge spec, then force push the commit below the head         | nothing: LOOP_OUTPUT_EXISTS: spec   |

    # expected because: journal §499, a delivery started again finds the pull request it opened, open on the very commit
    # it delivers, and nothing else: one that a person closed or merged, or that holds another commit, stops it. The Build
    # gives no commit and keeps the rule of §336, where a closed pull request is no output
    Scenario Outline: a delivery started again is admitted beside its own pull request alone: <history>
      Given a step branch cut from main
      And the step branch then plays "merge intent, then merge spec, then merge plan, then <history>"
      Then the delivery of the <built> built commit finds "<found>", in memory and through the API of GitHub
      And the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                                               | built | found                              | trigger                            |
        | open the pull request of the build                                                    | first | build                              | nothing: LOOP_OUTPUT_EXISTS: build |
        | open the pull request of the build, then push on it                                   | first | nothing: LOOP_OUTPUT_EXISTS: build | nothing: LOOP_OUTPUT_EXISTS: build |
        | open the pull request of the build, then merge it                                     | first | nothing: LOOP_OUTPUT_EXISTS: build | nothing: LOOP_OUTPUT_EXISTS: build |
        | open the pull request of the build, then close it                                     | first | nothing: LOOP_OUTPUT_EXISTS: build | build                              |
        | open the pull request of the build, then open the pull request of the build           | first | nothing: LOOP_OUTPUT_EXISTS: build | nothing: LOOP_OUTPUT_EXISTS: build |
        | open the pull request of the build, then open the pull request of the build           | last  | nothing: LOOP_OUTPUT_EXISTS: build | nothing: LOOP_OUTPUT_EXISTS: build |
        | open the pull request of the build, then close it, then open the pull request of the build | last | build                          | nothing: LOOP_OUTPUT_EXISTS: build |
        | open the pull request of the build from a fork, then close it                         | first | build                              | build                              |

    # expected because: second review of journal §336, the stage starts from the state of the chain, never from the
    # head: a workflow pushed on the branch after the merge of the intent triggers the specification at that merge,
    # which the check, the summary and the output of the command name, so that the stage never reads the workflow
    Scenario: a workflow pushed after the merge of the intent triggers the specification at that merge
      Given a step branch cut from main
      And the step branch then plays "merge intent, then a workflow pushed on the branch"
      Then the loop triggers "spec" at the merge of the intent, never at the head, in memory and through the API of GitHub

  Rule: a single first-parent change brings in or removes all three Spec files (§357)

    # expected because: journal §357, a merge or squash introduces a single change measured from the recorded
    # previous tip. A rebase must do the same, and a pending proposal must cover exactly the same three paths.
    Scenario Outline: the specification package in <history>
      Given a step branch cut from main
      And the step branch then plays "merge intent, then <history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                            | trigger                                                       |
        | merge spec squashing two commits                                   | plan                                                          |
        | merge spec in reverse order                                        | plan                                                          |
        | merge spec as a rebase of two commits                              | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MULTIPLE_COMMITS     |
        | merge spec split across two commits                                | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MULTIPLE_COMMITS     |
        | merge spec with only the page                                      | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: INCOMPLETE_PACKAGE   |
        | merge spec with only the receipt                                   | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: INCOMPLETE_PACKAGE   |
        | merge spec without the receipt                                     | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: INCOMPLETE_PACKAGE   |
        | merge spec without the Define                                      | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: INCOMPLETE_PACKAGE   |
        | merge spec, then merge spec with only the receipt                  | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: OTHER_FILES          |
        | merge spec, then merge spec with a foreign receipt                 | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: OTHER_FILES          |
        | merge spec, then replace the receipt                               | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST   |
        | merge spec, then replace the Define                                | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST   |
        | merge spec, then a folded Define                                   | nothing: LOOP_PATH_FOLDED: steps/_review/demo/DEFINE.json              |
        | merge spec, then a folded receipt                                  | nothing: LOOP_PATH_FOLDED: steps/_review/demo/Define-Review.json       |
        | merge spec, then revert spec with only the page                    | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: INCOMPLETE_PACKAGE   |
        | merge spec, then revert spec with only the receipt                 | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: INCOMPLETE_PACKAGE   |
        | merge spec, then revert spec split across two commits              | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MULTIPLE_COMMITS     |
        | merge spec, then revert spec squashing two commits                 | spec                                                          |
        | merge spec, then revert spec as a rebase of one commit             | spec                                                          |
        | merge spec, then revert spec, then an unrelated commit             | spec                                                          |
        | merge spec, then revert spec, then open the pull request of spec   | nothing: LOOP_OUTPUT_EXISTS: spec                              |
        | open the pull request of spec in reverse order                     | nothing: LOOP_OUTPUT_EXISTS: spec                              |
        | open the pull request of spec with only the page                   | spec                                                          |
        | open the pull request of spec with a foreign receipt               | spec                                                          |
        | open the pull request of spec without the Define                   | spec                                                          |
        | open the pull request of spec without the receipt                  | spec                                                          |

  Rule: one reviewed merge brings in or removes all three Plan files (§364)

    # expected because: §362 publishes the exact launcher policy and the reviewed proposal alongside the
    # developer's page. A changed companion, a partial revert or a stale approval invalidates the package.
    Scenario Outline: the Plan package in <history>
      Given a step branch cut from main
      And the step branch then plays "merge intent, then merge spec, then <history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                            | trigger                                                       |
        | merge plan squashing two commits                                   | build                                                          |
        | merge plan in reverse order                                        | build                                                          |
        | merge plan as a rebase of two commits                              | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: MULTIPLE_COMMITS     |
        | merge plan split across two commits                                | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: MULTIPLE_COMMITS     |
        | merge plan with only the page                                      | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan with only the receipt                                   | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan with only the policy                                    | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan without the receipt                                     | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan without the policy                                      | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan without the page                                        | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan with a workflow                                         | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: OTHER_FILES          |
        | merge plan approved on an earlier commit                           | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: APPROVAL_STALE       |
        | merge plan with the approval withdrawn                             | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: CHANGES_REQUESTED    |
        | merge plan by an undeclared account                                | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: MERGED_BY_UNDECLARED |
        | merge plan, then merge plan with only the receipt                  | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: OTHER_FILES          |
        | merge plan, then merge plan with only the policy                   | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: OTHER_FILES          |
        | merge plan, then replace the Plan receipt                          | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: NOT_A_PULL_REQUEST   |
        | merge plan, then replace the policy                                | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: NOT_A_PULL_REQUEST   |
        | merge plan, then a folded Plan receipt                             | nothing: LOOP_PATH_FOLDED: steps/_review/demo/Reviewed-Plan.json |
        | merge plan, then a folded policy                                   | nothing: LOOP_PATH_FOLDED: steps/_review/demo/POLICY.json        |
        | merge plan, then revert plan without the page                      | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan, then revert plan with only the page                    | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan, then revert plan with only the policy                  | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan, then revert plan with only the receipt                 | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: INCOMPLETE_PACKAGE   |
        | merge plan, then revert plan split across two commits              | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: MULTIPLE_COMMITS     |
        | merge plan, then revert plan approved on an earlier commit         | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: APPROVAL_STALE       |
        | merge plan, then revert plan squashing two commits                 | plan                                                           |
        | merge plan, then revert plan, then an unrelated commit             | plan                                                           |
        | merge plan, then revert plan, then open the pull request of plan   | nothing: LOOP_OUTPUT_EXISTS: plan                              |
        | merge plan, then revert plan, then merge plan                      | build                                                          |
        | merge plan, then revert plan, then push plan                       | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: NOT_A_PULL_REQUEST   |
        | open the pull request of plan in reverse order                     | nothing: LOOP_OUTPUT_EXISTS: plan                              |
        | open the pull request of plan with only the page                   | plan                                                           |
        | open the pull request of plan with a foreign receipt               | plan                                                           |
        | open the pull request of plan without the policy                   | plan                                                           |
        | open the pull request of plan without the receipt                  | plan                                                           |
        | open the pull request of plan with a workflow                      | plan                                                           |

  Rule: a document whose last change is not a validated merge stops the chain, named

    # expected because: journal §336 (STRIDE), each threat of the tranche refused by the reason that names it: a merge
    # by an account the target does not declare (the resolver among them), a pull request that brings another file or
    # a workflow, by any commit of a rebase too, a merge the forge has not recorded at this read, one it records twice
    # or as a push, which is no merge, or records on another base, a merge
    # of a pull request into another branch, from a fork, or that two pull requests claim, an approval on an earlier
    # commit, one withdrawn by a request for changes of the same or of another operator, one whose request for changes
    # was dismissed, or none. This includes the intent and every revert, whoever pushed the branch (§353).
    Scenario Outline: <history> stops the chain
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                         | trigger                                                          |
        | merge intent without approval                                 | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NO_APPROVAL |
        | merge intent pushed by an App without approval                | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NO_APPROVAL |
        | merge intent approved on an earlier commit                    | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: APPROVAL_STALE |
        | merge intent approved by an undeclared account only           | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NO_APPROVAL |
        | merge intent with the approval withdrawn                      | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: CHANGES_REQUESTED |
        | merge intent, then revert intent without approval             | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NO_APPROVAL |
        | merge intent, then merge spec, then revert spec without approval | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NO_APPROVAL |
        | merge intent, then merge spec, then revert spec approved on an earlier commit | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: APPROVAL_STALE |
        | merge intent, then merge spec, then merge plan, then revert plan without approval | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: NO_APPROVAL |
        | merge intent, then merge spec, then merge plan, then revert plan with the approval withdrawn | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: CHANGES_REQUESTED |
        | merge intent by the resolver                                    | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: MERGED_BY_UNDECLARED |
        | merge intent, then merge spec by the resolver                   | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGED_BY_UNDECLARED   |
        | merge intent, then merge spec by an undeclared account          | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGED_BY_UNDECLARED   |
        | merge intent, then merge spec with another file                 | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: OTHER_FILES            |
        | merge intent, then merge spec with a workflow                   | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: OTHER_FILES            |
        | merge intent as a rebase starting with only a workflow | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: OTHER_FILES |
        | merge intent, then merge spec, then the merge is missing from the pull list | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGE_PULL_NOT_VISIBLE |
        | merge intent, then the merge is missing from the pull list | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: MERGE_PULL_NOT_VISIBLE |
        | merge intent as a rebase whose first commit adds a workflow     | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: OTHER_FILES          |
        | merge intent, then merge spec as a rebase whose first commit adds a workflow | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MULTIPLE_COMMITS |
        | merge intent, then merge spec as a rebase whose last commit adds a workflow | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MULTIPLE_COMMITS |
        | merge intent whose merge the forge does not record              | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: MERGE_UNRECORDED_AT_READ |
        | merge intent, then merge spec whose merge the forge records on another base | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGE_BASE_LOST |
        | merge intent whose merge the forge records twice                | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NOT_RECORDED_AS_MERGE |
        | merge intent whose merge commit the forge records as a push     | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NOT_RECORDED_AS_MERGE |
        | merge intent, then merge spec into another branch               | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST     |
        | merge intent, then merge spec from a fork                       | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: FORK                   |
        | merge intent, then merge spec from a deleted fork               | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: FORK                   |
        | merge intent, then merge spec approved on an earlier commit     | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: APPROVAL_STALE         |
        | merge intent, then merge spec without approval                  | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NO_APPROVAL            |
        | merge intent, then merge spec with the approval withdrawn       | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: CHANGES_REQUESTED      |
        | merge intent, then merge spec approved by one operator, with changes requested by another | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: CHANGES_REQUESTED |
        | merge intent, then merge spec approved and its later request for changes dismissed | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NO_APPROVAL |
        | merge intent, then merge spec approved by an undeclared account only | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NO_APPROVAL       |
        | merge intent, then merge spec, then a second pull request claims the merge of the head | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST |
        | merge intent, then merge spec, then merge plan without approval | nothing: LOOP_DOCUMENT_UNVALIDATED: plan: NO_APPROVAL            |
        | push intent                                                     | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: NOT_A_PULL_REQUEST   |
        | merge intent, then push spec                                    | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST     |
        | merge intent, then merge spec, then revert spec by the resolver | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGED_BY_UNDECLARED   |

    # expected because: journal §336, the documents held are the first ones of the order, each changed after the one
    # before it: a Plan without its specification, or an intent changed after the specification, triggers nothing
    Scenario Outline: an incoherent chain, <history>, triggers nothing
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                         | trigger                   |
        | merge intent, then merge spec, then merge plan, then revert spec | nothing: LOOP_ORDER: plan |
        | merge intent, then merge spec, then merge intent                | nothing: LOOP_ORDER: spec |
        | merge spec                                                      | nothing: LOOP_ORDER: spec |

    # expected because: journal §336, a path of the tree that folds onto the folder of the step or onto
    # one of its documents, in case or in Unicode, without being it, stops the chain
    Scenario Outline: a folded path, <history>, stops the chain
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                 | trigger                                         |
        | existing Step evidence | nothing: LOOP_STEP_OCCUPIED |
        | a blocked Step path | nothing: LOOP_STEP_OCCUPIED |
        | a legacy intent | nothing: LOOP_STEP_OCCUPIED |
        | a folded execution path | nothing: LOOP_PATH_FOLDED: Steps/demo/record.json |
        | a report in a folded folder | nothing: LOOP_PATH_FOLDED: Steps/_review/demo/report.md |
        | a folded ancestor | nothing: LOOP_PATH_FOLDED: Steps |
        | a long s in the folder | nothing: LOOP_PATH_FOLDED: ſteps/_review/demo/report.md |
        | merge a folded intent   | nothing: LOOP_PATH_FOLDED: steps/_review/demo/Intent.md |
        | merge a folded folder   | nothing: LOOP_PATH_FOLDED: Steps/_review/demo/intent.md |

    # expected because: §336 records both forms of sharp s and the long s on case-insensitive APFS
    Scenario Outline: Unicode spelling <path> collides with the ASCII step
      Then the path "<path>" collides with the anchor "<anchor>"

      Examples:
        | path                      | anchor         |
        | steps/_review/groẞ/intent.md      | steps/_review/gross    |
        | steps/_review/groß/plan.md        | steps/_review/gross    |
        | ſteps/_review/demo                | steps/_review/demo     |

  Rule: what the forge gives in parts is read whole, and a branch that does not descend from main triggers nothing

    # expected because: journal §492, a tree or a list of files the API cuts is read to its end by another way: the
    # decision is the one of the whole history, and a document past the cut is seen
    Scenario Outline: a history the forge gives in parts, <history>, is decided whole
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                        | trigger                                                  |
        | merge intent, then the forge cuts every tree after 2 entries   | spec                                                     |
        | merge intent, then a push of 3001 files                        | spec                                                     |
        | merge intent among 3001 files                                  | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: OTHER_FILES  |

    # expected because: journal §336, the branch descends from main by its first parent: a branch cut from a history
    # main does not share, merged with main or not, is refused; a document the branch holds from main is never its own
    Scenario: a branch cut from a history main does not share triggers nothing
      Given a step branch cut from a history main does not share
      Then the loop triggers "nothing: LOOP_BRANCH_UNRELATED", in memory and through the API of GitHub

    Scenario: a branch cut from a history main does not share, which merged main, triggers nothing
      Given a step branch cut from a history main does not share, which then merges main
      Then the loop triggers "nothing: LOOP_BRANCH_UNRELATED", in memory and through the API of GitHub

    Scenario: a branch cut from main that merged main since still descends from it
      Given a step branch cut from main
      And the step branch then plays "main moves on, then main merged into the branch, then merge intent"
      Then the loop triggers "spec", in memory and through the API of GitHub

    Scenario: a destination the forge no longer holds triggers nothing
      Given a step branch cut from main
      And the step branch then plays "merge intent, then main is deleted"
      Then the loop triggers "nothing: LOOP_DESTINATION_MISSING", in memory and through the API of GitHub

    Scenario: a document the branch holds from main is refused
      Given a step branch cut from main once it holds the intent
      Then the loop triggers "nothing: LOOP_DOCUMENT_UNVALIDATED: intent: FROM_DESTINATION", in memory and through the API of GitHub

    # expected because: journal §336, a head the branch no longer points at is decided by the run of the newer push
    Scenario: a head the branch has passed triggers nothing
      Given a step branch cut from main
      And the step branch then plays "merge intent, then merge spec"
      When the loop decides on the commit below the head
      Then the loop triggers "nothing: LOOP_HEAD_SUPERSEDED", in memory and through the API of GitHub

    # expected because: journal §336 (review of #336), « le commit trigger l'étape suivante »: the operator merges the
    # intent, an unrelated commit lands before its decision runs; the run of the merge finds its head passed, and the
    # run of the unrelated commit still triggers the stage of the merge, from the state of the merge
    Scenario: a merge whose run a later push overtakes still triggers its stage
      Given a step branch cut from main
      And the step branch then plays "merge intent, then an unrelated commit"
      When the loop decides on the commit below the head
      Then the loop triggers "nothing: LOOP_HEAD_SUPERSEDED", in memory and through the API of GitHub
      When the loop decides on the head
      Then the loop triggers "spec", in memory and through the API of GitHub
