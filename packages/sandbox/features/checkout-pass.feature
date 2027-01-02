Feature: the checkout journal uses verification of the tree that a corrective Build starts from
  The subscription Build and Review ports are scripted. The Step reads the refused pass
  from its published bytes, runs its checks, then keeps its own proof and briefs.

  Scenario: the delivery reads a private completion proof only under valid Step and run names
    Then the checkout delivery rejects malformed names even for a complete proof

  Scenario: a Docker-capable host does not change the journal policy of a Claude Build
    When the checkout host runs a Claude Build that writes the journal
    Then the step exits with 0
    And the Claude session kept the approved brief without Docker instructions or a Docker receipt

  Scenario: Only the admitted rules determine which suites run after Build
    Then the host uses the same scenario rules for the Build instructions and the completed change

  Scenario: Invalid host rules prevent a paid session
    Then the checkout host stops before Build when the supplemental suites are invalid

  Scenario: the first Build attempts the journal before the host has verified the checkout
    When the checkout host runs a first Build that writes the journal
    Then the step exits with 2
    And the step stderr is "architect-os step: STEP_JOURNAL_VERIFICATION_REQUIRED"
    And the checkout host has no published correction

  Scenario Outline: a corrective Build can use only its own host evidence
    Given a refused checkout pass with the regression but no journal
    When the checkout host runs a correction with "<case>"
    Then the step exits with 0
    And the checkout host kept "<proof>" and sent the review instructions for "<review>"

    Examples:
      | case                             | proof        | review  |
      | verified journal                 | verified     | Docker  |
      | a mixed panel                    | verified     | mixed   |
      | another target                   | ordinary     | Docker  |
      | no scenarios check               | compile only | Docker  |
      | a failing check before the Build | deferred     | Docker  |
      | no admitted Docker target        | ordinary     | default |

  Scenario Outline: <case> stops the correction
    Given a refused checkout pass with the regression but no journal
    When the checkout host runs a correction with "<case>"
    Then the step exits with 2
    And the step stderr is "architect-os step: <reason>"
    And the checkout host stopped after <builds> Builds and <checks> checks
    And the checkout host has no published correction

    Examples:
      | case                                  | reason                             | builds | checks |
      | a different starting tree             | PASS_CHECKED_TREE_CHANGED          | 0      | 0      |
      | a change during verification          | PASS_CHECKED_TREE_CHANGED          | 0      | 1      |
      | conflicting trees after the Build     | PASS_CHECKED_TREE_CHANGED          | 1      | 1      |
      | an edit to a sealed entry             | STEP_JOURNAL_ADDITION_REQUIRED     | 1      | 1      |
      | a premature journal after a bad check | STEP_JOURNAL_VERIFICATION_REQUIRED | 1      | 1      |
      | a journal and a test change           | STEP_JOURNAL_TREE_CHANGED          | 1      | 1      |

  Scenario: a backend label alone cannot turn a Claude Build into a Docker receipt
    When the Claude Build adapter includes an unrelated Docker label
    Then the step exits with 0
    And the private pass completion proof was not created

  Scenario: a Docker Build leaves the staged fresh inputs to their own runner
    Given a step folder
    And the step folder holds a step.json with a build, the checks "", 1 fresh inputs on and the reviews ""
    And the checkout uses a scripted Docker Build
    And the worktree of the step holds the files "src/a.ts"
    And the fresh session invents one input on each of the targets "src/a.ts"
    When I run the step with the arguments "<folder>"
    Then the step exits with 0
    And the checks started were "npx cucumber-js --profile replay /the/run/tmp/fresh/demo/fresh-1.feature"
    And the check 1 was started with the runner and the staged file "fresh-1.feature"
    And the stage of the fresh inputs holds nothing
