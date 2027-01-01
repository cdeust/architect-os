Feature: The hosted gate judges every mutant of a change in jobs of a bounded duration, whatever the size of the suite
  The commands of the jobs of .github/workflows/gate-run.yml (tools/test-gate/src/infrastructure/hosted-gate.ts), run one
  after the other in a real repository, on the mutants of Stryker's instrumenter. The scenarios are played by a model on a
  clock of its own (features/steps/campaign.ts): it says from the text in the tree which scenario fails on it, and
  how long each takes.

  Background:
    Given a gate repository

  Rule: the number of jobs follows the work, and so does what each one holds, up to a bound

    Scenario Outline: <mutants> mutants in a suite of <scenarios> scenarios
      Given a change of <mutants> mutants that each cost what the committed policy says, in a suite of <scenarios> scenarios
      When every job of the hosted gate runs
      Then the suite took <suite> job(s), the first run <first>, the looks <lanes> and the rest <rest>
      And the longest job works <longest> s, and the whole run lasts <minutes> minutes with 16 jobs at once
      And every mutant of the change is Killed, by one scenario that sees it

      Examples:
        | mutants | scenarios | suite | first | lanes | rest | longest | minutes |
        | 20      | 1000      | 1     | 1     | 6     | 1    | 125     | 8.4     |
        | 20      | 16000     | 8     | 8     | 6     | 1    | 185     | 9.9     |
        | 1000    | 16000     | 8     | 8     | 48    | 1    | 584     | 40.0    |
        | 1668    | 16000     | 8     | 8     | 76    | 1    | 672     | 69.6    |
        | 1000    | 40000     | 16    | 16    | 48    | 1    | 584     | 46.1    |

    Scenario: a change of documents alone plays the scenarios of the canary's component, for as long as a job may last
      Given a change of documents alone, in a suite of 1000 scenarios
      When every job of the hosted gate runs
      Then the first run plays "modules/probe/features/probe.feature:3:6" alone, for at most 1810 s
      And the judge answers "mutants : 4 jugé(s), 1 lot(s) de regards, 1 de restes"

    Scenario: the suite keeps its own runners when the first run is short, and lasts as long as they take
      Given a change of documents alone, in a suite of 40000 scenarios
      When every job of the hosted gate runs
      Then the suite took 16 job(s), the first run 1, the looks 1 and the rest 1
      And the longest job works 230 s, and the whole run lasts 14.2 minutes with 16 jobs at once

    Scenario: past the jobs of a matrix, each job holds more, the plan says so, and nothing is refused
      Given a change of 1200 mutants in a suite of 1000 scenarios, with jobs of 20 s
      When every job of the hosted gate runs
      Then the plan said "premier regard, 1200 mutant(s) : 256 job(s), 30 s chacun ; le travail en demandait 382, une matrice en tient 256"
      And every mutant of the change is Killed, by one scenario that sees it

  Rule: a mutant that any scenario may see has its whole suite divided among jobs, so no suite is too long for one

    Scenario: a mutant at load that the last of 20,000 scenarios alone sees
      Given a change whose one mutant runs at load, seen by the last of 20000 scenarios alone
      When every job of the hosted gate runs
      Then every scenario of the suite ran once on that mutant, in 17 parts, and "features/f200.feature:102" once more alone
      And the longest job works 230 s, and the whole run lasts 12.2 minutes with 16 jobs at once
      And the mutants of the change are:
        | of   | mutator        | status | killed by              |
        | flag | BooleanLiteral | Killed | features/f200.feature:102 |

    Scenario: a mutant its first look detected leaves nothing to the rest, however long the suite
      Given a change whose one mutant runs at load, seen by "features/f1.feature:3" alone in a suite of 2000 scenarios
      When the jobs of the hosted gate run up to the units
      Then the jobs of the hosted gate said:
        | command | said                                      |
        | lane 1  | premier regard, lot 1 : 1 mutant(s) sur 1 |
        | units   | restes : 0 mutant(s) en 1 lot(s)          |

    Scenario: an equivalence is a claim about the whole suite, and the whole suite answers for it
      Given a change that declares its one mutant equivalent, with "équivalent: aucun lecteur", seen by ""
      When every job of the hosted gate runs
      Then the mutants of the change are:
        | of   | mutator        | status  | reason                    |
        | flag | BooleanLiteral | Ignored | équivalent: aucun lecteur |

    Scenario: an equivalence a scenario contradicts is no verdict, whatever its reason says
      Given a change that declares its one mutant equivalent, with "équivalent: aucun lecteur", seen by "features/f2.feature:50"
      When every job of the hosted gate runs
      Then the mutants of the change are:
        | of   | mutator        | status  | killed by              | reason                                                    |
        | flag | BooleanLiteral | Pending | features/f2.feature:50 | équivalence annoncée, mais Killed features/f2.feature:50 |

  Rule: each mutant has the status its own scenarios give it

    Scenario: killed, stopped, broken, seen by none and reached by none
      Given a change whose functions are:
        | function  | run by                                   | seen by              | how    |
        | asserted  | features/f.feature:1, features/f.feature:2 | features/f.feature:2 | fails  |
        | endless   | features/f.feature:3                     | features/f.feature:3 | hangs  |
        | broken    | features/f.feature:4, features/f.feature:5 | features/f.feature:4 | breaks |
        | unnoticed | features/f.feature:6                     |                      | fails  |
        | unreached |                                          |                      | fails  |
      When every job of the hosted gate runs
      Then the mutants of the change are:
        | of        | mutator        | status       | killed by            |
        | asserted  | BlockStatement | Killed       | features/f.feature:2 |
        | asserted  | BooleanLiteral | Killed       | features/f.feature:2 |
        | endless   | BlockStatement | Timeout      |                      |
        | endless   | BooleanLiteral | Timeout      |                      |
        | broken    | BlockStatement | RuntimeError |                      |
        | broken    | BooleanLiteral | RuntimeError |                      |
        | unnoticed | BlockStatement | Survived     |                      |
        | unnoticed | BooleanLiteral | Survived     |                      |
        | unreached | BlockStatement | NoCoverage   |                      |
        | unreached | BooleanLiteral | NoCoverage   |                      |
      And the judge answers "mutants : 12 jugé(s), 1 lot(s) de regards, 1 de restes"
      And the report of the judge is one of Stryker

  Rule: the plan is derived where it must be trusted, by the job that announces it and by the judge, and nowhere else

    Scenario Outline: a campaign of <lanes> lanes inventories its change twice
      Given a change of 40 mutants in a suite of 100 scenarios, with jobs of <seconds> s
      When the plan job, <lanes> lanes and the judge derive the plan
      Then the change was inventoried 2 times

      Examples:
        | seconds | lanes |
        | 600     | 3     |
        | 13      | 20    |

  Rule: a job judges from the plan it is given, and refuses anything made from another

    Background:
      Given a change of 4 mutants in a suite of 200 scenarios, with 2 jobs at most in a matrix and a first look of one scenario

    Scenario: the judge reads the files of every job again, and derives the rest itself
      When every job of the hosted gate runs
      Then the judge answers "mutants : 8 jugé(s), 2 lot(s) de regards, 2 de restes"
      And every mutant of the change is Killed, by one scenario that sees it

    Scenario: every job says what it holds
      When every job of the hosted gate runs
      Then the plan said "suite fonctionnelle, 203 scénario(s) : 2 job(s), 10 s chacun ; le travail en demandait 273, une matrice en tient 2"
      And the plan said "premier run, 202 scénario(s) : 2 job(s), 10 s chacun ; le travail en demandait 271, une matrice en tient 2"
      And the plan said "premier regard, 4 mutant(s) : 2 job(s), 13 s chacun ; le travail en demandait 448, une matrice en tient 2"
      And the plan said nothing else
      And the jobs of the hosted gate said:
        | command  | said                                     |
        | first 1  | premier run : lot 1 sur 2                |
        | evidence | premier run : 2 lot(s) réunis            |
        | lane 2   | premier regard, lot 2 : 2 mutant(s) sur 2 |
        | units    | restes : 4 mutant(s) en 2 lot(s)         |
        | unit 1   | restes, lot 1 : 2 mutant(s)              |

    Scenario: a job reads no report an earlier run of Cucumber left
      Given an earlier run of a job left what Cucumber reported
      When the jobs of the hosted gate run up to the units
      Then no job read what the earlier run left

    Scenario Outline: the judge refuses <fault>
      When every job of the hosted gate runs
      And the judge is given <fault>
      Then the hosted gate refuses it: "<refusal>"
      And no mutation report is left

      Examples: the answers of the jobs that judged mutants
        | fault                                                 | refusal                                                    |
        | the answers of lane 2 as those of lane 1              | premier regard, lot 1 : mutant hors du lot modules/m1/src/m.mjs#2 |
        | the answers of lane 1 bound to another plan           | reports/lanes/1/found.json : réponses d’un autre plan      |
        | the answers of lane 1 bound to another first run      | reports/lanes/1/found.json : réponses d’un autre plan      |
        | the answers of lane 1 bound to units                  | reports/lanes/1/found.json : réponses d’un autre plan      |
        | the answers of unit 1 bound to other units            | reports/units/1/found.json : réponses d’un autre plan      |
        | the answers of unit 1 bound to no units               | reports/units/1/found.json : réponses d’un autre plan      |
        | no answers of lane 2                                  | reports/lanes/2/found.json absent                          |
        | no answers of unit 2                                  | reports/units/2/found.json absent                          |
        | an answer of unit 1 for another mutant                | restes, lot 1 : réponses d’autres mutants                  |
        | one answer fewer from unit 1                          | restes, lot 1 : réponses d’autres mutants                  |
        | the answers of lane 1 without a key                   | reports/lanes/1/found.json hors schéma : ✖ Invalid input: expected string, received undefined   → at plan |
        | the answers of lane 1 with a key nobody writes        | reports/lanes/1/found.json hors schéma : ✖ Unrecognized key: |
        | the answers of lane 1 behind a byte-order mark        | reports/lanes/1/found.json JSON invalide                   |
        | the answers of lane 1 with a byte outside UTF-8       | The encoded data was not valid for encoding utf-8          |
        | a canary of lane 2 whose asserted function passes     | canari refusé :                                            |
        | the answers of lane 1 without its canary              | mutant sans réponse : modules/probe/src/probe.mjs#1        |
        | an answer of lane 1 that proves nothing and says no reason | reports/lanes/1/found.json hors schéma : ✖ Too small: expected string to have >=1 characters |

      Examples: the first run
        | fault                                                 | refusal                                                    |
        | no report of part 2 of the first run                  | reports/first-runs/2/native.json absent                    |
        | the report of part 1 of the first run as that of part 2 | premier run : le lot 2 n'a pas joué ses scénarios        |
        | another first run, whose scenarios lasted longer      | reports/lanes/1/found.json : réponses d’un autre plan      |

      Examples: what the jobs announced
        | fault                              | refusal                                           |
        | another list of Cucumber jobs      | lots annoncés différents de ceux de ce checkout : [1,2] [1,2] [1,2] [1,2] |
        | another list of first runs         | lots annoncés différents de ceux de ce checkout : [1,2] [1,2] [1,2] [1,2] |
        | another list of lanes              | lots annoncés différents de ceux de ce checkout : [1,2] [1,2] [1,2] [1,2] |
        | another list of units              | lots annoncés différents de ceux de ce checkout : [1,2] [1,2] [1,2] [1,2] |

    Scenario: a mutant that a lane could not prove has no verdict in the report, and the reason of the lane
      When every job of the hosted gate runs, and lane 1 proves nothing of its first mutant, because "the original fails too"
      Then the mutants of the change are:
        | of | mutator        | status  | killed by              | reason                 |
        | f1 | BlockStatement | Pending |                        | the original fails too |
        | f1 | BooleanLiteral | Killed  | features/f1.feature:76 |                        |
        | f2 | BlockStatement | Killed  | features/f2.feature:7  |                        |
        | f2 | BooleanLiteral | Killed  | features/f2.feature:7  |                        |

    Scenario Outline: a job refuses <given>
      When the jobs of the hosted gate run up to the units
      And <given> is given to "<command>"
      Then the hosted gate refuses it: "<refusal>"
      And "<command>" leaves none of its files

      Examples:
        | given                                | command  | refusal                                     |
        | the plan of another commit           | first 1  | plan de la porte d’un autre commit          |
        | the plan of another first parent     | first 1  | plan de la porte d’un autre commit          |
        | the plan of another source           | first 1  | plan de la porte d’une autre source : modules/m1/src/m.mjs |
        | a plan without its jobs              | first 1  | plan de la porte hors schéma : ✖ Invalid input: expected object, received undefined   → at jobs |
        | no plan                              | first 1  | reports/mutation-plan.json absent           |
        | the first run of another plan        | lane 1   | premier run d’un autre plan                 |
        | a first run with a cost missing      | lane 1   | premier run d’un autre plan                 |
        | no first run                         | units    | reports/first-run.json absent               |
        | no plan                              | evidence | reports/mutation-plan.json absent           |
        | a configuration that is no JSON      | plan     | JSON invalide                               |
        | a configuration without a canary     | plan     | configuration Linux sans canari ou sans mutation |
        | a configuration that judges no mutant | plan    | configuration Linux sans canari ou sans mutation |
        | a Linux job without mutation         | plan     | configuration Linux sans canari ou sans mutation |
        | a configuration without a Linux job  | plan     | configuration Linux sans canari ou sans mutation |
        | no registry of debt                  | plan     | registre de dette illisible : mutation-debt.json |
        | a registry of debt no commit before could read | plan | registre de dette illisible au premier parent : JSON invalide |
        | a first run that is no JSON          | lane 1   | premier run JSON invalide                   |
        | the units of another plan            | unit 1   | restes d’un autre plan                      |
        | units with a mutant of no plan       | unit 1   | restes : mutant ou scénario hors du plan modules/m1/src/m.mjs#99 |
        | units with a scenario of no plan     | unit 1   | restes : mutant ou scénario hors du plan    |
        | no unit at all                       | unit 1   | restes hors schéma : ✖ Too small: expected array to have >=1 items   → at units |

    Scenario: a first run that says nothing of a mutant leaves it no look
      When the jobs of the hosted gate run up to the units
      And a first run without a mutant is given to "lane 1"
      Then the hosted gate refuses it: "premier run sans le mutant modules/m1/src/m.mjs#1"
      And "lane 1" leaves the time of its runs and no answer

    Scenario Outline: a job the plan does not hold is refused: <command>
      When the jobs of the hosted gate run up to the units
      And "<command>" is asked of the hosted gate
      Then the hosted gate refuses it: "<refusal>"

      Examples:
        | command  | refusal                          |
        | first 3  | premier run : lot 3 sur 2        |
        | lane 3   | premier regard : lot 3 sur 2     |
        | unit 3   | restes : lot 3 sur 2             |

    Scenario Outline: "<command>" is no command of the hosted gate, and touches nothing
      Given the jobs of a run left their files
      When "<command>" is asked of the hosted gate
      Then the hosted gate refuses it: "usage : hosted-gate plan | first <n> | evidence | lane <n> | units | unit <n> | collect <suite> <premier run> <regards> <restes>"
      And the files of every job are as they were

      Examples:
        | command                 |
        |                         |
        | plan 1                  |
        | plan 1 1 1 1            |
        | evidence 1              |
        | units 1                 |
        | first                   |
        | first 0                 |
        | first 01                |
        | first 1000              |
        | lane 1 2                |
        | unit -1                 |
        | lane x1                 |
        | lane 1x                 |
        | collect [1] [1] [1]     |
        | collect [1] [1] [1] [] [] |
        | judge                   |

  Rule: a lane holds a bounded time, and what it has no time for goes to the rest

    Scenario: a runner far slower than its estimate leaves mutants, and none is lost
      Given a change of 100 mutants in a suite of 200 scenarios, on a runner where a run takes 60 s before its first scenario
      When every job of the hosted gate runs
      Then the lanes left 51 of the 100 mutants to the rest
      And every mutant of the change is Killed, by one scenario that sees it

    Scenario: a lane whose time is just up begins no other mutant
      Given a change of 4 mutants no scenario sees, each run by one, with lanes that last exactly as long as 3 runs
      When the jobs of the hosted gate run up to the units
      Then the lanes left 1 of the 4 mutants to the rest

  Rule: every job proves its machine on the canary before anything it judges

    Scenario: the runs of a job are those of cucumber-js
      Given a gate repository
      Then a job given no runner runs cucumber-js in the checkout it judges

    Scenario Outline: a machine where <fault> judges nothing: <command>
      Given a change of 4 mutants in a suite of 200 scenarios, with 2 jobs at most in a matrix and a first look of one scenario
      When the jobs of the hosted gate run up to the units
      And "<command>" runs on a machine where <fault>
      Then the hosted gate refuses it: "canari refusé : <why>"
      And "<command>" leaves the time of its runs and no answer

      Examples:
        | command | fault                    | why                                                     |
        | lane 1  | every scenario fails     | - canari modules/probe/src/probe.mjs:1 BlockStatement #modules/probe/src/probe.mjs#1 : Pending, Killed attendu (asserted) - canari modules/probe/src/probe.mjs:2 BooleanLiteral #modules/probe/src/probe.mjs#2 : Pending, Killed attendu (asserted) - canari modules/probe/src/probe.mjs:4 BlockStatement #modules/probe/src/probe.mjs#3 : Pending, Survived attendu (ran) - canari modules/probe/src/probe.mjs:5 BooleanLiteral #modules/probe/src/probe.mjs#4 : Pending, Survived attendu (ran) |
        | unit 1  | no scenario ever fails   | - canari modules/probe/src/probe.mjs:1 BlockStatement #modules/probe/src/probe.mjs#1 : Survived, Killed attendu (asserted) - canari modules/probe/src/probe.mjs:2 BooleanLiteral #modules/probe/src/probe.mjs#2 : Survived, Killed attendu (asserted) |
