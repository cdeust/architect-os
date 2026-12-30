Feature: The target description of this repository, tools/deliver/targets/architect-os.json (the committed file, and the jobs a delivery to it requires)
  The schema of a target description and every broken copy are in packages/sandbox/features/delivery-target.feature.
  Here: the file this repository commits, read as the delivery reads it, and what its required jobs make of a run.

  Rule: the committed file loads

    Scenario: the target description committed in this repository is accepted by the schema
      When the committed target description is loaded
      Then the target description is accepted
      And the accepted target description asks for a pull request on "cdeust/architect-os" to "main" from a branch under "deliver/", titled "Deliver the step ${name}", by the remote "origin"
      And the accepted target description requires the gate "npm run gate" and the jobs "gate / gate-linux" of the workflow "gate-push"
      And the committed target description names the section of its design

    Scenario: the committed file writes each of its three requirements: the checks of the step, its gate, its CI
      When the committed target description is loaded
      Then the accepted target description declares a gate and a CI
      And the accepted target description requires the checks of the step, in this order:
        | name      | command                                        |
        | compile   | node ${launcher}/change-check.mjs compile      |
        | scenarios | node ${launcher}/change-check.mjs scenarios    |
        | witness   | node ${launcher}/change-check.mjs witness      |

    # expected because: the three checks keep the time budget measured at §451; Gate no longer defines replay lanes
    Scenario: each check of the committed file retains its approved time limit
      When the committed target description is loaded
      Then each check the accepted target description requires is limited to 1920 seconds

    Scenario Outline: a broken copy of a check of the committed file is refused: <case>
      When the committed target description is loaded
      And the target description field "requires.step.checks.0.<field>" is set to '<value>'
      And the target description is parsed
      Then the target description is refused with a reason holding "<reason>"

      Examples:
        | case                            | field        | value                                             | reason                                      |
        | another program of the launcher | command      | ["node","${launcher}/src/step.ts","compile"]      | ${launcher} is only for                     |
        | a check the program has not     | command      | ["node","${launcher}/change-check.mjs","mutants"] | ${launcher} is only for                     |
        | a command that is one text      | command      | "node change-check.mjs"                           | requires.step.checks                        |
        | no time                         | limitSeconds | 0                                                 | requires.step.checks                        |
        | a name with a space             | name         | "the compile"                                     | requires.step.checks                        |

    Scenario: this repository requires its delivery App before any trial or delivery push
      When the committed target description is loaded
      Then the accepted target description requires the identity '{"app":"aos-livraison-cdeust"}'

    Scenario: a legacy description without an identity still selects the operator
      When the committed target description is loaded
      And the target description field "requires.identity" is removed
      And the target description is parsed
      Then the target description is accepted
      And the accepted target description requires the identity '"operator"'

    # expected because: journal §336, the loop on GitHub believes the merge and the approval of the operators this
    # file declares, by the numeric identifier of their account: here the owner of the repository
    Scenario: the committed file declares its operators by the identifier of their account
      When the committed target description is loaded
      Then the target description is accepted
      And the accepted target description declares the operators "3167767"

    Scenario: a broken copy of the committed file is refused with the reason of the schema
      When the committed target description is loaded
      And the target description field "requires.ci.jobs" is set to '[]'
      And the target description is parsed
      Then the target description is refused with a reason holding "$.requires.ci.jobs"

  Rule: the required jobs and their declared dependencies judge a run

    Scenario Outline: disjoint families and explicit shared dependencies keep their original outcomes
      Given a target description of the base form
      And the Linux and macOS families of the target description use "lane-linux-" and "lane-mac-" in "<order>" order with a shared preflight
      When the target description is parsed
      Then the target description is accepted
      And the accepted target description judges the names "gate-linux, gate-macos, preflight, lane-linux-1:m, lane-mac-1:r, custom, lane-other-1:r" with "<failed>" failing as "<state>"

      Examples:
        | order       | failed       | state  |
        | Linux first | custom       | green  |
        | macOS first | lane-other-1:r | green  |
        | Linux first | preflight    | failed |
        | macOS first | lane-mac-1:r | failed |

    Scenario: fixed-only aggregates can share a declared producer
      Given a target description of the base form
      And the target description field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["preflight"]},"gate-macos":{"admissionStep":"Check","producers":["preflight","local-mac"]}}'
      When the target description is parsed
      Then the target description is accepted
      And the accepted target description judges the names "gate-linux, gate-macos, preflight, local-mac, custom" with "custom" failing as "green"
      And the accepted target description judges the names "gate-linux, gate-macos, preflight, local-mac, custom" with "preflight" failing as "failed"

    Scenario: a required leaf job can also be an explicitly named upstream
      Given a target description of the base form
      And the target description field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["gate-macos"],"plannedProducers":[{"prefix":"lane-","suffixes":[":m"]}]}}'
      When the target description is parsed
      Then the target description is accepted
      And the accepted target description judges the names "gate-linux, gate-macos, lane-1:m, custom" with "custom" failing as "green"
      And the accepted target description judges the names "gate-linux, gate-macos, lane-1:m, custom" with "gate-macos" failing as "failed"

    Scenario Outline: numeric lane text must still produce one distinct full name per slot in the actual run
      Given a target description of the base form
      And the target description field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["preflight"],"plannedProducers":[{"prefix":"custom2-","suffixes":<suffixes>}]}}'
      When the target description is parsed
      Then the target description is accepted
      And the accepted target description judges <lanes> numbered lanes with "<observations>" as "<state>"

      Examples:
        | suffixes     | lanes | observations | state  |
        | ["x","1x"]   | 10    | all jobs     | green  |
        | ["x","1x"]   | 11    | all jobs     | failed |
        | ["1x","x"]   | 11    | all jobs     | failed |
        | ["x","1x"]   | 11    | unique names | failed |
        | ["x","-1x"]  | 11    | all jobs     | green  |

    Scenario: the committed Linux check ignores the macOS job, which main requires of the pull request, and an unrelated job, but reserves the complete prefix of each Linux division
      When the committed target description is loaded
      Then the target description is accepted
      And the accepted target description judges the names "gate / gate-linux, gate / gate-macos, gate / gate-linux-plan, gate / gate-linux-evidence, gate / gate-linux-units, gate / gate-linux-proof / proof, gate / gate-linux-record, gate / gate-linux-admission, gate / gate-linux-cucumber-1, gate / gate-linux-first-1 / work, gate / gate-linux-lane-1 / work, gate / gate-linux-unit-1 / work, gate / sign, gate-linux, gate-macos, custom" with "custom" failing as "green"
      And the accepted target description judges the names "gate / gate-linux, gate / gate-macos, gate / gate-linux-plan, gate / gate-linux-evidence, gate / gate-linux-units, gate / gate-linux-proof / proof, gate / gate-linux-record, gate / gate-linux-admission, gate / gate-linux-cucumber-1, gate / gate-linux-first-1 / work, gate / gate-linux-lane-1 / work, gate / gate-linux-unit-1 / work, gate / sign, gate-linux, gate-macos, custom" with "gate / gate-macos" failing as "green"
      And the accepted target description judges the names "gate / gate-linux, gate / gate-macos, gate / gate-linux-plan, gate / gate-linux-evidence, gate / gate-linux-units, gate / gate-linux-proof / proof, gate / gate-linux-record, gate / gate-linux-admission, gate / gate-linux-cucumber-1, gate / gate-linux-first-1 / work, gate / gate-linux-lane-1 / work, gate / gate-linux-unit-1 / work, gate / sign, gate-linux, gate-macos, custom" with "gate / gate-linux" failing as "failed"
      And the accepted target description judges the names "gate / gate-linux, gate / gate-macos, gate / gate-linux-plan, gate / gate-linux-evidence, gate / gate-linux-units, gate / gate-linux-proof / proof, gate / gate-linux-record, gate / gate-linux-admission, gate / gate-linux-cucumber-1, gate / gate-linux-first-1 / work, gate / gate-linux-lane-1 / work, gate / gate-linux-unit-1 / work, gate / gate-linux-lane-custom, gate / sign, gate-linux, gate-macos, custom" with "custom" failing as "failed"

    Scenario: the committed aggregate binds the Linux producers and the families the run plans to its admission step
      When the committed target description is loaded
      Then the committed Linux gate requires the jobs that plan its work, the proof of the decisions, its admission and the four divisions the run planned at "Require all producers"

  Rule: the committed example of a third-party target is a description an operator writes on the host

    Scenario: the committed example loads as a description read on the host: one check of the step, no gate, no CI
      When the committed example of a third-party target description is loaded, as read on the host
      Then the target description is accepted
      And the accepted target description asks for a pull request on "example-owner/example-repository" to "main" from a branch under "aos/", titled "Step ${name}", by the remote "origin"
      And the accepted target description requires, written out, '{"step":{"outcome":"passed","checks":["test"]},"gate":"none","ci":"none","identity":"operator"}'
      And the accepted target description keeps no append-only file
      And the committed example names the section of its design

    Scenario: a copy of the example that declares a gate command is refused: it is read on the host
      When the committed example of a third-party target description is loaded, as read on the host
      And the target description field "requires.gate" is set to '{"command":["npm","test"]}'
      And the target description is parsed as a description read on the host
      Then the target description is refused with a reason holding "TARGET_GATE_OUTSIDE_LAUNCHER"

    Scenario Outline: a broken copy of the example is refused: <field> as <value>
      When the committed example of a third-party target description is loaded, as read on the host
      And the target description field "<field>" is set to '<value>'
      And the target description is parsed as a description read on the host
      Then the target description is refused with a reason holding '<reason>'

      Examples:
        | field                | value                    | reason                                                      |
        | appendOnly           | ["CHANGELOG.md"]         | $.appendOnly append-only paths need the base a gate names   |
        | requires.ci          | "no"                     | $.requires.ci a requirement is "none" or its declaration   |
        | requires.step.checks | []                       | $.requires.step.checks                                      |
        | requires.step.checks | [{"name":"test","command":[],"limitSeconds":600}] | $.requires.step.checks.0                 |
        | requires.step.checks | [{"name":"test","command":["npm","test"]}]        | $.requires.step.checks.0                 |
        | repository           | "example-repository"     | $.repository                                                |

    Scenario: a copy of the example with a key left out is refused: a requirement is never silent
      When the committed example of a third-party target description is loaded, as read on the host
      And the target description field "requires.ci" is removed
      And the target description is parsed as a description read on the host
      Then the target description is refused with a reason holding "$.requires.ci"

  Rule: the committed example of a target that names a fork loads, and its broken copies do not

    Scenario: the example names the fork, its remote, the author, what is published and the check to replay
      When the committed example of a target that names a fork is loaded, as read on the host
      Then the target description is accepted
      And the accepted target description publishes, written out, '{"repository":"example-operator/example-repository","remote":"fork","author":{"name":"Example Operator","email":"operator@example.invalid"},"content":"change","checks":[{"name":"test","command":["npm","test"],"limitSeconds":600}]}'

    Scenario Outline: a broken copy of that example is refused: <field> as <value>
      When the committed example of a target that names a fork is loaded, as read on the host
      And the target description field "<field>" is set to '<value>'
      And the target description is parsed as a description read on the host
      Then the target description is refused with a reason holding '<reason>'

      Examples:
        | field                  | value                                | reason                    |
        | publication.repository | "example-owner/example-repository"   | $.publication.repository  |
        | publication.remote     | "origin"                             | $.publication.remote      |
        | publication.content    | "everything"                         | $.publication.content     |
        | publication.author     | {"name":"Example Operator"}          | $.publication.author      |

  Rule: hostTarget reads an operator-written target description from the host filesystem

    Scenario: hostTarget accepts a valid host target file and returns its exact SHA-256
      When hostTarget reads a valid host target file
      Then hostTarget accepted the target with its exact SHA-256

    Scenario Outline: hostTarget refuses a host target file that is <kind>
      When hostTarget reads a host target file that is "<kind>"
      Then hostTarget refused the target with exact reason "the target description cannot be read"

      Examples:
        | kind          |
        | missing       |
        | not JSON      |
        | invalid UTF-8 |

    Scenario: hostTarget refuses a host target file declaring a gate
      When hostTarget reads a host target file that is "declaring a gate"
      Then hostTarget refused the target with reason prefix "the target description is refused: " and holding "TARGET_GATE_OUTSIDE_LAUNCHER"
