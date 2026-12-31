Feature: Put the repository a hosted job works on beside the launcher (§510)

  # The launcher holds the code that runs and the target holds the files the loop changes. A job of another repository
  # reads both at one commit each: the frozen commit its caller names, and the commit of the event on its default branch.
  Scenario: A job of another repository gets its checkout and its description, and runs nothing of them
    Given a repository in Python that calls the loop from its default branch
    When a hosted job places its target
    Then the checkout of the target is at the commit of the event and nothing of it ran
    And its description names its repository, its branch and its application, out of the reach of the checkout

  Scenario: The launcher's own repository has one checkout for both
    When a hosted job of the launcher's repository places its target
    Then nothing is placed and the job works on the launcher

  Scenario Outline: A target that is not the accepted one is refused before any other step: <case>
    Given a repository in Python that calls the loop from its default branch
    And in this target, <case>
    When a hosted job places its target
    Then the job stops with "<refusal>" and prints nothing else

    Examples:
      | case                                              | refusal                               |
      | the caller names a branch of the launcher         | TARGET_LAUNCHER_NOT_FROZEN            |
      | the caller and the input name a branch            | TARGET_LAUNCHER_NOT_FROZEN            |
      | every file and the input name a branch            | TARGET_LAUNCHER_NOT_FROZEN            |
      | every file and the input name a commit this launcher is not at | TARGET_LAUNCHER_NOT_FROZEN |
      | the caller names another commit                   | TARGET_LAUNCHER_NOT_FROZEN            |
      | the caller names two commits                      | TARGET_LAUNCHER_NOT_FROZEN            |
      | the caller calls another repository               | TARGET_LAUNCHER_NOT_FROZEN            |
      | the input names another commit                    | TARGET_LAUNCHER_NOT_FROZEN            |
      | the input is empty                                | TARGET_LAUNCHER_NOT_FROZEN            |
      | the job has no token                              | TARGET_ENVIRONMENT_INVALID            |
      | the job names no workflow                         | TARGET_ENVIRONMENT_INVALID            |
      | the commit of the event is not in the repository  | TARGET_CHECKOUT_FAILED                |
      | the caller is not in the commit                   | TARGET_LAUNCHER_NOT_FROZEN            |
      | no workflow is in the commit                      | TARGET_LAUNCHER_NOT_FROZEN            |
      | the description is absent                         | TARGET_FILE_ABSENT                    |
      | the description is not JSON                       | HOSTED_TARGET_INVALID                 |
      | the description names another repository          | HOSTED_TARGET_INVALID                 |
      | the description declares a gate                   | HOSTED_TARGET_INVALID                 |
      | the description names another branch              | TARGET_DESTINATION_NOT_DEFAULT_BRANCH |
      | the description names another remote than origin  | BUILD_DELIVERY_TARGET_INVALID         |
      | the description declares no CI                    | BUILD_DELIVERY_TARGET_INVALID         |
      | the description declares an operator              | BUILD_DELIVERY_TARGET_INVALID         |
      | the ledger of errors is absent                    | TARGET_FILE_ABSENT                    |
      | the ledger of errors is broken                    | TARGET_ERROR_BASE_INVALID             |
      | the checkout is already there                     | TARGET_PLACEMENT_FAILED               |

  # Every workflow of the target is read by the first job of the loop, the one of the Intent: a wrong call in the file that
  # prepares the branch of the maintainer would else be found after everything was paid (journal 510).
  Scenario Outline: One file that calls another code refuses every job, whichever file started it: <file> <case>
    Given a repository in Python that calls the loop from its default branch
    And its "<file>" calls the launcher <case>
    When a hosted job places its target
    Then the job stops with "TARGET_LAUNCHER_NOT_FROZEN" and prints nothing else

    Examples:
      | file                | case                                    |
      | intent-delivery.yml | at a branch                             |
      | intent-delivery.yml | at a tag                                |
      | intent-delivery.yml | at another commit                       |
      | intent-delivery.yml | at the commit, and names another one    |
      | intent-delivery.yml | at the commit, and names none           |
      | loop-stage.yml      | at a branch                             |
      | loop-stage.yml      | at a tag                                |
      | loop-stage.yml      | at another commit                       |
      | loop-stage.yml      | at the commit, and names another one    |
      | loop-stage.yml      | at the commit, and names none           |
      | upstream-branch.yml | at a branch                             |
      | upstream-branch.yml | at a tag                                |
      | upstream-branch.yml | at another commit                       |
      | upstream-branch.yml | at the commit, and names another one    |
      | upstream-branch.yml | at the commit, and names none           |
      | upstream-branch.yml | at no commit                            |
      | upstream-branch.yml | at a branch, between quotes             |
      | upstream-branch.yml | at a branch, its name in capitals       |
      | upstream-branch.yml | at a branch, in the flow style of YAML  |
      | upstream-branch.yml | in a text that is not YAML              |
      | theirs.yaml         | at a branch                             |

  Scenario: The workflows of the project itself are not judged
    Given a repository in Python that calls the loop from its default branch
    And the project has workflows of its own, one that calls another repository at a branch and one that is not YAML
    When a hosted job places its target
    Then the checkout of the target is at the commit of the event and nothing of it ran

  Scenario: A call from a target cannot pass for a job of the launcher's repository
    When a hosted job of the launcher's repository names a launcher
    Then the job stops with "TARGET_LAUNCHER_UNEXPECTED" and prints nothing else
