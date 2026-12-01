Feature: Provision a third-party checkout for Architect OS without starting Step

  Scenario: a freshly cloned external project needs no manual worktree or reflection setup
    Given an external project checkout with a committed source file
    When the Architect OS project provisioner prepares it
    Then it creates a clean Step worktree with only the empty reflection ledger added
    And the external checkout keeps its original commit and its original source file

  Scenario: an existing Step branch is not replaced by project setup
    Given an external project checkout with a committed source file
    And the named Step branch already exists in the external project
    When the Architect OS project provisioner prepares it
    Then project setup refuses "the Step branch already exists" without creating a worktree
    And the external checkout keeps its original commit and its original source file

  Scenario: a redirected worktree parent is not used
    Given an external project checkout with a committed source file
    And the external project's worktree parent is a symbolic link
    When the Architect OS project provisioner prepares it
    Then project setup refuses "the worktree parent must be a real directory" without creating a worktree
    And the external checkout keeps its original commit and its original source file

  Scenario: project setup does not run a checkout with configured Git filters
    Given an external project checkout with a committed source file
    And the external project declares a Git filter
    When the Architect OS project provisioner prepares it
    Then project setup refuses "a checkout with Git filters must be provisioned explicitly" without creating a worktree
    And the external checkout keeps its original commit and its original source file

  Scenario Outline: a filter declared through an included file is refused before Git can run it
    Given an external project checkout with a committed source file
    And the external project declares a Git filter in a file its configuration includes by "<include key>"
    When the Architect OS project provisioner prepares it
    Then project setup refuses "a checkout with Git include directives must be provisioned explicitly" without creating a worktree
    And the command the project declared never ran
    And the external checkout keeps its original commit and its original source file

    Examples:
      | include key                     |
      | includeIf.onbranch:step/**.path |
      | include.path                    |

  Scenario: a hook declared in the configuration is refused before Git can run it on checkout
    Given an external project checkout with a committed source file
    And the external project declares in its Git configuration a hook that runs after a checkout
    When the Architect OS project provisioner prepares it
    Then project setup refuses "a checkout with Git hooks in its configuration must be provisioned explicitly" without creating a worktree
    And the command the project declared never ran
    And the external checkout keeps its original commit and its original source file

  Scenario: a project that ignores the reflection directory still gets its ledger committed on the Step branch
    Given an external project checkout with a committed source file
    And the external project commits a rule that ignores the reflection directory
    When the Architect OS project provisioner prepares it
    Then it creates a clean Step worktree with only the empty reflection ledger added
    And the external checkout keeps its original commit and its original source file

  Scenario: a project with a valid committed reflection ledger keeps its existing bytes and commit
    Given an external project checkout with a committed source file
    And the external project has a committed canonical reflection ledger
    When the Architect OS project provisioner prepares it
    Then the new clean Step worktree reuses the original commit and reflection ledger
    And the external checkout keeps its original commit and its original source file
