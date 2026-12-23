Feature: a session that a branch owes is played by the launcher of main, in the sandbox
  Journal 433. The command "replay" of scripts/hosted-specimens.mjs plays one session in a real sandbox, on the prompt,
  the tool and the profile of the branch. Claude Code alone is replaced here, by a program that prints what is said.

  Scenario: A scout of the branch is played, and what it leaves is a line of the register
    Given a checkout of main whose remote has a branch that asks another question of the scout
    And Claude Code answers the scout as it is expected to
    When the command "replay 0" runs for a scout
    Then it exits 0, and scout-anchor held
    And once the command "deliver" has run, the branch has one commit more, with this line and its evidence

  Scenario: A session that missed is an answer, kept as one that held
    Given a checkout of main whose remote has a branch that asks another question of the scout
    And Claude Code answers the scout with nothing found
    When the command "replay 0" runs for a scout
    Then it exits 0, and scout-anchor missed
    And once the command "deliver" has run, the branch has one commit more, with this line and its evidence

  Scenario: A build of the branch is played under a receipt that the host of the job issues for its bytes
    Given a checkout of main whose remote has a branch that asks another question of the scout
    And Claude Code builds the file that the build is asked for
    When the command "replay 0" runs for a build
    Then it exits 0, and build-anchor held
    And once the command "deliver" has run, the branch has one commit more, with this line and its evidence

  Scenario Outline: A session that no model served is no answer, and says whether to come back: <status>
    Given a checkout of main whose remote has a branch that asks another question of the scout
    And Claude Code ends with the status <status> of the API, and says private words
    When the command "replay 0" runs for a scout
    Then it exits 3, says "SPECIMEN_SESSION_NOT_SERVED <incident>" and tells the retry "<word>"
    And nothing of the session is in the log, and nothing is left

    Examples:
      | status | incident       | word      |
      | 429    | rate-limit     | UNREACHED |
      | 529    | upstream       | UNREACHED |
      | 401    | authentication | ACCOUNT   |
      | 400    | refused        | nothing   |

  Scenario: What an earlier attempt of the job played is not played again
    Given a checkout of main whose remote has a branch that asks another question of the scout
    And the job has the line of an earlier attempt
    When the command "replay 0" runs for a scout
    Then it exits 0 and the log says scout-anchor claude-sonnet-5-5 was played by an earlier attempt

  Scenario: Without the subscription no session starts
    Given a checkout of main whose remote has a branch that asks another question of the scout
    And Claude Code answers the scout as it is expected to
    When the command "replay 0" runs for a scout without the subscription
    Then it exits 2 and nothing is left
