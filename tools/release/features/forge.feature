Feature: What GitHub keeps of the versions and of the environments, through one port (journal §422)
  A version is a release; what was made live is a deployment with the task `release`; where users are sent is the mark
  GitHub gives one release. The two adapters hold the same contract over the same facts. No scenario reaches GitHub.
  The version 3 below is `v0.1.0-alpha.3`, built from the commit "c3".

  Scenario Outline: the versions, each with what a user needs of it: the <adapter> adapter
    Given the <adapter> forge
    And it holds the versions 1 to <last>
    Then its versions are 1 to <last>, each with its number, its commit and its files

    Examples:
      | adapter | last |
      | memory  | 0    |
      | memory  | 3    |
      | github  | 0    |
      | github  | 3    |
      | github  | 100  |
      | github  | 201  |

  Scenario Outline: the changes of one environment, the oldest first: the <adapter> adapter
    Given the <adapter> forge
    And staging was changed by "1 deploy, 2 deploy, 1 rollback, 2 return"
    And production was changed by "1 deploy"
    Then the changes of staging are "1 deploy, 2 deploy, 1 rollback, 2 return"
    And the changes of production are "1 deploy"

    Examples:
      | adapter |
      | memory  |
      | github  |

  Scenario: a long history is read whole
    Given the github forge
    And staging was deployed 130 times
    Then it gives the 130 changes of staging, the oldest first

  Scenario Outline: users are sent to the version it recommends, and it can be withdrawn: the <adapter> adapter
    Given the <adapter> forge
    And it holds the versions 1 to 3
    Then it sends users to nobody
    When it recommends the version 3
    Then it sends users to the version 3
    When it withdraws the version 3
    And it withdraws the version 2
    Then the versions users are not sent to are "3 2"
    When it recommends the version 3
    Then the versions users are not sent to are "2"
    And it sends users to the version 3

    Examples:
      | adapter |
      | memory  |
      | github  |

  Scenario Outline: what the gate and the history say of a commit: the <adapter> adapter
    Given the <adapter> forge
    And the gate let "c2" through
    And main holds the commits "c1 c2 c3 c4"
    Then the gate passed "c2" and not "c3"
    And the commit "c3" holds "c1 c3" and not "c4 elsewhere"

    Examples:
      | adapter |
      | memory  |
      | github  |

  Scenario Outline: who must approve production, and who did: the <adapter> adapter
    Given the <adapter> forge
    And "<approvers>" must approve production, and "<approvals>" approved it in run 5
    Then production is approved by "<approvers>", and was by "<approvals>" in run 5
    And production is approved by "<approvers>", and was by "" in run 6

    Examples:
      | adapter | approvers    | approvals |
      | memory  |              |           |
      | memory  | cdeust       | cdeust    |
      | github  |              |           |
      | github  | cdeust other | cdeust    |

  Scenario Outline: a change is recorded in its environment alone: the <adapter> adapter
    Given the <adapter> forge
    And it holds the versions 1 to 3
    When it records "3 deploy" in staging for run 5
    And it records "2 rollback" in production for run 5
    Then the changes of staging are "3 deploy"
    And the changes of production are "2 rollback"

    Examples:
      | adapter |
      | memory  |
      | github  |

  Scenario Outline: the deployment GitHub keeps of a change in <environment>
    Given the github forge
    When it records "3 deploy" in <environment> for run 5
    Then GitHub was sent the deployment {"ref":"6333000000000000000000000000000000000000","task":"release","environment":"<environment>","payload":{"tag":"v0.1.0-alpha.3","reason":"deploy"},"description":"deploy v0.1.0-alpha.3","auto_merge":false,"required_contexts":[],"production_environment":<production>}
    And GitHub was sent the status {"state":"success","environment_url":"https://github.com/cdeust/architect-os/releases/tag/v0.1.0-alpha.3","log_url":"https://github.com/cdeust/architect-os/actions/runs/5"} of "/deployments/1/statuses"
    And each call to the API of GitHub names the version of the API and may take 5 s

    Examples:
      | environment | production |
      | staging     | false      |
      | production  | true       |

  Scenario: the mark of a release is all that changes of it
    GitHub locks the tag and the files of an immutable release, and leaves these two marks open.
    Given the github forge
    And it holds the versions 1 to 3
    When it recommends the version 3
    And it withdraws the version 3
    Then GitHub was sent for the release "/releases/103":
      | {"prerelease":false,"make_latest":"true"}  |
      | {"prerelease":true,"make_latest":"false"}  |

  Scenario Outline: an answer that cannot be read whole is a refusal by name: a GitHub <fault>
    Given the forge of a GitHub <fault>
    Then it refuses to give its "<question>": "<refusal>"

    Examples:
      | fault                              | question         | refusal                        |
      | that answers 404                   | records          | FORGE_REFUSED: status 404      |
      | that answers 404                   | gate             | FORGE_REFUSED: status 404      |
      | that answers 404                   | holds            | FORGE_REFUSED: status 404      |
      | that answers 404                   | approvals        | FORGE_REFUSED: status 404      |
      | that answers 404 and to ask later  | records          | FORGE_REFUSED: status 404      |
      | that answers 403 with calls left   | versions         | FORGE_REFUSED: status 403      |
      | whose releases have no assets      | versions         | FORGE_UNREAD: unexpected shape |
      | whose records name no version      | records          | FORGE_UNREAD: unexpected shape |
      | whose records have another reason  | records          | FORGE_UNREAD: unexpected shape |
      | whose production has a rule without a type | approvers | FORGE_UNREAD: unexpected shape |

  Scenario Outline: a call that said nothing of what was asked is no refusal: a GitHub <fault>
    Given the forge of a GitHub <fault>
    Then it gets no answer for its "<question>": "<said>"

    Examples:
      | fault                             | question         | said                      |
      | that is down                      | versions         | FORGE_UNREACHABLE         |
      | that is down                      | latest for users | FORGE_UNREACHABLE         |
      | that answers 500                  | versions         | FORGE_REFUSED: status 500 |
      | that answers 500                  | latest           | FORGE_REFUSED: status 500 |
      | that answers 500                  | record           | FORGE_REFUSED: status 500 |
      | that answers 408                  | gate             | FORGE_REFUSED: status 408 |
      | that answers 429                  | gate             | FORGE_REFUSED: status 429 |
      | that answers 403 and to ask later | versions         | FORGE_REFUSED: status 403 |
      | that answers 403 with no call left | versions        | FORGE_REFUSED: status 403 |
      | that answers 403 for its limit    | versions         | FORGE_REFUSED: status 403 |
      | that cuts what it refuses         | versions         | FORGE_REFUSED: status 404 |
      | that answers a text               | records          | FORGE_UNREAD: not JSON    |
      | that answers a text               | record           | FORGE_UNREAD: not JSON    |

  Scenario Outline: what GitHub holds that is not ours to read is left aside: a GitHub <fault>
    Given the forge of a GitHub <fault>
    Then its "<question>" are <answer>

    Examples:
      | fault                                                         | question         | answer |
      | whose releases are a draft and another product                | versions         | []     |
      | whose version has long numbers                                | tags             | ["v10.20.30-alpha.40"] |
      | whose production has a team, a timer and no reviewer          | approvers        | []     |
      | where production was refused, and another environment approved | approvals       | []     |
      | that gives its page of releases elsewhere                     | latest for users | null   |
      | that gives no address                                         | latest for users | null   |

  Scenario: a call that hangs ends
    Given the github forge, 20 ms from a GitHub that never answers
    Then it gets no answer for its "versions": "FORGE_UNREACHABLE"
