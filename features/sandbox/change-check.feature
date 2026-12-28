Feature: the checks of a change, played in the sandbox of a Step (docs/design/journal/451.md)
  The target of this repository asks them of every Step. The host starts the copy of their program that the admission
  froze, under the real srt and the profile `checker`: the worktree is read-only there, nothing reaches the network, and
  the scenarios start through the entry `aos` of this repository. packages/sandbox/features/change-check.feature plays the
  same program without a sandbox, case by case.

  Background:
    Given a Step works on a project of one package that starts its programs with the entry of this repository

  Scenario: the three checks of the target pass a change whose scenario is red on the starting commit
    When the Step sets the answer of the project to 42 and adds the scenario "the answer is 42"
    And the host plays the checks the target asks for, each in its sandbox
    Then the check "compile" exits with 0, says of the change "passed", and its output holds:
      """
      The change compiles.
      """
    And the check "scenarios" exits with 0, says of the change "passed", and its output holds:
      """
      Nothing that was played refuses the change.
      Scenarios the change adds or edits: 1 pass, 0 do not, 0 not played.
      """
    And the check "witness" exits with 0, says of the change "passed", and its output holds:
      """
      Scenarios the change adds or edits: 1 red, 0 green, 0 not played.
      """
    And the worktree of the Step still holds the change the host read, and nothing else

  Scenario: the check of the scenarios refuses a change whose scenario fails, and says why
    When the Step sets the answer of the project to 43 and adds the scenario "the answer is 42"
    And the host plays the checks the target asks for, each in its sandbox
    Then the check "compile" exits with 0, says of the change "passed", and its output holds:
      """
      The change compiles.
      """
    And the check "scenarios" exits with 1, says of the change "refused", and its output holds:
      """
      Refused: what the change adds or edits is not shown to pass.
      Scenarios the change adds or edits: 0 pass, 1 do not, 0 not played.
      """
    And the check "scenarios" exits with 1, says of the change "refused", and its output holds:
      """
      Does not pass: "features/answer.feature" line 2 "the change"
          | the answer is 43
      """

  Scenario: without the authority of the account, no check starts
    When the Step sets the answer of the project to 42 and adds the scenario "the answer is 42"
    Then no check starts in a sandbox once the authority of the account is gone
