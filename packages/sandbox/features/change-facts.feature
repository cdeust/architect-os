Feature: observed facts have exactly the meaning of the proved decision table
  The check's inputs describe what happened. A missing observation is false, not a guessed verdict.
  The table belongs to the launcher and the check reads its columns in their recorded order.

  Scenario: every combination of observed facts reaches the matching table row
    Given the committed table of the checks
    Then every scenario row is returned for the observations it names
    And every check row is returned for the outcomes it names

  Scenario: a reader cannot ask a question the table does not answer
    Given the committed table of the checks
    Then the reader refuses an unknown section of the table
    And the reader refuses a question with an incompatible column
    And the reader refuses a question naming otherwise valid columns in the wrong order

  Scenario: a table title does not imply that it records every observation
    Given an ordinary two-column observation table that records only the outcome of both facts false
    Then the reader can retrieve that recorded observation
    And the reader refuses a different combination with the same valid columns

  Scenario Outline: identify the files that govern whether the entry starts
    Given the check entry file "<file>"
    Then the check identifies the file as "<kind>"

    Examples:
      | file                                   | kind        |
      | aos                                    | entry       |
      | .nvmrc                                 | entry       |
      | rattle/tables/launch_account.tsv       | entry       |
      | tools/runtime/account.sh               | entry       |
      | tools/runtime/src/application/sweep.ts | entry       |
      | aos-package.json                       | other file  |
      | .nvmrc-old                             | other file  |
      | tools/runtime-notes.md                 | other file  |
      | rattle/tables/launch_account.tsv.bak   | other file  |
      | README.md                              | other file  |

  Scenario: a child command is recorded and leaves a nonempty disk probe
    Given a temporary folder reserved for a recorded command
    When a benign command prints its message and exits
    Then the check records a successful command, the printed message and a nonempty disk probe

  Scenario: a changed manifest is not obscured by another changed source
    Given a project of one package, whose answer is 41
    When the step of the project sets the answer to 42
    And the step of the project writes "package.json":
      """
      { "name": "fixture", "type": "module", "workspaces": ["packages/core", "packages/other"] }
      """
    And the host plays the check "compile" of the project
    Then the check of the project exits with 1 and prints, among its lines and in this order:
      """
      Refused: the packages of the change cannot be linked.
      What is wrong:
          | ENOENT: no such file or directory, open '<copy>/packages/other/package.json'
      """
