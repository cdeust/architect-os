Feature: the merge of a Build by the operator gives the branch for a maintainer, from the push to the link
  The three jobs of upstream-branch.yml, in their order (docs/design/journal/506.md): each command is the one the
  workflow writes, with the values its jobs give one another. The target and the maintainer are throwaway repositories of
  git, the record of the merge is the forge in memory, and the client of the forge is scripted. Offline end to end.

  Background:
    Given a target worked by the loop, a fork of "maintainer/project", whose merged Build changes "src/fix.ts"

  Scenario: an operator approved and merged the Build
    Given a declared operator approved and merged the pull request 7 of that Build
    When the jobs of upstream-branch.yml run on this push
    Then the jobs "decide, check, push" ran, and the decision named the Build
    And the target has the branch "fix-step" at the commit, by "Ada Lovelace <ada@example.invalid>", saying "Fix the parser"
    And the pull request 7 received the link "https://github.com/maintainer/project/compare/master...operator:fix-step?quick_pull=1&title=Fix%20the%20parser"
    And the maintainer received nothing

  Scenario: an account the target does not declare merged the Build
    Given an undeclared account merged the pull request 7 of that Build, approved by an operator
    When the jobs of upstream-branch.yml run on this push
    Then the jobs "decide" ran, and the decision was "MERGED_BY_UNDECLARED"
    And the target has no branch "fix-step"
    And the maintainer received nothing

  Scenario: a check of the target fails on the commit to propose
    Given a declared operator approved and merged the pull request 7 of that Build
    And the check of the target fails
    When the jobs of upstream-branch.yml run on this push
    Then the jobs "decide, check" ran, and the last one refused with "un contrôle a échoué sur le commit proposé"
    And the target has no branch "fix-step"
    And the maintainer received nothing
