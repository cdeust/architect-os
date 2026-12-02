Feature: The descriptive file tools/deliver/deliver.json (its schema, the committed copy, and every broken copy)
  How the delivery command works on this host, whatever it delivers to: where it writes, the host variables it gives
  to git and to the client of the forge, the cadence of its questions. What a delivery is told of one repository is the
  description of its target (packages/sandbox/features/delivery-target.feature, tools/deliver/features/target.feature).

  Rule: the committed file loads

    Scenario: the file committed in this repository is accepted by the schema
      When the committed deliver config is loaded
      Then the deliver config is accepted
      And the accepted deliver config writes the gate to "reports/deliver-gate.log" and its log to "${state}/deliveries.jsonl", and asks the forge every 30 seconds, 6 times for a pull request
      And the committed deliver config names the section of its design
      And the committed deliver config says what its environment key is
      And the committed deliver config gives the host variables of git and of the forge client

    Scenario: the base form of these scenarios is accepted
      Given a deliver config of the base form
      When the deliver config is parsed
      Then the deliver config is accepted

  Rule: a copy at the edge of a rule is accepted

    Scenario Outline: a value at the edge
      Given a deliver config of the base form
      And the deliver config field "<field>" is set to '<value>'
      When the deliver config is parsed
      Then the deliver config is accepted

      Examples:
        | field          | value                                                  |
        | gateLog        | "reports/a"                                                    |
        | log            | "${state}/a"                                            |
        | log            | "${state}/a.b/c"                                        |
        | pollSeconds    | 1                                                      |
        | pollSeconds    | 300                                                    |
        | pullRequestPolls | 1                                                    |
        | pullRequestPolls | 20                                                   |
        | environment    | ["PATH"]                                               |
        | environment    | ["GITHUB_TOKEN","SSH_AUTH_SOCK","XDG_CONFIG_HOME","TMPDIR"] |
        | environment    | ["PATH","HOME","LANG","LC_ALL","LC_CTYPE","TMPDIR","SSH_AUTH_SOCK","XDG_CONFIG_HOME","GH_TOKEN","GITHUB_TOKEN"] |

  Rule: a broken copy is refused, and the reason names the field

    Scenario: a key that is unknown
      Given a deliver config of the base form
      And the deliver config field "extra" is set to '1'
      When the deliver config is parsed
      Then the deliver config is refused with a reason holding "Unrecognized key"

    Scenario Outline: a key that is missing
      Given a deliver config of the base form
      And the deliver config field "<field>" is removed
      When the deliver config is parsed
      Then the deliver config is refused with a reason holding "$.<field>"

      Examples:
        | field          |
        | description    |
        | environment    |
        | gateLog        |
        | log            |
        | pollSeconds    |
        | pullRequestPolls |

    Scenario Outline: a value that breaks a rule
      Given a deliver config of the base form
      And the deliver config field "<field>" is set to '<value>'
      When the deliver config is parsed
      Then the deliver config is refused with a reason holding "<reason>"

      Examples:
        | field          | value                          | reason                                             |
        | description    | ""                             | $.description                                      |
        | gateLog        | "state/other"                  | $.gateLog the gate log is a filename under reports/ |
        | gateLog        | "reports/nested/child"         | $.gateLog the gate log is a filename under reports/ |
        | gateLog        | ""                             | $.gateLog                                          |
        | gateLog        | "/reports/gate.log"            | $.gateLog the gate log is a filename under reports/            |
        | gateLog        | "../gate.log"                  | $.gateLog the gate log is a filename under reports/            |
        | gateLog        | "reports\\\\gate.log"          | $.gateLog the gate log is a filename under reports/            |
        | log            | ""                             | $.log the log path starts with ${state}/            |
        | log            | "/var/log/deliveries.jsonl"    | $.log the log path starts with ${state}/            |
        | log            | "$HOME/a"                      | $.log the log path starts with ${state}/            |
        | log            | "${state}"                      | $.log the log path starts with ${state}/            |
        | log            | "x${state}/a"                   | $.log the log path starts with ${state}/            |
        | log            | "${state}/../a"                 | $.log the log path has only ordinary components                       |
        | log            | "${state}/a/.."                 | $.log the log path has only ordinary components                       |
        | log            | 1                              | $.log                                              |
        | environment    | []                             | $.environment                                      |
        | environment    | ["PATH","HOME","LANG","LC_ALL","LC_CTYPE","TMPDIR","SSH_AUTH_SOCK","XDG_CONFIG_HOME","GH_TOKEN","GITHUB_TOKEN","PATH"] | $.environment the variables are all different |
        | environment    | ["PATH","PATH"]                | $.environment the variables are all different      |
        | environment    | "PATH"                         | $.environment                                      |
        | environment    | [1]                            | $.environment.0                                    |
        | environment    | [""]                           | $.environment.0                                    |
        | environment    | ["path"]                       | $.environment.0                                    |
        | environment    | ["1A"]                         | $.environment.0                                    |
        | environment    | ["_A"]                         | $.environment.0                                    |
        | environment    | ["A-B"]                        | $.environment.0                                    |
        | environment    | ["A B"]                        | $.environment.0                                    |
        | environment    | ["A=1"]                        | $.environment.0                                    |
        | environment    | ["A\\n"]                       | $.environment.0                                    |
        | environment    | ["A"]                          | $.environment.0                                    |
        | environment    | ["LD_PRELOAD"]                 | $.environment.0                                    |
        | environment    | ["PATH","DYLD_INSERT_LIBRARIES"] | $.environment.1                                  |
        | environment    | ["GIT"]                        | $.environment.0                                    |
        | environment    | ["constructor"]                | $.environment.0                                    |
        | environment    | ["GIT_DIR"]                    | $.environment.0                                    |
        | environment    | ["PATH","GIT_"]                | $.environment.1                                    |
        | environment    | ["PATH","GIT_CONFIG_COUNT"]    | $.environment.1                                    |
        | pollSeconds    | 0                              | $.pollSeconds                                      |
        | pollSeconds    | 301                            | $.pollSeconds                                      |
        | pullRequestPolls | 0                            | $.pullRequestPolls                                 |
        | pullRequestPolls | 21                           | $.pullRequestPolls                                 |
        | pullRequestPolls | 1.5                          | $.pullRequestPolls                                 |

  Rule: the reason of a copy with two faults holds both, one after the other

    Scenario: two faults
      Given a deliver config of the base form
      And the deliver config field "gateLog" is set to '"state/other"'
      And the deliver config field "pollSeconds" is set to '0'
      When the deliver config is parsed
      Then the deliver config is refused with the reason "$.gateLog the gate log is a filename under reports/; $.pollSeconds Too small: expected number to be >=1"

  Rule: a key of a target description is refused: the file says nothing of a repository

    Scenario Outline: the key "<field>" of a target, in this file
      Given a deliver config of the base form
      And the deliver config field "<field>" is set to '<value>'
      When the deliver config is parsed
      Then the deliver config is refused with a reason holding 'Unrecognized key: "<field>"'

      Examples:
        | field            | value                                |
        | repository       | "cdeust/architect-os"                |
        | remote           | "origin"                             |
        | destination      | "main"                               |
        | workPrefix       | "deliver/"                           |
        | pullRequestTitle | "Deliver the step ${name}"           |
        | trialPrefix      | "sentinel/gate-1a-"                  |
        | appendOnly       | []                                   |
        | requires         | {"gate":{"command":["npm","test"]}}  |
        | workflow         | "gate"                               |
        | requiredJobs     | ["gate-linux"]                       |
        | jobDependencies  | {}                                   |
        | gateCommand      | ["npm","run","gate"]                 |
        | ciAttempts       | 6                                    |
        | ciPolls          | 90                                   |
