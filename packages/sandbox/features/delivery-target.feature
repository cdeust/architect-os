Feature: The description of a delivery target (packages/sandbox/src/launcher-delivery-target.ts): its schema, its two readings, and every broken copy
  What a delivery to one repository is told: the repository and its destination, the names of its branches, the gate
  and the continuous integration it requires, its append-only files. How the command works on the host, whatever the
  target, is another file (tools/deliver/deliver.json, tools/deliver/features/config.feature). The description of this
  repository is tools/deliver/targets/architect-os.json (tools/deliver/features/target.feature loads it).

  Each requirement of a delivery is written: the checks of the Step, the gate, the continuous integration. One the
  description does not make is "none", never a key left out. Two keys are the exception, each on its own: the identity
  of the delivery, left out, is "operator", what a delivery did before the key existed (docs/design/journal/213.md),
  and the skills of the target, left out, are "none" (docs/design/journal/222.md), so that a description written
  before them keeps its bytes, its SHA-256 and its receipts. A gate command is a program the delivery runs on the host,
  outside any sandbox, in a tree a session wrote: only a description the commit of the launcher records may declare
  one. The schema has two readings, each its own entry point: the one of the launcher, which the reader of the
  launcher's object store alone imports in production (features/arch/guard.feature holds the rule), and the one of a
  description an operator wrote on the host (packages/sandbox/src/delivery-target.ts), whose schema holds no gate:
  whatever is written there but "none" is refused, TARGET_GATE_OUTSIDE_LAUNCHER. Unless a scenario says the description
  is read on the host, it is parsed as the launcher's.

  Rule: a planning read says what judges the change before delivery (docs/design/journal/280.md)

    Scenario Outline: the planning read of <target> says the gate is <gated> and splits its checks
      When the planning read of <target> is taken
      Then the planning read says the gate is <gated>, with the declared checks "<declared>" and the names alone "<alone>"

      Examples:
        | target                                            | gated  | declared                    | alone |
        | the launcher's own target                         | judged | compile, scenarios, witness | none  |
        | a host description declaring "test" naming "lint" | absent | test                        | lint  |
        | a host description requiring no check             | absent | none                        | none  |

  Rule: what a description demands of the delivery is read from its fields, never its gate command (journal, §287)

    Scenario Outline: a description that requires <case> demands it of the delivery
      The report of a step says what the admitted description asks of the delivery: a gate or none, and which jobs of
      which workflow, or none. The command of a gate is never read.

      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '<gate>'
      And the delivery target field "requires.ci" is set to '<ci>'
      And the delivery target field "appendOnly" is set to '[]'
      When the demands of the delivery target on the delivery are read
      Then the delivery target demands '<demands>'

      Examples:
        | case                      | gate                                 | ci                                                                    | demands                                                        |
        | a gate and two jobs       | {"command":["npm","run","gate"]}     | {"workflow":"gate","jobs":["gate-linux","gate-macos"],"attempts":6,"polls":90} | {"gate":"declared","ci":{"workflow":"gate","jobs":["gate-linux","gate-macos"]}} |
        | no gate and one job       | "none"                               | {"workflow":"ci","jobs":["test"],"attempts":1,"polls":1}             | {"gate":"none","ci":{"workflow":"ci","jobs":["test"]}}         |
        | a gate and no integration | {"command":["npm","run","gate"]}     | "none"                                                                | {"gate":"declared","ci":"none"}                                |
        | neither                   | "none"                               | "none"                                                                | {"gate":"none","ci":"none"}                                    |

    Scenario: a broken description demands nothing of the delivery, it is refused with its reason
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"sometimes"'
      When the demands of the delivery target on the delivery are read
      Then the demands of the delivery target are refused with a reason holding "requires.gate"

  Rule: the base form is accepted

    Scenario: the base form of these scenarios is accepted
      Given a delivery target of the base form
      When the delivery target is parsed
      Then the delivery target is accepted

  Rule: an optional dependency declaration binds a required aggregate to unique leaf jobs

    Scenario Outline: conflicting or incomplete declarations are refused
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "requires.ci.dependencies"

      Examples:
        | value                                                               |
        | {"unknown":{"admissionStep":"Check","producers":["a"]}}             |
        | {"gate-linux":{"admissionStep":"Check","producers":["gate-linux"]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a","a"]}}      |
        | {"gate-linux":{"admissionStep":"Check","producers":[]}}             |
        | {"gate-linux":{"admissionStep":"","producers":["a"]}}               |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"","suffixes":["x"]}]}}          |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":[]}]}}           |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x","x"]}]}}    |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["a","b","c","d","e"]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[]}}                                     |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":{"prefix":"p-","suffixes":["x"]}}}       |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":[1]}]}}       |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"],"mayBeEmpty":true}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]},{"prefix":"p-q-","suffixes":["x"]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-"}]}}                         |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"suffixes":["x"]}]}}                      |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"],"extra":1}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["p-a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]}]}}      |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"gate-","suffixes":["x"]}]}}     |

    Scenario Outline: a dependency conflict identifies its specific cause
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "<reason>"

      Examples:
        | value | reason |
        | {"gate-linux":{"admissionStep":"Check","producers":["a","a"]}} | the producers are all different |
        | {"gate-linux":{"admissionStep":"Check","producers":["a","gate-macos"]},"gate-macos":{"admissionStep":"Check","producers":["b"]}} | an aggregate must be required and its producers must be leaf jobs |
        | {"gate-linux":{"admissionStep":"Check","producers":["p-a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]}]}} | planned family prefixes must be disjoint from other families and fixed jobs |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"gate-m","suffixes":["x"]}]}} | planned family prefixes must be disjoint from other families and fixed jobs |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x","x"]}]}} | the suffixes are all different |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"lane-","suffixes":["x"]}]},"gate-macos":{"admissionStep":"Check","producers":["lane-preflight"]}} | planned family prefixes must be disjoint from other families and fixed jobs |
        | {"gate-macos":{"admissionStep":"Check","producers":["lane-preflight"]},"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"lane-","suffixes":["x"]}]}} | planned family prefixes must be disjoint from other families and fixed jobs |

    Scenario Outline: a suffix of a planned family is a label or nothing: <case>
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]}]}}'
      And the delivery target field "requires.ci.dependencies.gate-linux.plannedProducers.0.suffixes" is set to <suffixes>
      When the delivery target is parsed
      Then the delivery target is <verdict>

      Examples:
        | case                | suffixes                              | verdict                                                                                     |
        | nothing             | '[""]'                                | accepted                                                                                    |
        | 64 characters       | a list of one string of 64 characters | accepted                                                                                    |
        | 65 characters       | a list of one string of 65 characters | refused with a reason holding "a suffix is at most 64 characters, none a control character" |
        | a control character | '["a\\nb"]'                           | refused with a reason holding "a suffix is at most 64 characters, none a control character" |
        | an escape alone     | '["\\u001b"]'                         | refused with a reason holding "a suffix is at most 64 characters, none a control character" |

    Scenario Outline: two planned namespaces may share letters but may never own the same job
      Given a delivery target of the base form
      And the Linux and macOS families of the delivery target use "<linux>" and "<macos>" in "<order>" order with a shared preflight
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "planned family prefixes must be disjoint from other families and fixed jobs"

      Examples:
        | linux      | macos      | order       |
        | lane-      | lane-fast- | Linux first |
        | lane-      | lane-fast- | macOS first |
        | lane-fast- | lane-      | Linux first |
        | lane-fast- | lane-      | macOS first |
        | lane-      | lane-      | Linux first |
        | lane-      | lane-      | macOS first |
        | matrix-    | matrix-12  | Linux first |
        | matrix-12  | matrix-    | macOS first |
        | preflight  | mac-       | Linux first |

    Scenario: two aggregates with fixed producers only and no planned families are accepted
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["a"]},"gate-macos":{"admissionStep":"Check","producers":["b"]}}'
      When the delivery target is parsed
      Then the delivery target is accepted

    Scenario: two families cannot claim the same fully formed lane name in different aggregates
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["preflight"],"plannedProducers":[{"prefix":"lane-","suffixes":[":m"]}]},"gate-macos":{"admissionStep":"Check","producers":["preflight"],"plannedProducers":[{"prefix":"lane-","suffixes":[":m"]}]}}'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "planned family prefixes must be disjoint from other families and fixed jobs"

    Scenario: overlapping families separated by an unrelated aggregate still conflict
      Given a delivery target of the base form
      And the delivery target field "requires.ci.jobs" is set to '["gate-linux","docs","gate-macos"]'
      And the delivery target field "requires.ci.dependencies" is set to '{"gate-linux":{"admissionStep":"Check","producers":["preflight"],"plannedProducers":[{"prefix":"lane-","suffixes":[":m"]}]},"docs":{"admissionStep":"Check","producers":["spelling"],"plannedProducers":[{"prefix":"spell-","suffixes":[":s"]}]},"gate-macos":{"admissionStep":"Check","producers":["preflight"],"plannedProducers":[{"prefix":"lane-fast-","suffixes":[":r"]}]}}'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "planned family prefixes must be disjoint from other families and fixed jobs"

    Scenario Outline: invalid groups under numeric job names produce ordinary configuration errors
      Given a delivery target of the base form
      And the delivery target field "requires.ci.jobs" is set to '["0","gate-macos"]'
      And the delivery target field "requires.ci.dependencies" is set to '<groups>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "<reason>"

      Examples:
        | groups                                                                                             | reason                         |
        | {"0":{"producers":["job","job"],"admissionStep":"Check"}}                                          | the producers are all different |
        | {"0":{"producers":["job"],"plannedProducers":[{"prefix":"p-","suffixes":["x","x"]}],"admissionStep":"Check"}} | the suffixes are all different  |

    Scenario Outline: dependency records round-trip every declared job label as data
      Given a delivery target of the base form
      And the delivery target field "requires.ci.jobs" is set to '["<label>","gate-macos"]'
      And the delivery target field "requires.ci.dependencies" is set to '{"<label>":{"producers":["preflight"],"admissionStep":"Check"}}'
      When the delivery target is parsed
      Then the delivery target is accepted
      And the parsed delivery target dependencies equal every entry of the input

      Examples:
        | label        |
        | custom build |
        | 12           |
        | constructor  |
        | __proto__    |

    Scenario Outline: the dependency record must be a JSON object
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "requires.ci.dependencies"

      Examples:
        | value   |
        | null    |
        | []      |
        | "build" |

    Scenario Outline: a planned family at the edge of its rule is accepted
      Given a delivery target of the base form
      And the delivery target field "requires.ci.dependencies" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | value |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["a","b","c","d"]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a-p-"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":[""]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"p-","suffixes":["x"]},{"prefix":"q-","suffixes":["x"]}]}} |
        | {"gate-linux":{"admissionStep":"Check","producers":["a"],"plannedProducers":[{"prefix":"lane-","suffixes":["x"]}]},"gate-macos":{"admissionStep":"Check","producers":["pre-lane-check"]}} |

  Rule: a copy at the edge of a rule is accepted

    Scenario Outline: a value at the edge
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | field          | value                                                  |
        | destination    | "a"                                                    |
        | destination    | "release/main"                                         |
        | workPrefix     | "w-"                                                   |
        | workPrefix     | "feat/"                                                |
        | pullRequestTitle | "${name}"                                            |
        | pullRequestTitle | "${name}: a title of sixty-four characters exactly, no more, and " |
        | remote         | "a"                                                    |
        | remote         | "a.b_c/d-e"                                            |
        | trialPrefix    | "sentinel/"                                            |
        | trialPrefix    | "t-"                                                   |
        | repository     | "a.b_c-d/e.f_g-h"                                      |
        | repository     | "a../.b"                                               |
        | repository     | ".../..."                                              |
        | trialPrefix    | "feat/gate-1a-"                                        |
        | trialPrefix    | "gate-"                                               |
        | requires.ci.jobs   | ["a"]                                                  |
        | requires.ci.jobs   | ["a","b","c","d","e","f","g","h"]                      |
        | appendOnly     | []                                                     |
        | appendOnly     | ["docs/design/journal.md","packages/sandbox/specimens/evidence"] |
        | appendOnly     | ["a","b","c","d","e","f","g","h"]                      |
        | requires.gate.command    | ["a"]                                                  |
        | requires.gate.command    | ["a","b","c","d","e","f","g","h","i","j","k","l","m","n","o","p"] |
        | requires.ci.attempts     | 1                                                      |
        | requires.ci.attempts     | 10                                                     |
        | requires.ci.polls        | 1                                                      |
        | requires.ci.polls        | 600                                                    |
        | requires.ci.workflow       | "Gate CI (linux)"                                      |
        | skills         | "none"                                                 |
        | skills         | ["a"]                                                  |
        | skills         | ["secure-api","9-lives"]                               |
        | skills         | ["a","b","c","d","e","f","g","h"]                      |
        | skills         | ["a234567890123456789012345678901234567890123456789012345678901234"] |

    Scenario Outline: a label of 64 characters
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to a string of 64 characters
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | field    |
        | requires.ci.workflow |

    Scenario Outline: a copy that leaves out the skills reads as one that writes "none", <parsed>
      The skills are one of the two keys a description may leave out (docs/design/journal/222.md), the identity being
      the other (docs/design/journal/213.md): a description written before them, and the receipt bound to its bytes,
      stay valid. A declaration of skills is always written.
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "skills" is removed
      When the delivery target is <parsed>
      Then the parsed delivery target is the one of the same copy whose skills are written '"none"'

      Examples:
        | parsed                                   |
        | parsed                                   |
        | parsed as a description read on the host |

    Scenario Outline: a copy that leaves out both the identity and the skills reads as one that writes "operator" and "none", <parsed>
      The two keys are independent: neither leaving out depends on the other, and together they leave the parsed
      target the one a description that writes both gives.
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires.identity" is removed
      And the delivery target field "skills" is removed
      When the delivery target is <parsed>
      Then the parsed delivery target is the one of the same copy whose identity is written '"operator"' and skills '"none"'

      Examples:
        | parsed                                   |
        | parsed                                   |
        | parsed as a description read on the host |

  Rule: a broken copy is refused, and the reason names the field

    Scenario Outline: a key that is unknown, the keys of tools/deliver/deliver.json among them
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to '1'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding '<reason>'

      Examples:
        | field               | reason                                      |
        | extra               | $. Unrecognized key: "extra"                |
        | requires.extra      | $.requires Unrecognized key: "extra"        |
        | requires.gate.extra | $.requires.gate Unrecognized key: "extra"   |
        | requires.step.extra | $.requires.step Unrecognized key: "extra"   |
        | requires.ci.extra   | $.requires.ci Unrecognized key: "extra"     |
        | gateLog             | $. Unrecognized key: "gateLog"              |
        | log                 | $. Unrecognized key: "log"                  |
        | environment         | $. Unrecognized key: "environment"          |
        | pollSeconds         | $. Unrecognized key: "pollSeconds"          |
        | pullRequestPolls    | $. Unrecognized key: "pullRequestPolls"     |

    Scenario Outline: a key that is missing
      Given a delivery target of the base form
      And the delivery target field "<field>" is removed
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "$.<field>"

      Examples:
        | field          |
        | description    |
        | remote         |
        | repository     |
        | destination    |
        | workPrefix     |
        | pullRequestTitle |
        | trialPrefix    |
        | requires.ci.workflow       |
        | requires.ci.jobs   |
        | appendOnly     |
        | requires.gate.command    |
        | requires.ci.attempts     |
        | requires.ci.polls        |
        | requires                 |
        | requires.step            |
        | requires.step.checks     |
        | requires.gate            |
        | requires.ci              |

    Scenario Outline: a value that breaks a rule
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "<reason>"

      Examples:
        | field          | value                          | reason                                             |
        | description    | ""                             | $.description                                      |
        | remote         | ""                             | $.remote                                           |
        | remote         | "-origin"                      | $.remote                                           |
        | remote         | "_origin"                      | $.remote                                           |
        | remote         | "or..gin"                      | $.remote a name holds no ..                        |
        | remote         | "ori gin"                      | $.remote                                           |
        | remote         | "origin\\n"                     | $.remote                                           |
        | remote         | "--upload-pack=x"              | $.remote                                           |
        | remote         | 1                              | $.remote                                           |
        | destination    | ""                             | $.destination                                      |
        | destination    | "-main"                        | $.destination                                      |
        | destination    | "ma..in"                       | $.destination a name holds no ..                   |
        | destination    | "ma in"                        | $.destination                                      |
        | destination    | ["main"]                       | $.destination                                      |
        | workPrefix     | "deliver"                      | $.workPrefix a prefix ends with - or /             |
        | workPrefix     | ""                             | $.workPrefix                                       |
        | workPrefix     | "-deliver/"                    | $.workPrefix                                       |
        | workPrefix     | "de..liver/"                   | $.workPrefix a name holds no ..                    |
        | pullRequestTitle | "Deliver the step"           | $.pullRequestTitle the title holds ${name} once    |
        | pullRequestTitle | "${name} and ${name}"        | $.pullRequestTitle the title holds ${name} once    |
        | pullRequestTitle | "@owner ${name}"             | $.pullRequestTitle the title holds no @, # nor backtick |
        | pullRequestTitle | "${name} #1"                 | $.pullRequestTitle the title holds no @, # nor backtick |
        | pullRequestTitle | "`${name}`"                  | $.pullRequestTitle the title holds no @, # nor backtick |
        | pullRequestTitle | ""                           | $.pullRequestTitle                                 |
        | pullRequestTitle | 1                            | $.pullRequestTitle                                 |
        | pullRequestTitle | "${name}: a title of sixty-five characters exactly, no more, and n" | $.pullRequestTitle |
        | trialPrefix    | "sentinel/gate-1a"             | $.trialPrefix a prefix ends with - or /            |
        | trialPrefix    | "-sentinel/"                   | $.trialPrefix                                      |
        | trialPrefix    | "sen..tinel/"                  | $.trialPrefix a name holds no ..                   |
        | trialPrefix    | "sen tinel-"                   | $.trialPrefix                                      |
        | trialPrefix    | ""                             | $.trialPrefix                                      |
        | repository     | "cdeust"                       | $.repository                                       |
        | repository     | "a/b/c"                        | $.repository                                       |
        | repository     | "/b"                           | $.repository                                       |
        | repository     | "a/"                           | $.repository                                       |
        | repository     | "a b/c"                        | $.repository                                       |
        | repository     | "a/b c"                        | $.repository                                       |
        | repository     | "a/b\\n"                        | $.repository                                       |
        | repository     | "./b"                          | $.repository a segment of the repository is neither . nor .. |
        | repository     | "../b"                         | $.repository a segment of the repository is neither . nor .. |
        | repository     | "a/."                          | $.repository a segment of the repository is neither . nor .. |
        | repository     | "a/.."                         | $.repository a segment of the repository is neither . nor .. |
        | destination    | "main\\n"                       | $.destination                                      |
        | pullRequestTitle | "${name}\\n"                   | $.pullRequestTitle                                 |
        | trialPrefix    | "sentinel/\\n"                 | $.trialPrefix                                      |
        | trialPrefix    | "deliver/"                     | $.workPrefix a work branch is never a trial branch |
        | trialPrefix    | "deliver/x-"                   | $.workPrefix a work branch is never a trial branch |
        | workPrefix     | "sentinel/"                    | $.workPrefix a work branch is never a trial branch |
        | workPrefix     | "sentinel/gate-1a-"            | $.workPrefix a work branch is never a trial branch |
        | workPrefix     | "sentinel/gate-1a-work/"       | $.workPrefix a work branch is never a trial branch |
        | workPrefix     | "de-liver"                     | $.workPrefix a prefix ends with - or /             |
        | destination    | "sentinel/gate-1a-main"        | $.destination the destination is never a trial branch nor a work branch |
        | destination    | "deliver/main"                 | $.destination the destination is never a trial branch nor a work branch |
        | requires.ci.workflow       | ""                             | $.requires.ci.workflow                                         |
        | requires.ci.workflow       | "ga\u0001te"                   | $.requires.ci.workflow a label is 1 to 64 characters           |
        | requires.ci.workflow       | "ga\u007fte"                   | $.requires.ci.workflow a label is 1 to 64 characters           |
        | requires.ci.workflow       | "gate\\n"                       | $.requires.ci.workflow a label is 1 to 64 characters           |
        | requires.ci.workflow       | 1                              | $.requires.ci.workflow                                         |
        | requires.ci.jobs   | []                             | $.requires.ci.jobs                                     |
        | requires.ci.jobs   | ["a","b","c","d","e","f","g","h","i"] | $.requires.ci.jobs                              |
        | requires.ci.jobs   | ["a","a"]                      | $.requires.ci.jobs the jobs are all different          |
        | requires.ci.jobs   | [""]                           | $.requires.ci.jobs.0                                   |
        | requires.ci.jobs   | ["a\u0000b"]                   | $.requires.ci.jobs.0 a label is 1 to 64 characters     |
        | appendOnly     | ["a","b","c","d","e","f","g","h","i"] | $.appendOnly                                |
        | appendOnly     | ["/etc/passwd"]                | $.appendOnly.0 a repository path is relative       |
        | appendOnly     | ["a/../b"]                     | $.appendOnly.0 a repository path is relative       |
        | appendOnly     | [".."]                         | $.appendOnly.0 a repository path is relative       |
        | appendOnly     | ["a\\\\b"]                     | $.appendOnly.0 a repository path is relative       |
        | appendOnly     | ["packages/sandbox/specimens/evidence/"] | $.appendOnly.0 a path of a file or of a directory does not end with / |
        | appendOnly     | [""]                           | $.appendOnly.0                                     |
        | appendOnly     | "docs/design/journal.md"       | $.appendOnly                                       |
        | skills         | []                             | $.skills                                           |
        | skills         | ["a","b","c","d","e","f","g","h","i"] | $.skills                                    |
        | skills         | ["a","a"]                      | $.skills the skills are all different              |
        | skills         | [""]                           | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["-a"]                         | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["Secure"]                     | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["../x"]                       | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a/b"]                        | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a.md"]                       | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | [":(glob)*"]                   | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a*"]                         | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a b"]                        | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a\\\\b"]                   | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a\\n"]                      | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | ["a2345678901234567890123456789012345678901234567890123456789012345"] | $.skills.0 a skill name is 1 to 64 of a-z, 0-9 and - |
        | skills         | "secure-api"                   | $.skills a requirement is                          |
        | skills         | "None"                         | $.skills a requirement is                          |
        | skills         | null                           | $.skills a requirement is                          |
        | skills         | [1]                            | $.skills.0                                         |
        | requires.gate.command    | []                             | $.requires.gate.command                                      |
        | requires.gate.command    | ["a","b","c","d","e","f","g","h","i","j","k","l","m","n","o","p","q"] | $.requires.gate.command        |
        | requires.gate.command    | [""]                           | $.requires.gate.command.0                                    |
        | requires.gate.command    | ["a\\u0000b"]                   | $.requires.gate.command.0 a word of the command is 1 to 200 characters |
        | requires.gate.command    | ["a\\u007f"]                    | $.requires.gate.command.0 a word of the command is 1 to 200 characters |
        | requires.gate.command    | ["a\\n"]                        | $.requires.gate.command.0 a word of the command is 1 to 200 characters |
        | requires.gate.command    | 1                              | $.requires.gate.command                                      |
        | requires.gate.command    | "npm run gate"                 | $.requires.gate.command                                      |
        | requires.ci.attempts     | 0                              | $.requires.ci.attempts                                       |
        | requires.ci.attempts     | 11                             | $.requires.ci.attempts                                       |
        | requires.ci.attempts     | 1.5                            | $.requires.ci.attempts                                       |
        | requires.ci.attempts     | "6"                            | $.requires.ci.attempts                                       |
        | requires.ci.polls        | 0                              | $.requires.ci.polls                                          |
        | requires.ci.polls        | 601                            | $.requires.ci.polls                                          |

    Scenario Outline: a label of 65 characters
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to a string of 65 characters
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "$.<field>"

      Examples:
        | field    |
        | requires.ci.workflow |

    Scenario Outline: a word of the command of 200 characters
      Given a delivery target of the base form
      And the delivery target field "requires.gate.command" is set to a list of one string of 200 characters
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | field       |
        | requires.gate.command |

    Scenario Outline: a word of the command of 201 characters
      Given a delivery target of the base form
      And the delivery target field "requires.gate.command" is set to a list of one string of 201 characters
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "$.requires.gate.command.0 a word of the command is 1 to 200 characters"

      Examples:
        | field       |
        | requires.gate.command |

    Scenario Outline: a list holding a label of 65 characters
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to a list of one string of 65 characters
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "$.<field>.0 a label is 1 to 64 characters"

      Examples:
        | field        |
        | requires.ci.jobs |

    Scenario Outline: a list holding a label of 64 characters
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to a list of one string of 64 characters
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | field        |
        | requires.ci.jobs |

  Rule: the reason of a copy with two faults holds both, one after the other

    Scenario: two faults
      Given a delivery target of the base form
      And the delivery target field "remote" is set to '"or..gin"'
      And the delivery target field "workPrefix" is set to '"deliver"'
      When the delivery target is parsed
      Then the delivery target is refused with the reason "$.remote a name holds no ..; $.workPrefix a prefix ends with - or /"

  Rule: a requirement is written, "none" or its declaration

    Scenario Outline: the requirement <field> written as none
      Given a delivery target of the base form
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "<field>" is set to '"none"'
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | field                |
        | requires.step.checks |
        | requires.gate        |
        | requires.ci          |

    Scenario: a description that requires nothing but an accepted pass says so three times
      Given a delivery target of the base form
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires" is set to '{"step":{"outcome":"passed","checks":"none"},"gate":"none","ci":"none","identity":"operator"}'
      When the delivery target is parsed
      Then the parsed delivery target requires '{"step":{"outcome":"passed","checks":"none"},"gate":"none","ci":"none","identity":"operator"}'

    Scenario Outline: the checks of the step, declared at the edge: <value>
      Given a delivery target of the base form
      And the delivery target field "requires.step.checks" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | value                                   |
        | ["test"]                                |
        | ["a","b","c","d","e","f","g","h"]       |
        | ["types-deliver","unit-2"]              |
        | [{"name":"test","command":["cargo","test","--locked"],"limitSeconds":1200}] |
        | ["lint",{"name":"test","command":["npm","test"],"limitSeconds":1}]           |
        | [{"name":"test","command":["npm","test"],"limitSeconds":7200}]               |

    Scenario Outline: a check declared by its command is required by its name, and read back as written: <value>
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires.step.checks" is set to '<value>'
      When the delivery target is parsed as a description read on the host
      Then the parsed delivery target requires the checks '<names>'
      And the checks the delivery target requires are read as written

      Examples:
        | value                                                                    | names           |
        | [{"name":"test","command":["cargo","test","--locked"],"limitSeconds":1200}] | ["test"]        |
        | ["lint",{"name":"test","command":["npm","test"],"limitSeconds":1}]          | ["lint","test"] |
        | ["lint","test"]                                                          | ["lint","test"] |
        | "none"                                                                   | "none"          |

    Scenario Outline: a requirement that is neither none nor its declaration: <field> as <value>
      Given a delivery target of the base form
      And the delivery target field "<field>" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding '<reason>'

      Examples:
        | field                | value                                   | reason                                                                |
        | requires.ci          | "nope"                                  | $.requires.ci a requirement is "none" or its declaration             |
        | requires.ci          | 1                                       | $.requires.ci a requirement is "none" or its declaration             |
        | requires.ci          | null                                    | $.requires.ci a requirement is "none" or its declaration             |
        | requires.ci          | "None"                                  | $.requires.ci a requirement is "none" or its declaration             |
        | requires.ci          | ""                                      | $.requires.ci a requirement is "none" or its declaration             |
        | requires.gate        | "nope"                                  | $.requires.gate a requirement is "none" or its declaration           |
        | requires.gate        | false                                   | $.requires.gate a requirement is "none" or its declaration           |
        | requires.gate        | ["npm","run","gate"]                    | $.requires.gate                                                       |
        | requires.step.checks | "test"                                  | $.requires.step.checks a requirement is "none" or its declaration    |
        | requires.step.checks | null                                    | $.requires.step.checks a requirement is "none" or its declaration    |
        | requires.step.checks | []                                      | $.requires.step.checks                                                |
        | requires.step.checks | ["a","b","c","d","e","f","g","h","i"]   | $.requires.step.checks                                                |
        | requires.step.checks | ["test","test"]                         | $.requires.step.checks the checks are all different                   |
        | requires.step.checks | ["Test"]                                | $.requires.step.checks.0                                              |
        | requires.step.checks | ["a b"]                                 | $.requires.step.checks.0                                              |
        | requires.step.checks | [""]                                    | $.requires.step.checks.0                                              |
        | requires.step.checks | ["none"," "]                            | $.requires.step.checks.1                                              |
        | requires.step.checks | [{"name":"test","command":[],"limitSeconds":60}]                     | $.requires.step.checks.0                    |
        | requires.step.checks | [{"name":"test","command":["npm","test"]}]                           | $.requires.step.checks.0                    |
        | requires.step.checks | [{"name":"test","command":["npm","test"],"limitSeconds":0}]          | $.requires.step.checks.0                    |
        | requires.step.checks | [{"name":"test","command":["npm","test"],"limitSeconds":7201}]       | $.requires.step.checks.0                    |
        | requires.step.checks | [{"name":"test","command":["npm","test"],"limitSeconds":1.5}]        | $.requires.step.checks.0                    |
        | requires.step.checks | [{"name":"Test","command":["npm","test"],"limitSeconds":60}]         | $.requires.step.checks.0                    |
        | requires.step.checks | [{"command":["npm","test"],"limitSeconds":60}]                       | $.requires.step.checks.0                    |
        | requires.step.checks | [{"name":"test","command":["npm","test"],"limitSeconds":60,"cwd":"/"}] | $.requires.step.checks.0                  |
        | requires.step.checks | ["test",{"name":"test","command":["npm","test"],"limitSeconds":60}]  | $.requires.step.checks the checks are all different |
        | requires.step.checks | [{"name":"t","command":["a"],"limitSeconds":1},{"name":"t","command":["b"],"limitSeconds":2}] | $.requires.step.checks the checks are all different |
        | requires.step.checks | [{"name":"test","command":"npm test","limitSeconds":60}]             | $.requires.step.checks.0                    |
        | requires.step        | "none"                                  | $.requires.step                                                       |

    Scenario Outline: append-only paths without a gate are refused: their base is the destination a gate names (<paths>)
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '<paths>'
      When the delivery target is parsed
      Then the delivery target is refused with the reason "$.appendOnly append-only paths need the base a gate names"

      Examples:
        | paths                             |
        | ["docs/design/journal.md"]        |
        | ["a","b"]                         |

    Scenario: append-only paths with a gate, and none without one, are accepted
      Given a delivery target of the base form
      When the delivery target is parsed
      Then the delivery target is accepted

    Scenario: without a declared CI no dependency of a job is judged
      Given a delivery target of the base form
      And the delivery target field "requires.ci" is set to '"none"'
      When the delivery target is parsed
      Then the parsed delivery target requires '{"step":{"outcome":"passed","checks":"none"},"gate":{"command":["npm","run","gate"]},"ci":"none","identity":"operator"}'

    Scenario Outline: a description that is no object, or whose requirements are none, is refused by the schema: <value>
      Given a delivery target that is the JSON value '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "<reason>"

      Examples:
        | value                          | reason             |
        | null                           | $. Invalid input   |
        | 5                              | $. Invalid input   |
        | "none"                         | $. Invalid input   |
        | []                             | $. Invalid input   |
        | {"requires":null}              | $.requires         |
        | {"requires":"none"}            | $.requires         |
        | {"requires":{"step":null}}     | $.requires.step    |
        | {"requires":{"step":"none"}}   | $.requires.step    |

  Rule: only the reading of the launcher yields a description that declares a gate command

    Scenario: a description read on the host that declares a gate command is refused, by a named code
      Given a delivery target of the base form
      When the delivery target is parsed as a description read on the host
      Then the delivery target is refused with the reason '$.requires.gate TARGET_GATE_OUTSIDE_LAUNCHER: a description read on the host writes "none" for its gate; only the description the launcher commits declares a gate command'

    Scenario: the same description, recorded by the commit of the launcher, is accepted with its gate
      Given a delivery target of the base form
      When the delivery target is parsed
      Then the parsed delivery target requires '{"step":{"outcome":"passed","checks":"none"},"gate":{"command":["npm","run","gate"]},"ci":{"workflow":"gate","jobs":["gate-linux","gate-macos"],"attempts":6,"polls":90},"identity":"operator"}'

    Scenario: a description read on the host that writes none for its gate is accepted, and requires no gate
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      When the delivery target is parsed as a description read on the host
      Then the parsed delivery target requires '{"step":{"outcome":"passed","checks":"none"},"gate":"none","ci":{"workflow":"gate","jobs":["gate-linux","gate-macos"],"attempts":6,"polls":90},"identity":"operator"}'

    Scenario Outline: on the host, whatever the gate holds but none is refused by the same code: <value>
      Given a delivery target of the base form
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires.gate" is set to '<value>'
      When the delivery target is parsed as a description read on the host
      Then the delivery target is refused with a reason holding "$.requires.gate TARGET_GATE_OUTSIDE_LAUNCHER"

      Examples:
        | value                          |
        | {"command":["sh","-c","x"]}    |
        | {"command":[]}                 |
        | {}                             |
        | "None"                         |
        | null                           |
        | ["npm","run","gate"]           |

    Scenario: on the host, a gate left out is refused by the same code: a requirement is never silent
      Given a delivery target of the base form
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires.gate" is removed
      When the delivery target is parsed as a description read on the host
      Then the delivery target is refused with a reason holding "$.requires.gate TARGET_GATE_OUTSIDE_LAUNCHER"

    Scenario: a description read on the host is held by the rest of the schema like any other
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "remote" is set to '"or..gin"'
      When the delivery target is parsed as a description read on the host
      Then the delivery target is refused with the reason "$.remote a name holds no .."

    Scenario: on the host, append-only paths are refused: no gate names their base
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      When the delivery target is parsed as a description read on the host
      Then the delivery target is refused with the reason "$.appendOnly append-only paths need the base a gate names"

  Rule: the identity a delivery acts under is "operator", written or left out, or the declaration of an application by its name (docs/design/journal/213.md)

    Scenario Outline: the launcher's reading accepts the identity <value>
      Given a delivery target of the base form
      And the delivery target field "requires.identity" is set to '<value>'
      When the delivery target is parsed
      Then the parsed delivery target requires the identity '<value>'

      Examples:
        | value                                             |
        | "operator"                                        |
        | {"app":"aos-livraison-cdeust"}                    |
        | {"app":"a"}                                       |
        | {"app":"a1"}                                      |
        | {"app":"0-9"}                                     |
        | {"app":"a12345678901234567890123456789012345678"} |

    Scenario Outline: a description read on the host may require the identity <value>: no program of the host is run for it
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires.identity" is set to '<value>'
      When the delivery target is parsed as a description read on the host
      Then the parsed delivery target requires the identity '<value>'

      Examples:
        | value                          |
        | "operator"                     |
        | {"app":"aos-livraison-cdeust"} |

    Scenario: in the launcher's reading, an identity left out is the operator's, and the parsed target writes it
      Given a delivery target of the base form
      And the delivery target field "requires.identity" is removed
      When the delivery target is parsed
      Then the parsed delivery target requires '{"step":{"outcome":"passed","checks":"none"},"gate":{"command":["npm","run","gate"]},"ci":{"workflow":"gate","jobs":["gate-linux","gate-macos"],"attempts":6,"polls":90},"identity":"operator"}'

    Scenario: on the host too, an identity left out is the operator's: a description written before the key is still read
      Given a delivery target of the base form
      And the delivery target field "requires.gate" is set to '"none"'
      And the delivery target field "appendOnly" is set to '[]'
      And the delivery target field "requires.identity" is removed
      When the delivery target is parsed as a description read on the host
      Then the parsed delivery target requires '{"step":{"outcome":"passed","checks":"none"},"gate":"none","ci":{"workflow":"gate","jobs":["gate-linux","gate-macos"],"attempts":6,"polls":90},"identity":"operator"}'

    Scenario Outline: an identity that is neither is refused, and the reason names its key: <value>
      Given a delivery target of the base form
      And the delivery target field "requires.identity" is set to '<value>'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding '<reason>'

      Examples:
        | value                                              | reason                                                                                                                                            |
        | "Operator"                                         | $.requires.identity the identity is "operator" or the declaration of an application                                                               |
        | "none"                                             | $.requires.identity the identity is "operator" or the declaration of an application                                                               |
        | null                                               | $.requires.identity the identity is "operator" or the declaration of an application                                                               |
        | ["operator"]                                       | $.requires.identity the identity is "operator" or the declaration of an application                                                               |
        | {}                                                 | $.requires.identity.app                                                                                                                           |
        | {"app":7}                                          | $.requires.identity.app                                                                                                                           |
        | {"app":"aos","installation":1}                     | $.requires.identity Unrecognized key                                                                                                              |
        | {"app":""}                                         | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"Aos"}                                      | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"-aos"}                                     | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"aos-"}                                     | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"-"}                                        | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"a_b"}                                      | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"a b"}                                      | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"aos[bot]"}                                 | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"x aos"}                                    | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"aos x"}                                    | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |
        | {"app":"a123456789012345678901234567890123456789"} | $.requires.identity.app the name of an application is 1 to 39 lower-case letters, digits or hyphens, and neither starts nor ends with a hyphen |

  Rule: requires.step.outcome is mandatory and is either "passed" or "any"

    Scenario Outline: requires.step.outcome accepts "<value>"
      Given a delivery target of the base form
      And the delivery target field "requires.step.outcome" is set to '"<value>"'
      When the delivery target is parsed
      Then the delivery target is accepted

      Examples:
        | value  |
        | passed |
        | any    |

    Scenario: requires.step.outcome left out is refused
      Given a delivery target of the base form
      And the delivery target field "requires.step.outcome" is removed
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "$.requires.step.outcome"

    Scenario: requires.step.outcome with another value is refused
      Given a delivery target of the base form
      And the delivery target field "requires.step.outcome" is set to '"refused"'
      When the delivery target is parsed
      Then the delivery target is refused with a reason holding "$.requires.step.outcome"

  Rule: admission reads the launcher's committed target without exposing its gate command

    Scenario: parseLauncherTargetForAdmission accepts a valid launcher target and exposes only repository, destination and checks
      Given a delivery target of the base form
      When the launcher delivery target is parsed for admission
      Then the admitted target metadata is accepted for "cdeust/architect-os" to "main" with checks "none"

    Scenario: parseLauncherTargetForAdmission refuses an invalid launcher target
      Given a delivery target of the base form
      And the delivery target field "repository" is set to '"not-a-repo"'
      When the launcher delivery target is parsed for admission
      Then the admitted target metadata is refused with a reason holding "$.repository"
