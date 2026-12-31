Feature: Install the project of a target in a job that holds nothing (§510)
  A target says how its project is installed. Those commands are code the loop did not write: a job without a secret plays
  them, packs the one folder they fill, and names it by its digest. The job that builds puts it back at the same path.

  Background:
    Given a target in Python that declares how its project is installed

  Scenario: the checks of another job find the environment at the path it was installed at
    When the job without a secret installs the project
    And the job that builds puts the environment back
    Then the project of the target runs with the packages of its environment

  # The broken copy: the commands of a target look for what the job could hold.
  Scenario: a command of the target that looks for a secret finds none
    Given its commands write what they find in their environment
    And the job was given secrets by mistake
    When the job without a secret installs the project
    And the job that builds puts the environment back
    Then the commands were told PATH, HOME, TMPDIR, LANG and CI alone

  Scenario: a target that declares no installation leaves nothing to restore
    Given it declares no installation
    When the job without a secret installs the project
    Then the job leaves no archive
    And the job that builds puts nothing back

  Scenario Outline: the installation stops when <case>
    Given <case>
    When the job without a secret installs the project
    Then the installation stops with "<refusal>" and leaves no digest

    Examples:
      | case                                            | refusal                       |
      | a command of the target fails                   | TARGET_PREPARATION_FAILED     |
      | a command of the target does not exist          | TARGET_PREPARATION_FAILED     |
      | its commands fill another folder                | TARGET_ENVIRONMENT_ABSENT     |
      | a command changes a file of the project         | TARGET_PREPARATION_CHANGED_FILES |
      | its environment is there before the job         | TARGET_ENVIRONMENT_OCCUPIED   |
      | its environment is in the folder of the job     | TARGET_ENVIRONMENT_OCCUPIED   |
      | its environment is in the launcher              | TARGET_ENVIRONMENT_OCCUPIED   |
      | its environment is reached through a link       | TARGET_ENVIRONMENT_OCCUPIED   |

  Scenario Outline: the job that builds refuses an archive when <case>
    When the job without a secret installs the project
    And <case>
    And the job that builds puts the environment back
    Then nothing is put back, for "<refusal>"

    Examples:
      | case                              | refusal                           |
      | a byte of the archive changed     | TARGET_ENVIRONMENT_MISMATCH       |
      | the workflow names no digest      | TARGET_ENVIRONMENT_MISMATCH       |
      | the archive is a link             | TARGET_ENVIRONMENT_MISMATCH       |
      | the environment is already there  | TARGET_ENVIRONMENT_OCCUPIED       |

  Scenario Outline: an archive with <member> writes nothing out of the environment
    When the job without a secret installs the project
    And its archive is one with <member>
    And the job that builds puts the environment back
    Then nothing is written out of the environment

    Examples:
      | member                            |
      | a name that goes up               |
      | an absolute name                  |
      | a file under a link it brings     |

  Scenario: a line of the target is not an order to the runner
    Given a command of the target prints an order to the runner
    When the job without a secret installs the project
    Then the log of the job holds that line quoted

  Scenario: the launcher's own repository installs nothing this way
    When a job of the launcher's repository asks for an environment
    Then it stops with "TARGET_ENVIRONMENT_INVALID"
