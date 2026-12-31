Feature: a check played for the branch of a maintainer finds a token in no process (docs/design/journal/506.md)
  The check runs the code of a project the operator does not own. The sandbox of macOS lets it read the arguments and
  the environment every process of the account was started with, whatever its profile says of files: a secret that was
  there would be read. The command runs here in a process of its own, with the real sandbox, and the project tests
  itself by looking for the token in every process it can name. Real srt sandbox: it runs on Linux and macOS.

  Background:
    Given a target worked by the loop, a fork of "maintainer/project", whose merged Build changes "src/fix.ts"
    And the test of that project looks for a token in every process

  Scenario Outline: outside the sandbox, the search finds a process that holds the token in <place>
    When that search runs beside a process that holds the token in <place>
    Then the search found the token

    Examples:
      | place           |
      | its environment |
      | its arguments   |

  Scenario: the command plays the check under the real sandbox, and the check finds the token nowhere
    When the upstream command plays the checks in its own process
    Then that process ended with code 0, and gave the commit to propose

  Scenario: a command started with the token in its environment plays no check
    When the upstream command plays the checks in its own process, with the token in its environment
    Then that process ended with code 2, no check played
