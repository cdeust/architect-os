Feature: a Step and its admission run only above the gates of their branch, and write none of them again
  The admission and Step require, on `step/<series>`, the host commits of the intent, of the specification and of the
  Plan, in that order, each file unchanged since, and the `spec.md` and `plan.md` of the step folder byte for byte
  those of their gates (journal §333). The first pass of the series publishes into the folder of the gates, which
  holds their three files and nothing else, and leaves those files as their gates committed them; a later pass of the
  series publishes a folder of its own. The rules run on the in-memory adapter of the port StageRepository.

  Scenario Outline: the pass <name> on the branch of the series demo leaves <kept> out of its publication
    Given the gates of the series "demo" committed with "the spec.md" and "the plan.md"
    And the folder "steps/demo" holding "intent.md, spec.md, plan.md"
    When the pass "<name>" of the branch "step/demo" is staged with "the spec.md" and "the plan.md"
    Then the pass is staged, its publication leaving out "<kept>"

    Examples:
      | name  | kept             |
      | demo  | spec.md, plan.md |
      | demo2 |                  |

  # expected because: journal §333, the documents the receipts bind must be those the gates committed, and the three gates must be there, in order
  Scenario Outline: a pass whose documents are not those of its gates is refused by name: <case>
    Given the gates of the series "demo" committed with "<committed spec>" and "<committed plan>"
    And the folder "steps/demo" holding "intent.md, spec.md, plan.md"
    When the pass "demo" of the branch "step/demo" is staged with "<spec>" and "<plan>"
    Then the staging of the pass is refused with "<refusal>"

    Examples:
      | case                 | committed spec  | committed plan | spec            | plan           | refusal                              |
      | another spec.md      | the spec.md     | the plan.md    | another spec.md | the plan.md    | STEP_STAGE_DOCUMENT_MISMATCH: spec   |
      | another plan.md      | the spec.md     | the plan.md    | the spec.md     | another plan.md | STEP_STAGE_DOCUMENT_MISMATCH: plan  |
      | no spec.md           | the spec.md     | the plan.md    | none            | the plan.md    | STEP_STAGE_DOCUMENT_MISMATCH: spec   |
      | no plan.md           | the spec.md     | the plan.md    | the spec.md     | none           | STEP_STAGE_DOCUMENT_MISMATCH: plan   |

  Scenario Outline: a branch whose gates are not the three of its series refuses the pass: <case>
    Given the gates "<gates>" of the series "<series>" committed
    And the folder "steps/demo" holding "intent.md, spec.md, plan.md"
    When the pass "demo" of the branch "step/demo" is staged with "the spec.md" and "the plan.md"
    Then the staging of the pass is refused with "<refusal>"

    Examples:
      | case                   | gates             | series | refusal                            |
      | no gate                | none              | demo   | STEP_STAGE_CHAIN_MISSING: intent   |
      | no Plan gate           | intent, spec      | demo   | STEP_STAGE_CHAIN_MISSING: plan     |
      | gates of another step  | intent, spec, plan | other | STEP_STAGE_CHAIN_MISSING: intent   |

  Scenario Outline: the folder of the pass must be free: <case>
    Given the gates of the series "demo" committed with "the spec.md" and "the plan.md"
    And the folder "<folder>" holding "<files>"
    When the pass "<name>" of the branch "step/demo" is staged with "the spec.md" and "the plan.md"
    Then the staging of the pass is refused with "l'étape <name> a déjà un dossier dans steps/"

    Examples:
      | case                                     | folder      | files                              | name  |
      | the folder of the gates holds a pass     | steps/demo  | intent.md, spec.md, plan.md, record.json | demo  |
      | the folder of the gates lacks a gate     | steps/demo  | intent.md, spec.md                 | demo  |
      | the folder of the gates holds other files | steps/demo | intent.md, notes.md, other.md      | demo  |
      | the folder of the gates is absent        | none        |                                    | demo  |
      | a later pass whose folder exists         | steps/demo2 | record.json                        | demo2 |

  # expected because: journal §333, a file or a link in place of a folder of steps/ takes its name as a folder does
  Scenario Outline: a file in place of the folder of the pass takes its name: <name>
    Given the gates of the series "demo" committed with "the spec.md" and "the plan.md"
    And a file in place of the folder "steps/<name>"
    When the pass "<name>" of the branch "step/demo" is staged with "the spec.md" and "the plan.md"
    Then the staging of the pass is refused with "l'étape <name> a déjà un dossier dans steps/"

    Examples:
      | name  |
      | demo  |
      | demo2 |

  Scenario: a failure to read the folder steps/ is not a refusal, and passes as it is
    Given the gates of the series "demo" committed with "the spec.md" and "the plan.md"
    And the folder steps/ fails when it is read
    When the pass "demo2" of the branch "step/demo" is staged with "the spec.md" and "the plan.md"
    Then the staging fails with "steps/ is unreadable"

  Scenario: a failure of the repository is not a refusal of the gates, and passes as it is
    Given the gates of the series "demo" committed with "the spec.md" and "the plan.md"
    And the folder "steps/demo" holding "intent.md, spec.md, plan.md"
    And the repository of the gates fails when it is read
    When the pass "demo" of the branch "step/demo" is staged with "the spec.md" and "the plan.md"
    Then the staging fails with "the repository is unreadable"
