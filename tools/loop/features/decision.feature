Feature: the merge of an artifact into step/<name> decides the stage it triggers
  The founder: « je ne lance pas l'étape suivante, le commit trigger l'étape suivante », and « en local c'est pas
  suffisant, c'est sur le git que ça doit être fait » (docs/design/journal/336.md). On GitHub, the push of
  `step/<name>` asks the loop which stage the head triggers. A document is validated when the last first-parent commit
  that changed its path is the merge of one pull request of this repository into the branch, changing that file alone,
  merged by a declared operator, and, for the specification and the Plan, approved by an operator on the head it
  merged. A revert is a pull request like any other. GitHub is the state: a stage whose pull request of output exists
  for the same state of the chain is not triggered again. Every row is decided on the forge in memory and through the
  API of GitHub served on the loopback, from the same history.

  Rule: the validated documents trigger the next stage, once per state of the chain

    # expected because: journal §336, the intent alone triggers the specification, the intent and the specification
    # the Plan, the three the build; a revert triggers again the stage that wrote what it removed, and a document
    # restored counts only when an operator merges it again; nothing validated triggers nothing
    Scenario Outline: the chain <history> triggers <trigger>
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                                     | trigger                              |
        | merge intent                                                                | spec                                 |
        | merge intent, then merge spec                                               | plan                                 |
        | merge intent, then merge spec, then merge plan                              | build                                |
        | merge intent without approval                                               | spec                                 |
        | merge intent, then merge spec as a squash                                   | plan                                 |
        | merge intent, then merge spec approved and commented on after             | plan                                 |
        | nothing                                                                     | nothing: LOOP_CHAIN_MISSING: intent  |
        | merge intent, then revert intent                                            | nothing: LOOP_CHAIN_MISSING: intent  |
        | merge intent, then merge spec, then revert spec                             | spec                                 |
        | merge intent, then merge spec, then merge plan, then revert plan            | plan                                 |
        | merge intent, then merge spec, then merge plan, then revert plan, then revert spec | spec                          |
        | merge intent, then merge spec, then revert spec, then merge spec            | plan                                 |
        | merge intent, then merge spec, then revert spec, then push spec             | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST |
        | merge intent, then main moves on                                            | spec                                 |
        | merge intent, then merge spec, then revert spec without approval            | spec                                 |

    # expected because: journal §336, a stage is triggered by the commit that last changed the chain, once: a commit
    # that changes none of its documents (an empty commit, a pass report under the folder, an unrelated commit, a
    # workflow, the document of another step, main merged in) triggers nothing, and neither does a state whose pull
    # request of output exists, open or merged; a pull request from another repository is not the output of a stage
    Scenario Outline: the loop does not trigger again: <history>
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                                          | trigger                             |
        | merge intent, then open the pull request of spec                                 | nothing: LOOP_OUTPUT_EXISTS: spec   |
        | merge intent, then open the pull request of spec, then an empty commit           | nothing: LOOP_CHAIN_UNCHANGED       |
        | merge intent, then open the pull request of spec, then a pass report under the folder | nothing: LOOP_CHAIN_UNCHANGED  |
        | merge intent, then open the pull request of spec, then an unrelated commit       | nothing: LOOP_CHAIN_UNCHANGED       |
        | merge intent, then an unrelated commit                                           | nothing: LOOP_CHAIN_UNCHANGED       |
        | merge intent, then a workflow pushed on the branch                               | nothing: LOOP_CHAIN_UNCHANGED       |
        | merge intent, then merge a pull request of another step                          | nothing: LOOP_CHAIN_UNCHANGED       |
        | merge intent, then main moves on, then main merged into the branch               | nothing: LOOP_CHAIN_UNCHANGED       |
        | merge intent, then merge spec, then merge plan, then open the pull request of the build | nothing: LOOP_OUTPUT_EXISTS: build |
        | merge intent, then merge spec, then merge plan, then open the pull request of the build from a fork | build      |
        | merge intent, then open the pull request of spec from a fork                     | spec                                |
        | merge intent, then open the pull request of spec, then close it                  | spec                                |
        | merge intent, then open the pull request of spec, then cut its files             | spec                                |
        | merge intent, then open the pull request of spec with another file               | spec                                |
        | merge intent, then merge spec, then merge plan, then open a pull request into main from another branch | build |
        | merge intent, then merge spec, then force push the commit below the head         | nothing: LOOP_OUTPUT_EXISTS: spec   |

  Rule: a document whose last change is not a validated merge stops the chain, named

    # expected because: journal §336 (STRIDE), each threat of the tranche refused by the reason that names it: a merge
    # by an account the target does not declare (the resolver among them), a pull request that changes another file or
    # a workflow, a merge of a pull request into another branch, from a fork, or that two pull requests claim, an approval on an earlier commit, a withdrawn one
    # or none, a document pushed without a pull request, a revert merged by an undeclared account
    Scenario Outline: <history> stops the chain
      Given a step branch cut from main
      And the step branch then plays "<history>"
      Then the loop triggers "<trigger>", in memory and through the API of GitHub

      Examples:
        | history                                                         | trigger                                                          |
        | merge intent by the resolver                                    | nothing: LOOP_DOCUMENT_UNVALIDATED: intent: MERGED_BY_UNDECLARED |
        | merge intent, then merge spec by the resolver                   | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGED_BY_UNDECLARED   |
        | merge intent, then merge spec by an undeclared account          | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: MERGED_BY_UNDECLARED   |
        | merge intent, then merge spec with another file                 | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: OTHER_FILES            |
        | merge intent, then merge spec with a workflow                   | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: OTHER_FILES            |
        | merge intent, then merge spec into another branch               | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NOT_A_PULL_REQUEST     |
        | merge intent, then merge spec from a fork                       | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: FORK                   |
        | merge intent, then merge spec from a deleted fork               | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: FORK                   |
        | merge intent, then merge spec approved on an earlier commit     | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: APPROVAL_STALE         |
        | merge intent, then merge spec without approval                  | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NO_APPROVAL            |
        | merge intent, then merge spec with the approval withdrawn       | nothing: LOOP_DOCUMENT_UNVALIDATED: spec: NO_APPROVAL            |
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
        | merge a folded intent   | nothing: LOOP_PATH_FOLDED: steps/demo/Intent.md |
        | merge a folded folder   | nothing: LOOP_PATH_FOLDED: Steps/demo/intent.md |

  Rule: what the forge cannot give whole, and a branch that does not descend from main, trigger nothing

    # expected because: journal §336, a tree or a list of files the API cuts is never read as complete
    Scenario: a tree the forge cuts triggers nothing
      Given a step branch cut from main
      And the step branch then plays "merge intent, then the forge truncates the tree of the head"
      Then the loop triggers "nothing: LOOP_TREE_TRUNCATED", in memory and through the API of GitHub

    # expected because: journal §336, a list of the files of a commit the API cuts names the commit
    Scenario: a commit whose files the forge cuts triggers nothing
      Given a step branch cut from main
      And the step branch then plays "merge intent, then the forge truncates the files of the head"
      Then the loop triggers a refusal of the truncated head, in memory and through the API of GitHub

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
