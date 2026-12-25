Feature: The first run of the suite is divided by its scenarios, and says which of them run each mutant
  tools/test-gate/src/infrastructure/first-run.ts and first-run-plugin.ts. Stryker runs the suite once, on the original
  code, in as many jobs as it fills; it judges no mutant. The parts are joined into what each scenario costs and which
  ones ran each mutant, or refused.

  Background:
    Given a plan whose one file holds the mutants:
      | mutant | line | mutator        | replacement | set aside          |
      | 1      | 1    | BooleanLiteral | false       |                    |
      | 2      | 2    | BooleanLiteral | false       |                    |
      | 3      | 2    | BooleanLiteral | false       |                    |
      | 4      | 3    | BooleanLiteral | false       | équivalent: aucun  |
    And a first run of 2 parts whose scenarios last, and run:
      | scenario    | ms   | mutants |
      | a.feature:3 | 10   | 2       |
      | a.feature:7 | 20.5 | 1, 2    |
      | b.feature:3 | 0    | 2       |
      | b.feature:9 | 5    |         |

  Scenario Outline: part <part> plays its scenarios, in the files Cucumber takes, on every file of the plan
    Then part <part> plays "<features>" on the files of the plan, for at most <limit> ms with 114 ms a scenario

    Examples:
      | part | features                   | limit |
      | 1    | a.feature:3, b.feature:3   | 10684 |
      | 2    | a.feature:7, b.feature:9   | 10684 |

  Scenario: scenarios of one file are one selection
    Given the plan has 1 part
    Then part 1 plays "a.feature:3:7, b.feature:3:9" on the files of the plan, for at most 11368 ms with 114 ms a scenario

  # The cost of a scenario is the mean of the whole suite, and a part that holds few of them may hold the long ones.
  Scenario Outline: a part may last three times what its scenarios cost, and three times a whole job at least: jobs of <job> ms
    Given the plan has 1 part
    Then part 1 plays "a.feature:3:7, b.feature:3:9" on the files of the plan, for at most <limit> ms, with 114 ms a scenario and jobs of <job> ms

    Examples:
      | job    | limit   |
      | 455    | 11368   |
      | 457    | 11371   |
      | 600000 | 1810000 |

  Scenario: a scenario costs its own time and its share of what its run took around the scenarios
    Given each part took 100 ms around its scenarios
    When the parts of the first run are joined
    Then its scenarios cost "60, 71, 50, 55" ms

  Scenario: a clock that says less than the scenarios took adds nothing
    Given each part took -3 ms around its scenarios
    When the parts of the first run are joined
    Then its scenarios cost "10, 21, 0, 5" ms

  Scenario: the scenarios of every part that ran a mutant are its own, and two alike mutants have the same
    When the parts of the first run are joined
    Then its mutants are run by:
      | mutant | scenarios                             |
      | 1      | a.feature:7                           |
      | 2      | a.feature:3, a.feature:7, b.feature:3 |
      | 3      | a.feature:3, a.feature:7, b.feature:3 |

  Scenario: the scenarios that ran one of the mutants of a file ran the file
    When the parts of the first run are joined
    Then the scenarios that ran "src/a.mjs" at all are "a.feature:3, a.feature:7, b.feature:3"

  Scenario Outline: a mutant that runs as its file loads, in part <part>, may be seen by any scenario
    Given mutant 1 runs at load in part <part>
    When the parts of the first run are joined
    Then its mutants are run by:
      | mutant | scenarios                             | at load |
      | 1      | a.feature:7                           | yes     |
      | 2      | a.feature:3, a.feature:7, b.feature:3 |         |
      | 3      | a.feature:3, a.feature:7, b.feature:3 |         |

    Examples:
      | part |
      | 1    |
      | 2    |

  Scenario Outline: a first run with <fault> is refused
    Given the first run left <fault>
    Then the parts of the first run are refused: "<refusal>"

    Examples: its parts
      | fault                             | refusal                                                              |
      | one part fewer                    | premier run : 1 lot(s) sur 2                                         |
      | one part more                     | premier run : 3 lot(s) sur 2                                         |
      | a scenario that was not timed     | premier run : scénarios chronométrés différents de ceux de son lot   |
      | a scenario timed under another name | premier run : scénarios chronométrés différents de ceux de son lot |
      | a scenario of another part timed too | premier run : scénarios chronométrés différents de ceux de son lot |
      | times that are no JSON            | reports/first-run/times.json : JSON invalide                         |
      | a time below zero                 | reports/first-run/times.json : hors schéma                           |
      | a scenario that did not run       | premier run : le lot 1 n'a pas joué ses scénarios                    |
      | a scenario that ran under another name | premier run : le lot 1 n'a pas joué ses scénarios               |
      | a scenario of another part        | premier run : le lot 1 n'a pas joué ses scénarios                    |

    Examples: what it instrumented
      | fault                             | refusal                                                              |
      | the files of another plan         | fichiers du rapport différents des lots prévus                       |
      | another source                    | src/a.mjs : source du rapport différente de celle de l’inventaire    |
      | a mutant missing                  | src/a.mjs : mutant(s) du lot absents du rapport : 1                  |
      | an active mutant out of the plan  | src/a.mjs : mutant actif hors lot : extra                            |
      | a mutant that does not say when it runs | marquage statique absent pour un mutant actif                  |

  Scenario: a mutant out of the plan that Stryker set aside is no mutant of the first run
    Given the first run left a mutant out of the plan, set aside
    When the parts of the first run are joined
    Then its scenarios cost "10, 21, 0, 5" ms

  Rule: the report says of each mutant what the gate found, and which scenarios ran it

    Scenario Outline: a mutant set aside as equivalent stays so only when no scenario sees it: <found>
      Given mutant 1 runs at load in part 2
      When the parts of the first run are joined
      Then the report says of the mutants, once the gate found:
        | mutant | found   | by          | status   | reason   | covered by                            | at load |
        | 1      | passes  |             | Survived |          | a.feature:7                           | yes     |
        | 2      | Killed  | a.feature:3 | Killed   |          | a.feature:3, a.feature:7, b.feature:3 |         |
        | 3      | Timeout |             | Timeout  |          | a.feature:3, a.feature:7, b.feature:3 |         |
        | 4      | <found> | <by>        | <status> | <reason> |                                       |         |

      Examples:
        | found   | by                       | status  | reason                                                         |
        | passes  |                          | Ignored | équivalent: aucun                                              |
        | Timeout |                          | Pending | équivalence annoncée, mais Timeout                             |
        | Killed  | a.feature:3, b.feature:9 | Pending | équivalence annoncée, mais Killed a.feature:3, b.feature:9     |

  Rule: the runner of Stryker plays the first run and answers for no mutant

    Scenario: a complete run is timed, scenario by scenario
      When the runner of the first run plays a run that is "Complete"
      Then Stryker is given that run
      And what each scenario took is recorded, and the run around them

    Scenario Outline: a run that is <status> records nothing
      When the runner of the first run plays a run that is "<status>"
      Then Stryker is given that run
      And nothing is recorded

      Examples:
        | status  |
        | Error   |
        | Timeout |

    Scenario: the plugin Stryker loads plays the scenarios of Cucumber and leaves what each took
      Given a gate repository
      When Stryker asks the plugin "gate-first-run" for a first run
      Then Stryker is given that run
      And its times are left for the job that joins the parts

    Scenario: no mutant is run
      Then the runner of the first run answers for a mutant without a run, and says that it reloads its environment
