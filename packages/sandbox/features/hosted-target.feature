Feature: Which repository a hosted job works on
  The launcher is the repository whose code runs. A job of any other repository works on a target: its checkout and its
  description are in the folder of the job, outside the launcher (docs/design/journal/510.md).

  Scenario Outline: a job of <repository> works on that repository
    When a job of the repository "<repository>" asks for its target in "/temp"
    Then the target is another repository, at "/temp/target", described by "/temp/target.json"

    Examples:
      | repository           |
      | someone/snakes       |
      | someone/architect-os |

  Scenario: a job of the launcher works on the launcher
    When a job of the repository "cdeust/architect-os" asks for its target in "/temp"
    Then the target is the launcher, described by "tools/deliver/targets/architect-os.json"

  Scenario: a command that names no repository works on the launcher
    When a command of a workstation asks for its target
    Then the target is the launcher, described by "tools/deliver/targets/architect-os.json"

  Scenario: the launcher is the repository its own description names
    Then the description of the launcher names the repository of the launcher

  Scenario: the loop reads what it needs of a description, and the gate of the launcher alone
    Then the loop reads the application of a target, and refuses its gate unless it is the launcher
