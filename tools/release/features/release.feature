Feature: Deploy, status and rollback, one environment at a time (journal §422; the playbook, "CI/CD")
  The two jobs of release.yml that decide and change run through their composition root, over the GitHub of
  forge.feature. The first writes a plan and changes nothing; the second decides again, then changes.
  The version 3 below is `v0.1.0-alpha.3`. In a plan, "try" comes before the changes and holds them back, "authorise"
  waits for the owner, and "check" comes after. The runs start from the commit "c9", the head of main.

  # --- Staging: the head of main, without asking ---

  Scenario Outline: staging takes the head of main once the gate let it through: <case>
    Given the github forge
    And the versions "<versions>"
    And the gate let the head of main through
    When the run plans a deploy of staging
    Then it exits 0 with the plan "<plan>"

    Examples:
      | case                                      | versions                                              | plan                                    |
      | the number after the last one             | v0.1.0-alpha.1 v0.1.0-alpha.2                         | build 3, try 3, change 3 deploy         |
      | after the highest one, whatever the order | v0.1.0-alpha.12 v0.1.0-alpha.9                        | build 13, try 13, change 13 deploy      |
      | another base has its own numbers          | v0.2.0-alpha.7 v0.1.0-alpha.1                         | build 2, try 2, change 2 deploy         |
      | a tag that only looks like one            | xv0.1.0-alpha.7 v0.1.0-alpha.8x v0.1.0-alpha.2        | build 3, try 3, change 3 deploy         |
      | the first of its base                     | v0.2.0-alpha.7                                        | build 1, try 1, change 1 deploy         |

  Scenario: a version already built from the head is not built again
    Given the github forge
    And it holds the versions 1 to 2
    And the version 3 was built from the head of main
    And staging was changed by "2 deploy"
    When the run plans a deploy of staging
    Then it exits 0 with the plan "try 3, change 3 deploy"

  Scenario: staging already runs the head: nothing is due
    Given the github forge
    And the version 3 was built from the head of main
    And staging was changed by "3 deploy"
    When the run plans a deploy of staging
    Then it exits 0 with the plan ""

  Scenario: the plan reaches the workflow as one line of JSON
    Given the github forge
    And the gate let the head of main through
    When the run plans a deploy of staging
    Then it exits 0 with the output {"build":"v0.1.0-alpha.1","tries":["v0.1.0-alpha.1"],"authorise":false,"changes":[{"tag":"v0.1.0-alpha.1","reason":"deploy"}],"checks":[],"since":0,"approvals":0}

  # --- Production: what staging runs, once the owner says so ---

  Scenario: production takes the version staging runs, after a trial and the word of the owner
    Given the github forge
    And it holds the versions 1 to 3
    And cdeust must approve production
    And staging was changed by "1 deploy, 3 deploy, 2 deploy"
    And production was changed by "1 deploy"
    And users are sent to the version 1
    When the run plans a deploy of production
    Then it exits 0 with the plan "try 2, authorise, change 2 deploy"

  Scenario: production already runs what staging runs: nobody is asked
    Given the github forge
    And it holds the versions 1 to 2
    And cdeust must approve production
    And staging was changed by "2 deploy"
    And production was changed by "2 deploy"
    And users are sent to the version 2
    When the run plans a deploy of production
    Then it exits 0 with the plan ""

  # --- The way back: the version before, without waiting for a machine or a person ---

  Scenario Outline: <environment> goes back to the version that was live before
    Given the github forge
    And it holds the versions 1 to 4
    And staging was changed by "<staging>"
    And production was changed by "<production>"
    And users are sent to the version <users>
    When the run plans a rollback of <environment>
    Then it exits 0 with the plan "change <to> rollback, check <to>"

    Examples:
      | environment | staging                                          | production                       | users | to |
      | staging     | 1 deploy, 2 deploy, 3 deploy                     | 1 deploy                         | 1     | 2  |
      # Two returns in a row go two versions back, not to the version the first one left.
      | staging     | 1 deploy, 2 deploy, 3 deploy, 2 rollback         | 1 deploy                         | 1     | 1  |
      | staging     | 1 deploy, 2 deploy, 3 deploy, 2 deploy, 3 rollback | 1 deploy                       | 1     | 1  |
      | staging     | 1 deploy, 2 deploy, 1 rollback, 3 deploy         | 1 deploy                         | 1     | 1  |
      | staging     | 1 deploy, 2 deploy, 3 deploy, 1 deploy           | 1 deploy                         | 1     | 3  |
      | staging     | 1 deploy, 2 deploy, 1 rollback, 2 return         | 1 deploy                         | 1     | 1  |
      | production  | 4 deploy                                         | 1 deploy, 2 deploy, 3 deploy     | 3     | 2  |
      # A run stopped before its record: users decide what is live.
      | production  | 4 deploy                                         | 1 deploy, 2 deploy               | 3     | 2  |
      | production  | 4 deploy                                         | 1 deploy, 2 deploy, 3 deploy     | 2     | 1  |

  Scenario Outline: a breach names a commit: production goes back only when that takes it away: <case>
    Given the github forge
    And it holds the versions 1 to 3
    And main holds the commits "c1 c2 c3 c4"
    And the gate let "<passed>" through
    And production was changed by "1 deploy, 3 deploy"
    And users are sent to the version 3
    When the run plans a rollback of production, suspecting <commit>
    Then it exits 0 with the plan "<plan>"

    Examples:
      | case                                | commit | passed | plan                       |
      | the commit of the build             | c3     | c1 c2  | change 1 rollback, check 1 |
      | a commit before it                  | c2     | c1     | change 1 rollback, check 1 |
      | a commit after it                   | c4     | c1     |                            |
      | the version before holds it too     | c1     | c2     |                            |
      | the live version passed the gate    | c2     | c1 c3  |                            |

  Scenario Outline: a return decided about one version is not made from another: <case>
    Given the github forge
    And it holds the versions 1 to 3
    And production was changed by "1 deploy, 2 deploy, 3 deploy"
    And users are sent to the version <live>
    When the run plans a rollback of production, leaving 3
    Then <outcome>

    Examples:
      | case                         | live | outcome                                                            |
      | it is still the live one     | 3    | it exits 0 with the plan "change 2 rollback, check 2"              |
      | another return came before   | 2    | it exits 2, says "LIVE_CHANGED: v0.1.0-alpha.2" and changes nothing |

  Scenario: two returns decided about the same version make one
    Given the github forge
    And it holds the versions 1 to 3
    And production was changed by "1 deploy, 2 deploy, 3 deploy, 2 rollback"
    And users are sent to the version 2
    When the run applies "2 rollback", planned after 3 changes, for a rollback of production, leaving 3
    Then it exits 2, says "LIVE_CHANGED: v0.1.0-alpha.2" and changes nothing

  Scenario: a breach is not weighed against a version GitHub no longer has
    Given the github forge
    And it holds the versions 1 to 2
    And production was changed by "1 deploy, 2 deploy"
    And users are sent to the version 2
    And the version 2 is gone
    When the run plans a rollback of production, suspecting c2
    Then it exits 2, says "VERSION_UNKNOWN: v0.1.0-alpha.2" and changes nothing

  Scenario: a rehearsal goes back, then forward again, in staging
    Given the github forge
    And it holds the versions 1 to 2
    And staging was changed by "1 deploy, 2 deploy"
    When the run plans a rehearse of staging
    Then it exits 0 with the plan "change 1 rollback, change 2 return, check 1 2"

  # --- What is refused before anything is built or changed ---

  Scenario: the head of main is not deployed when the gate did not let it through
    Given the github forge
    When the run plans a deploy of staging
    Then it exits 2, says "GATE_NOT_PASSED: 6339000000000000000000000000000000000000" and changes nothing

  Scenario Outline: production is refused while GitHub would let anyone through: <case>
    A job that names an environment GitHub does not know creates it, open to all.
    Given the github forge
    And it holds the versions 1 to 1
    And staging was changed by "1 deploy"
    And "<approvers>" must approve production, and "" approved it in run 51
    When the run plans a deploy of production
    Then it exits 2, says "PRODUCTION_NOT_PROTECTED" and changes nothing

    Examples:
      | case                        | approvers |
      | no protection               |           |
      | somebody else must approve  | other     |

  Scenario: production has nothing to take
    Given the github forge
    And cdeust must approve production
    When the run plans a deploy of production
    Then it exits 2, says "NOTHING_IN_STAGING" and changes nothing

  Scenario Outline: there is no way back <case>
    Given the github forge
    And it holds the versions 1 to 2
    And staging was changed by "<staging>"
    And production was changed by "1 deploy, 2 deploy"
    When the run plans a <operation> of <environment>
    Then it exits 2, says "<refusal>" and changes nothing

    Examples:
      | case                               | operation | environment | staging            | refusal                         |
      | from an empty environment          | rollback  | staging     |                    | NO_PREVIOUS_VERSION: staging    |
      | from the first version             | rollback  | staging     | 1 deploy           | NO_PREVIOUS_VERSION: staging    |
      | from the first version, rehearsed  | rehearse  | staging     | 1 deploy           | NO_PREVIOUS_VERSION: staging    |
      | when users are sent nowhere        | rollback  | production  | 1 deploy           | NO_PREVIOUS_VERSION: production |
      | to rehearse on users               | rehearse  | production  | 1 deploy, 2 deploy | REHEARSAL_IN_PRODUCTION         |

  Scenario Outline: nobody is sent to a version that <fault>: <operation> of <environment>
    Given the github forge
    And it holds the versions 1 to 2
    And cdeust must approve production
    And staging was changed by "1 deploy, 2 deploy"
    And the version <number> <fault>
    When the run plans a <operation> of <environment>
    Then it exits 2, says "<refusal>" and changes nothing

    Examples:
      | operation | environment | number | fault            | refusal                              |
      | rollback  | staging     | 1      | can still change | VERSION_NOT_IMMUTABLE: v0.1.0-alpha.1 |
      | rollback  | staging     | 1      | lacks a file     | VERSION_INCOMPLETE: v0.1.0-alpha.1   |
      | rollback  | staging     | 1      | is gone          | VERSION_UNKNOWN: v0.1.0-alpha.1      |
      | rehearse  | staging     | 1      | can still change | VERSION_NOT_IMMUTABLE: v0.1.0-alpha.1 |
      | rehearse  | staging     | 2      | can still change | VERSION_NOT_IMMUTABLE: v0.1.0-alpha.2 |
      | deploy    | production  | 2      | can still change | VERSION_NOT_IMMUTABLE: v0.1.0-alpha.2 |

  Scenario: a version built from the head that can still change is not deployed
    Given the github forge
    And the version 3 was built from the head of main
    And the version 3 can still change
    When the run plans a deploy of staging
    Then it exits 2, says "VERSION_NOT_IMMUTABLE: v0.1.0-alpha.3" and changes nothing

  Scenario Outline: a job of the release starts again when GitHub gave it no answer, and for no refusal: <fault>
    Given the forge of a GitHub <fault>
    When the run plans a status of staging
    Then it exits 2, says "FORGE_REFUSED: status <status>" and changes nothing
    And <then> its job again

    Examples:
      | fault            | status | then           |
      | that answers 500 | 500    | GitHub starts  |
      | that answers 404 | 404    | nothing starts |

  # --- The changes ---

  Scenario: a deployment to staging is a record
    Given the github forge
    And it holds the versions 1 to 2
    And the version 3 was built from the head of main
    And staging was changed by "2 deploy"
    When the run applies "3 deploy" for a deploy of staging
    Then it exits 0 after 0 waits
    And staging was then changed by "2 deploy, 3 deploy"
    And no user is sent elsewhere
    And the log of the release says:
      | {"event":"release-live","environment":"staging","tag":"v0.1.0-alpha.3","reason":"deploy","commit":"6339000000000000000000000000000000000000","left":"v0.1.0-alpha.2"} |

  Scenario: a rehearsal leaves staging where it was, and both ways on the record
    Given the github forge
    And it holds the versions 1 to 2
    And staging was changed by "1 deploy, 2 deploy"
    When the run applies "1 rollback, 2 return" for a rehearse of staging
    Then it exits 0 after 0 waits
    And staging was then changed by "1 deploy, 2 deploy, 1 rollback, 2 return"

  Scenario: users are sent to a version the owner authorised, once GitHub serves it
    Given the github forge
    And it holds the versions 1 to 1
    And cdeust must approve production
    And cdeust approved production in this run
    And staging was changed by "1 deploy"
    And GitHub serves the new address after 3 waits
    When the run applies "1 deploy" for a deploy of production
    Then it exits 0 after 3 waits
    And production was then changed by "1 deploy"
    And users are then sent to the version 1, and away from ""
    And the log of the release says:
      | {"event":"release-not-served","tag":"v0.1.0-alpha.1"} |
      | {"event":"release-not-served","tag":"v0.1.0-alpha.1"} |
      | {"event":"release-not-served","tag":"v0.1.0-alpha.1"} |
      | {"event":"release-live","environment":"production","tag":"v0.1.0-alpha.1","reason":"deploy","commit":"6331000000000000000000000000000000000000","left":null} |

  Scenario: users who are sent nowhere any more can be sent to the same version again
    Given the github forge
    And it holds the versions 1 to 1
    And "cdeust" must approve production, and "cdeust" approved it in run 51
    And staging was changed by "1 deploy"
    And production was changed by "1 deploy"
    When the run applies "1 deploy" for a deploy of production
    Then it exits 0 after 0 waits
    And users are then sent to the version 1, and away from ""

  Scenario: a rollback of production sends users back, and marks the version they leave
    No approval is on this run: the version was authorised when it was deployed.
    Given the github forge
    And it holds the versions 1 to 2
    And production was changed by "1 deploy, 2 deploy"
    And users are sent to the version 2
    When the run applies "1 rollback" for a rollback of production
    Then it exits 0 after 0 waits
    And production was then changed by "1 deploy, 2 deploy, 1 rollback"
    And users are then sent to the version 1, and away from "2"

  Scenario: users who are not served the new version are no deployment, and the next run waits for them first
    The time limit of the job ends a wait that never does. The version is then marked, and not recorded.
    Given the github forge
    And it holds the versions 1 to 3
    And cdeust must approve production
    And cdeust approved production in this run
    And staging was changed by "3 deploy"
    And production was changed by "1 deploy, 2 deploy"
    And users are sent to the version 2
    And GitHub ends the job in the wait 299, before it serves the new address
    When the run applies "3 deploy" for a deploy of production
    Then the job was ended after 299 waits, each of them logged for the version 3
    And production was then changed by "1 deploy, 2 deploy"
    Given GitHub serves the address one wait into the next run
    When the run applies "3 deploy" for a deploy of production
    Then it exits 0 after 1 waits
    And production was then changed by "1 deploy, 2 deploy, 3 deploy"

  Scenario: the address is read until GitHub serves it
    Given the github forge
    And it holds the versions 1 to 2
    And production was changed by "1 deploy, 2 deploy"
    And users are sent to the version 2
    And GitHub serves the new address after 100 waits
    When the run applies "1 rollback" for a rollback of production
    Then it exits 0 after 100 waits
    And production was then changed by "1 deploy, 2 deploy, 1 rollback"

  Scenario Outline: production is not changed without the word of the owner in this run: <case>
    Given the github forge
    And it holds the versions 1 to 1
    And "cdeust" must approve production, and "<approvals>" approved it in run <run>
    And staging was changed by "1 deploy"
    When the run applies "1 deploy" for a deploy of production
    Then it exits 2, says "PRODUCTION_NOT_AUTHORISED" and changes nothing

    Examples:
      | case                | approvals | run |
      | nobody              |           | 51  |
      | somebody else       | other     | 51  |
      | in another run      | cdeust    | 5   |

  Scenario: what was authorised is no longer what is due
    Staging went back while the owner had not answered yet.
    Given the github forge
    And it holds the versions 1 to 2
    And "cdeust" must approve production, and "cdeust" approved it in run 51
    And staging was changed by "1 deploy, 2 deploy, 1 rollback"
    When the run applies "2 deploy" for a deploy of production
    Then it exits 2, says "PLAN_CHANGED" and changes nothing

  Scenario Outline: a run started again from its first job waits for a new approval: <case>
    GitHub keeps the approvals of the earlier attempts of a run.
    Given the github forge
    And it holds the versions 1 to 2
    And "cdeust" must approve production, and "<approvals>" approved it in run 51
    And staging was changed by "1 deploy, 2 deploy"
    And production was changed by "1 deploy"
    And users are sent to the version 1
    When the run plans a deploy of production
    Then the plan counts <counted> approvals of the owner
    When the run applies "2 deploy", planned after <counted> approvals, for a deploy of production
    Then it exits 2, says "PRODUCTION_NOT_AUTHORISED" and changes nothing

    Examples:
      | case                              | approvals     | counted |
      | nobody approved it                |               | 0       |
      | the owner approved it once before | cdeust        | 1       |
      | another account approved it too   | cdeust friend | 1       |

  Scenario: the second approval of a run is a new one
    Given the github forge
    And it holds the versions 1 to 2
    And "cdeust" must approve production, and "cdeust cdeust" approved it in run 51
    And staging was changed by "1 deploy, 2 deploy"
    And production was changed by "1 deploy"
    And users are sent to the version 1
    When the run applies "2 deploy", planned after 1 approvals, for a deploy of production
    Then users are then sent to the version 2, and away from ""

  Scenario Outline: what the owner approved is approved once: <case>
    GitHub keeps the approval of a run for as long as the run, and lets anyone who can write start one of its jobs again.
    Given the github forge
    And it holds the versions 1 to 2
    And "cdeust" must approve production, and "cdeust" approved it in run 51
    And staging was changed by "1 deploy, 2 deploy"
    And production was changed by "<production>"
    And users are sent to the version 1
    When the run applies "2 deploy", planned after <planned>, for a deploy of production
    Then it exits 2, says "AUTHORISATION_USED" and changes nothing

    Examples:
      | case                                        | production                       | planned   |
      | the run deployed it, then users went back   | 1 deploy, 2 deploy, 1 rollback   | 1 change  |
      | the records are fewer than the owner saw    | 1 deploy                         | 2 changes |

  Scenario: a mark another run left behind takes nothing from the word of the owner
    Given the github forge
    And it holds the versions 1 to 3
    And "cdeust" must approve production, and "cdeust" approved it in run 51
    And staging was changed by "3 deploy"
    And production was changed by "1 deploy"
    And users are sent to the version 2
    When the run applies "3 deploy", planned after 1 change, for a deploy of production
    Then it exits 0 after 0 waits
    And production was then changed by "1 deploy, 2 deploy, 3 deploy"

  Scenario: the plan of production says how many changes the owner is asked after
    Given the github forge
    And it holds the versions 1 to 2
    And cdeust must approve production
    And staging was changed by "2 deploy"
    And production was changed by "1 deploy, 2 deploy, 1 rollback"
    And users are sent to the version 1
    When the run plans a deploy of production
    Then it exits 0 with the output {"build":null,"tries":["v0.1.0-alpha.2"],"authorise":true,"changes":[{"tag":"v0.1.0-alpha.2","reason":"deploy"}],"checks":[],"since":3,"approvals":0}

  Scenario: a second attempt finds the version live, and does nothing
    Given the github forge
    And the version 3 was built from the head of main
    And staging was changed by "3 deploy"
    When the run applies "3 deploy" for a deploy of staging
    Then it exits 0 after 0 waits
    And staging was then changed by "3 deploy"
    And the log of the release says:
      | {"event":"release-nothing-due","environment":"staging"} |

  Scenario Outline: a run stopped before its record: the next one writes it first: <case>
    Given the github forge
    And it holds the versions 1 to 3
    And cdeust must approve production
    And staging was changed by "<staging> deploy"
    And production was changed by "1 deploy, 2 deploy"
    And users are sent to the version <staging>
    When the run applies "<staging> deploy" for a deploy of production
    Then it exits 0 after 0 waits
    And production was then changed by "1 deploy, 2 deploy, <staging> <reason>"
    And the log of the release says:
      | {"event":"release-caught-up","environment":"production","tag":"v0.1.0-alpha.<staging>","reason":"<reason>"} |
      | {"event":"release-nothing-due","environment":"production"}                                                  |

    Examples:
      | case                   | staging | reason   |
      | users were sent on     | 3       | deploy   |
      | users were sent back   | 1       | rollback |

  # --- Status ---

  Scenario: the status says what is live, what was before it, and tries the live version again
    Given the github forge
    And it holds the versions 1 to 3
    And staging was changed by "1 deploy, 3 deploy"
    And production was changed by "1 deploy, 2 deploy"
    And users are sent to the version 2
    When the run plans a status of staging
    Then it exits 0 with the plan "check 3"
    And the log of the release ends with:
      | {"event":"release-status","environment":"staging","live":"v0.1.0-alpha.3","previous":"v0.1.0-alpha.1","recorded":"v0.1.0-alpha.3","fault":null}    |
      | {"event":"release-status","environment":"production","live":"v0.1.0-alpha.2","previous":"v0.1.0-alpha.1","recorded":"v0.1.0-alpha.2","fault":null} |

  Scenario: the status of an environment where nothing was deployed
    Given the github forge
    When the run plans a status of production
    Then it exits 0 with the plan ""
    And the log of the release ends with:
      | {"event":"release-status","environment":"staging","live":null,"previous":null,"recorded":null,"fault":null}    |
      | {"event":"release-status","environment":"production","live":null,"previous":null,"recorded":null,"fault":null} |

  Scenario Outline: the status fails when <case>, and a deployment goes on
    Given the github forge
    And it holds the versions 1 to 2
    And the version 3 was built from the head of main
    And staging was changed by "2 deploy"
    And production was changed by "1 deploy"
    And users are sent to the version <users>
    And the version <number> <fault>
    When the run plans a status of staging
    Then it exits 1 with the plan "check 2"
    And the log of the release ends with:
      | {"event":"release-status","environment":"staging","live":"v0.1.0-alpha.2","previous":null,"recorded":"v0.1.0-alpha.2","fault":<staging>}    |
      | {"event":"release-status","environment":"production","live":"v0.1.0-alpha.<users>","previous":<previous>,"recorded":"v0.1.0-alpha.1","fault":<production>} |
    When the run plans a deploy of staging
    Then it exits 0 with the plan "try 3, change 3 deploy"

    Examples:
      | case                                      | users | number | fault            | staging                                  | previous         | production                             |
      | the live version can still change         | 1     | 2      | can still change | "VERSION_NOT_IMMUTABLE: v0.1.0-alpha.2"  | null             | null                                   |
      | the live version of the users is gone     | 1     | 1      | is gone          | null                                     | null             | "VERSION_UNKNOWN: v0.1.0-alpha.1"      |

  Scenario: the status fails when users are on a version no record names
    Given the github forge
    And it holds the versions 1 to 2
    And production was changed by "1 deploy"
    And users are sent to the version 2
    When the run plans a status of production
    Then it exits 1 with the plan "check 2"

  # --- The host ---

  Scenario Outline: the jobs run nowhere but on main of this repository, for what the workflow can ask: <name>
    Given the github forge
    When the job "<job>" runs with <name> set to "<value>"
    Then it exits 2, says "<refusal>" and changes nothing

    Examples:
      | job        | name                    | value                                                                    | refusal                               |
      | plan       | GITHUB_WORKFLOW_REF     | cdeust/architect-os/.github/workflows/release.yml@refs/heads/next        | HOST_REFUSED: GITHUB_WORKFLOW_REF     |
      | plan       | GITHUB_WORKFLOW_REF     | cdeust/architect-os/.github/workflows/watch.yml@refs/heads/main          | HOST_REFUSED: GITHUB_WORKFLOW_REF     |
      | plan       | GITHUB_REPOSITORY_OWNER | other                                                                    | HOST_REFUSED: GITHUB_REPOSITORY_OWNER |
      | plan       | GITHUB_SHA              | 0123456789abcdef0123456789abcdef0123456                                  | HOST_REFUSED: GITHUB_SHA              |
      | plan       | GITHUB_SHA              | 0123456789abcdef0123456789abcdef012345678                                | HOST_REFUSED: GITHUB_SHA              |
      | plan       | GITHUB_SHA              | x0123456789abcdef0123456789abcdef01234567                                | HOST_REFUSED: GITHUB_SHA              |
      | plan       | GITHUB_RUN_ID           | 5x                                                                       | HOST_REFUSED: GITHUB_RUN_ID           |
      | plan       | GITHUB_RUN_ID           | x5                                                                       | HOST_REFUSED: GITHUB_RUN_ID           |
      | plan       | GITHUB_OUTPUT           |                                                                          | HOST_REFUSED: GITHUB_OUTPUT           |
      | plan       | GH_TOKEN                |                                                                          | HOST_REFUSED: GH_TOKEN                |
      | plan       | OPERATION               | destroy                                                                  | HOST_REFUSED: OPERATION               |
      | plan       | ENVIRONMENT             | everywhere                                                               | HOST_REFUSED: ENVIRONMENT             |
      | plan       | SUSPECT                 | main                                                                     | HOST_REFUSED: SUSPECT                 |
      | plan       | FROM                    | latest                                                                   | HOST_REFUSED: FROM                    |
      | apply      | PLAN                    | {'changes':[],'since':0,'approvals':0} | HOST_REFUSED: PLAN                    |
      | apply      | PLAN                    | {'changes':[{'tag':'v0.1.0-alpha.1','reason':'deploy'}]}                 | HOST_REFUSED: PLAN                    |
      | apply      | PLAN                    | {'changes':[{'tag':'v0.1.0-alpha.1','reason':'deploy'}],'since':-1,'approvals':0} | HOST_REFUSED: PLAN                    |
      | apply      | PLAN                    | {'changes':[{'tag':'latest','reason':'deploy'}],'since':0,'approvals':0} | HOST_REFUSED: PLAN                    |
      | apply      | PLAN                    | not JSON                                                                 | HOST_REFUSED: PLAN                    |
      | apply      | PLAN                    |                                                                          | HOST_REFUSED: PLAN                    |
      | apply now  | SUSPECT                 |                                                                          | JOB_UNKNOWN                           |
      | destroy    | SUSPECT                 |                                                                          | JOB_UNKNOWN                           |
      | pl an      | SUSPECT                 |                                                                          | JOB_UNKNOWN                           |
      | app ly     | SUSPECT                 |                                                                          | JOB_UNKNOWN                           |

  Scenario Outline: the control bands and the thread of an incident may start them, from main: <file>
    Given the github forge
    When the job "plan" runs with GITHUB_WORKFLOW_REF set to "cdeust/architect-os/.github/workflows/<file>@refs/heads/main"
    Then it exits 0 with the plan ""

    Examples:
      | file       |
      | bands.yml  |
      | oncall.yml |

  Scenario: an error nobody foresaw says nothing of the host
    Given the github forge
    When the job "plan" runs with GITHUB_OUTPUT set to "/nowhere/output"
    Then the release exits 3 and says "RELEASE_ERROR"

  Scenario: the real host reads the clock and waits three seconds
    Then the host of the process reads the time, then waits 3 s
