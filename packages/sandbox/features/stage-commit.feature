Feature: the gates of the loop, each one commit of the host on the work branch, with its receipt
  Each stage of the playbook commits its artifact once a person accepts it (journal §333): the accepted intent as
  `steps/<series>/intent.md`, the accepted specification as `spec.md`, the approved Plan as `plan.md`, each in its own
  commit, written by the host on `step/<series>`, in that order. The author of a commit proves nothing: each gate has
  the receipt the host's issuer records in its authority directory, under the name of the commit, before the branch
  moves. `commitStage` writes one; `stageChain` reads the three back for the admission and the Step, each with its
  receipt. Both rules go through the port StageRepository (packages/sandbox/src/stage-commit.ts); every scenario runs on
  its in-memory adapter and on its git adapter, over a throwaway repository, with the receipts in memory (their own
  contract is stage-receipts.feature).

  Scenario Outline: the three gates are three commits of the host, in order, and the worktree stays clean (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    When the host commits the gate "intent" of the series "demo" with "Accept a Map.\n"
    Then the head of the stage repository adds only "steps/demo/intent.md" over its one parent
    And the head of the stage repository is the host's commit "Accept the intent of the step demo" for "Accept a Map.\n" of "intent.md"
    And the worktree of the stage repository is clean and holds "steps/demo/intent.md" as "Accept a Map.\n"
    When the host commits the gate "spec" of the series "demo" with "# Specification\n"
    Then the head of the stage repository is the host's commit "Accept the specification of the step demo" for "# Specification\n" of "spec.md"
    When the host commits the gate "plan" of the series "demo" with "# Plan\n"
    Then the head of the stage repository is the host's commit "Approve the plan of the step demo" for "# Plan\n" of "plan.md"
    And the chain of the series "demo" holds the three gates in order, the plan at the head

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a gate before the gate it follows is refused, and nothing is committed (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    And the host has committed the gates "<committed>" of the series "demo"
    When the host commits the gate "<stage>" of the series "demo" with "text\n"
    Then the gate is refused with "STAGE_ORDER: <stage>" and the branch has not moved

    Examples:
      | adapter   | committed | stage |
      | in memory | none      | spec  |
      | in memory | none      | plan  |
      | in memory | intent    | plan  |
      | git       | none      | spec  |
      | git       | intent    | plan  |

  Scenario Outline: the same gate again with the same bytes is the commit already made; with other bytes it is refused (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    And the host has committed the gates "intent" of the series "demo"
    When the host commits the gate "intent" of the series "demo" with "intent of demo\n"
    Then the gate commit is the head and the branch has not moved
    When the host commits the gate "intent" of the series "demo" with "another intent\n"
    Then the gate is refused with "STAGE_ALREADY_COMMITTED: intent" and the branch has not moved

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a gate is committed only on the clean work branch of its series, over a free path, without a secret (<adapter>)
    Given a stage repository "<adapter>" on the branch "<branch>"
    And the stage repository has <case>
    When the host commits the gate "intent" of the series "demo" with "<text>"
    Then the gate is refused with "<refusal>" and the branch has not moved

    Examples:
      | adapter   | branch    | case                                                 | text                                           | refusal                   |
      | in memory | step/demo | nothing more                                         | key <anthropic api key> and ok\n            | STAGE_CREDENTIAL: intent  |
      | in memory | step/demo | its head detached                                    | text\n                                         | STAGE_DETACHED_HEAD       |
      | in memory | step/other| nothing more                                         | text\n                                         | STAGE_BRANCH_REFUSED      |
      | in memory | step/demo | an untracked file "notes.txt"                        | text\n                                         | STAGE_TREE_DIRTY          |
      | in memory | step/demo | a commit of its own author adding "steps/demo/intent.md" | text\n                                     | STAGE_PATH_TAKEN: intent  |
      | git       | step/demo | nothing more                                         | key <anthropic api key> and ok\n            | STAGE_CREDENTIAL: intent  |
      | git       | step/demo | its head detached                                    | text\n                                         | STAGE_DETACHED_HEAD       |
      | git       | step/other| nothing more                                         | text\n                                         | STAGE_BRANCH_REFUSED      |
      | git       | step/demo | an untracked file "notes.txt"                        | text\n                                         | STAGE_TREE_DIRTY          |
      | git       | step/demo | a commit of its own author adding "steps/demo/intent.md" | text\n                                     | STAGE_PATH_TAKEN: intent  |

  Scenario Outline: a branch moved between the reading and the advance is refused, and its receipt names no gate (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    And another commit moves the branch "step/demo" just before the advance
    When the host commits the gate "intent" of the series "demo" with "text\n"
    Then the gate is refused with "STAGE_BRANCH_MOVED: intent"
    And the receipt the issuer recorded names a commit the branch does not hold

    Examples:
      | adapter   |
      | in memory |
      | git       |

  Scenario Outline: a chain that is not the three gates of the host in order, each file unchanged, is refused (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    And the host has committed the gates "<committed>" of the series "demo"
    And the stage repository has <change>
    Then reading the chain of the series "demo" is refused with "<refusal>"

    Examples:
      | adapter   | committed        | change                                                         | refusal                          |
      | in memory | intent spec      | nothing more                                                   | STAGE_CHAIN_MISSING: plan        |
      | in memory | none             | nothing more                                                   | STAGE_CHAIN_MISSING: intent      |
      | in memory | intent spec plan | a later commit changing "steps/demo/intent.md"                 | STAGE_CHAIN_CHANGED: intent      |
      | in memory | intent spec plan | a later commit removing "steps/demo/spec.md"                   | STAGE_CHAIN_CHANGED: spec        |
      | in memory | intent spec plan | a later commit making "steps/demo/intent.md" executable        | STAGE_CHAIN_CHANGED: intent      |
      | in memory | intent spec plan | a second host commit of the gate "plan" adding "steps/demo/x"  | STAGE_CHAIN_REPEATED: plan       |
      | in memory | intent spec      | a host commit of the gate "plan" adding two files              | STAGE_CHAIN_MALFORMED: plan      |
      | in memory | intent spec      | a host commit of the gate "plan" whose body names another file | STAGE_CHAIN_MALFORMED: plan      |
      | in memory | intent spec      | a host merge of the gate "plan"                                | STAGE_CHAIN_MALFORMED: plan      |
      | in memory | intent spec      | a host commit of the gate "plan" adding only "steps/demo/other.md" | STAGE_CHAIN_MALFORMED: plan  |
      | in memory | intent spec      | a host commit of the gate "plan" changing a "steps/demo/plan.md" of its own author | STAGE_CHAIN_MALFORMED: plan |
      | in memory | intent spec      | a host commit of the gate "plan" adding an executable          | STAGE_CHAIN_MALFORMED: plan      |
      | in memory | intent           | a host commit of the gate "plan" adding "steps/demo/plan.md"   | STAGE_ORDER                      |
      | in memory | intent spec      | a commit of its own author for the gate "plan"                 | STAGE_RECEIPT_MISSING: plan      |
      | in memory | intent spec      | a host commit of the gate "plan" adding "steps/demo/plan.md"   | STAGE_RECEIPT_MISSING: plan      |
      | git       | intent spec      | nothing more                                                   | STAGE_CHAIN_MISSING: plan        |
      | git       | intent spec plan | a later commit changing "steps/demo/intent.md"                 | STAGE_CHAIN_CHANGED: intent      |
      | git       | intent spec plan | a later commit making "steps/demo/intent.md" executable        | STAGE_CHAIN_CHANGED: intent      |
      | git       | intent spec plan | a second host commit of the gate "plan" adding "steps/demo/x"  | STAGE_CHAIN_REPEATED: plan       |
      | git       | intent spec      | a host commit of the gate "plan" adding two files              | STAGE_CHAIN_MALFORMED: plan      |
      | git       | intent spec      | a host commit of the gate "plan" adding an executable          | STAGE_CHAIN_MALFORMED: plan      |
      | git       | intent spec      | a host commit of the gate "plan" adding only "steps/demo/other.md" | STAGE_CHAIN_MALFORMED: plan  |
      | git       | intent spec      | a host commit of the gate "plan" changing a "steps/demo/plan.md" of its own author | STAGE_CHAIN_MALFORMED: plan |
      | git       | intent           | a host commit of the gate "plan" adding "steps/demo/plan.md"   | STAGE_ORDER                      |
      | git       | intent spec      | a commit of its own author for the gate "plan"                 | STAGE_RECEIPT_MISSING: plan      |
      | git       | intent spec      | a host commit of the gate "plan" adding "steps/demo/plan.md"   | STAGE_RECEIPT_MISSING: plan      |

  # expected because: journal §333, a commit is a gate by the receipt the issuer recorded for it, not by its author: a
  # receipt missing, of another document, of another gate, of another commit or of another series is refused by name
  Scenario Outline: a chain whose receipts are not those of its gates is refused (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    And the host has committed the gates "intent spec plan" of the series "demo"
    And the receipts of the issuer have <change>
    Then reading the chain of the series "demo" is refused with "<refusal>"

    Examples:
      | adapter   | change                                                       | refusal                       |
      | in memory | the receipt of the gate "plan" removed                       | STAGE_RECEIPT_MISSING: plan   |
      | in memory | the receipt of the gate "spec" recorded for another document | STAGE_RECEIPT_MISMATCH: spec  |
      | in memory | the receipt of the gate "intent" naming the gate "spec"      | STAGE_RECEIPT_ORDER: intent   |
      | in memory | the receipts of the gates "intent" and "spec" swapped        | STAGE_RECEIPT_REPLAYED: intent |
      | in memory | the receipt of the gate "spec" naming another series         | STAGE_RECEIPT_REPLAYED: spec  |
      | git       | the receipt of the gate "plan" removed                       | STAGE_RECEIPT_MISSING: plan   |
      | git       | the receipts of the gates "intent" and "spec" swapped        | STAGE_RECEIPT_REPLAYED: intent |

  # expected because: journal §333, the receipt is recorded before the branch moves, so a gate never stands on a gate
  # without its receipt, and a gate whose receipt is not written does not move the branch
  Scenario Outline: a gate over a gate without its receipt, or whose receipt is not written, is refused (<adapter>)
    Given a stage repository "<adapter>" on the branch "step/demo"
    And the host has committed the gates "<committed>" of the series "demo"
    And <change>
    When the host commits the gate "<stage>" of the series "demo" with "intent of demo\n"
    Then the gate is refused with "<refusal>" and the branch has not moved

    Examples:
      | adapter   | committed | change                                                                                     | stage  | refusal                        |
      | in memory | none      | a commit of the host of the gate "intent" of the series "demo" with "intent of demo\n", without its receipt | intent | STAGE_RECEIPT_MISSING: intent |
      | in memory | none      | a commit of the host of the gate "intent" of the series "demo" with "intent of demo\n", without its receipt | spec   | STAGE_RECEIPT_MISSING: intent |
      | in memory | none      | the issuer fails to record a receipt                                                       | intent | STAGE_RECEIPT_UNWRITTEN: intent |
      | git       | none      | a commit of the host of the gate "intent" of the series "demo" with "intent of demo\n", without its receipt | spec   | STAGE_RECEIPT_MISSING: intent |
      | git       | none      | the issuer fails to record a receipt                                                       | intent | STAGE_RECEIPT_UNWRITTEN: intent |
