Feature: One machine judges a change as the hosted jobs do, and leaves the same report
  tools/test-gate/src/infrastructure/local-mutants.ts: `test-gate first-run` writes what Stryker plays, `test-gate
  mutants` judges every mutant from what it left (tools/test-gate/gate.sh). The scenarios are played by the model of
  features/steps/campaign.ts.

  Background:
    Given a gate repository

  Scenario Outline: <mutants> mutants in a suite of <scenarios> scenarios are one part, whatever the jobs hold
    Given a change of <mutants> mutants in a suite of <scenarios> scenarios, with jobs of <seconds> s
    When every job of the hosted gate runs
    And one machine judges the same change
    Then it played the first run in one part of <all> scenarios, then answered "mutants : <judged> jugé(s)"
    And its mutation report is the one of the hosted jobs, byte for byte

    Examples:
      | mutants | scenarios | seconds | all | judged |
      | 4       | 200       | 13      | 202 | 8      |
      | 60      | 300       | 20      | 302 | 64     |

  Scenario Outline: the gate refuses "<command>" where no job judges a mutant
    When the gate command "<command>" runs
    Then the gate exits with 1
    And the gate output is:
      """
      porte de test : configuration Linux sans canari ou sans mutation
      """

    Examples:
      | command   |
      | first-run |
      | mutants   |

  Scenario: a mutant that any scenario may see is run on the whole suite, its first look and what the look left
    Given a change whose one mutant runs at load, seen by the last of 2000 scenarios alone
    When one machine judges the change
    Then every scenario of the suite ran once on that mutant, in 2 parts, and "features/f20.feature:102" once more alone
    And the mutants of the change are:
      | of   | mutator        | status | killed by              |
      | flag | BooleanLiteral | Killed | features/f20.feature:102 |

  Scenario: each mutant has the status that its own scenarios give it, whether its first look held them or not
    Given a change whose functions are each run by all of 2000 scenarios:
      | function | seen by                  | how    |
      | early    | features/f1.feature:3    | fails  |
      | late     | features/f20.feature:102 | fails  |
      | endless  | features/f20.feature:101 | hangs  |
      | broken   | features/f20.feature:100 | breaks |
      | unseen   |                          |        |
    When one machine judges the change
    Then the mutants of the change are:
      | id                     | of      | mutator        | status       | killed by                |
      | modules/m/src/m.mjs#1  | early   | BlockStatement | Killed       | features/f1.feature:3    |
      | modules/m/src/m.mjs#2  | early   | BooleanLiteral | Killed       | features/f1.feature:3    |
      | modules/m/src/m.mjs#3  | late    | BlockStatement | Killed       | features/f20.feature:102 |
      | modules/m/src/m.mjs#4  | late    | BooleanLiteral | Killed       | features/f20.feature:102 |
      | modules/m/src/m.mjs#5  | endless | BlockStatement | Timeout      |                          |
      | modules/m/src/m.mjs#6  | endless | BooleanLiteral | Timeout      |                          |
      | modules/m/src/m.mjs#7  | broken  | BlockStatement | RuntimeError |                          |
      | modules/m/src/m.mjs#8  | broken  | BooleanLiteral | RuntimeError |                          |
      | modules/m/src/m.mjs#9  | unseen  | BlockStatement | Survived     |                          |
      | modules/m/src/m.mjs#10 | unseen  | BooleanLiteral | Survived     |                          |
    And the first looks left the mutants of "late, endless, broken, unseen" to the rest, and together they hold every scenario once

  Scenario: a source that changes while its mutants are judged is mutated no more, and what is left of them has no verdict
    Given a change of 4 mutants in a suite of 200 scenarios
    When one machine judges the change, and the first control of a mutant of it leaves a line more in its source
    Then the mutants of the change are:
      | id                     | of | mutator        | status  | killed by | reason                                               |
      | modules/m1/src/m.mjs#1 | f1 | BlockStatement | Pending |           | témoin : features/f1.feature:76 : FAILED             |
      | modules/m1/src/m.mjs#2 | f1 | BooleanLiteral | Pending |           | le fichier du dépôt diffère de celui de l’inventaire |
      | modules/m1/src/m.mjs#3 | f2 | BlockStatement | Pending |           | le fichier du dépôt diffère de celui de l’inventaire |
      | modules/m1/src/m.mjs#4 | f2 | BooleanLiteral | Pending |           | le fichier du dépôt diffère de celui de l’inventaire |

  Scenario Outline: "<command>" refuses <given>, and leaves no file an earlier run left
    Given a change of 4 mutants in a suite of 200 scenarios
    And one machine judges the change
    When "<command>" is run again with <given>
    Then the gate of one machine refuses it: "<refusal>"
    And none of these files is left: "<files>"

    Examples:
      | command   | given                    | refusal                                                   | files |
      | mutants   | no plan                  | reports/mutation-plan.json absent                         | reports/mutation/mutation.json, reports/mutation/found.json, reports/mutation/timings.json |
      | mutants   | no report of Stryker     | reports/first-run/native.json absent                      | reports/mutation/mutation.json, reports/mutation/found.json, reports/mutation/timings.json |
      | mutants   | no times of the first run | reports/first-run/times.json absent                      | reports/mutation/mutation.json, reports/mutation/found.json, reports/mutation/timings.json |
      | mutants   | the plan of another commit | plan de la porte d’un autre commit                      | reports/mutation/mutation.json, reports/mutation/found.json, reports/mutation/timings.json |
      | first-run | a policy that is no JSON | tools/test-gate/hosted-work.json : JSON invalide          | reports/mutation-plan.json, reports/first-run/part.json, reports/first-run/native.json, reports/first-run/times.json |
