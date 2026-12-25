Feature: The hosted gate divides its work by the measured size of the work, so a run gives short jobs to a small change and long ones to a large one
  tools/test-gate/src/domain/work.ts. A division decides where a scenario or a mutant runs, never whether it is judged:
  every one of them is in one job and one only, whatever its size.

  Rule: a stage opens the jobs that end it soonest, for a share between what opening one costs and what its limit holds

    Background:
      Given jobs of 600 s at most that cost 90 s to open, 20 at once, 256 at most in a matrix

    Scenario Outline: a stage of <work> s opens <jobs> job(s)
      Then <work> s of work open <jobs> jobs

      Examples: one job at least, then the nearest number to shares of what opening one costs, up to one round of them
        | work | jobs |
        | 0    | 1    |
        | 134  | 1    |
        | 135  | 2    |
        | 900  | 10   |
        | 1800 | 20   |

      Examples: then whole rounds, of longer jobs as the work grows
        | work  | jobs |
        | 8099  | 20   |
        | 8100  | 40   |
        | 22499 | 40   |
        | 22500 | 60   |
        | 36000 | 60   |

      Examples: then as many as their limit asks for, up to what a matrix holds
        | work    | jobs |
        | 36001   | 61   |
        | 153600  | 256  |
        | 1000000 | 256  |

    Scenario Outline: two divisions that start together share the machines: <work> s of a stage of <stage> s
      Then <work> s of a stage of <stage> s open <jobs> jobs

      Examples:
        | work | stage | jobs |
        | 1590 | 3026  | 11   |
        | 1436 | 3026  | 9    |

    Scenario Outline: on machines as unequal as those that were measured, no other number of jobs ends a stage of <work> s much sooner
      Then a stage of <work> s lasts at most <more> % longer than with the best number of jobs

      Examples:
        | work   | more |
        | 1800   | 5    |
        | 3026   | 5    |
        | 8000   | 5    |
        | 8100   | 10   |
        | 14400  | 5    |
        | 39366  | 5    |
        | 49896  | 5    |
        | 90000  | 5    |
        | 400000 | 5    |

    Scenario Outline: the plan says of each division how many jobs hold it and what each one holds: <work> s
      Then the division of <work> s reads "<said>"

      Examples:
        | work   | said                                                                                      |
        | 50     | suite : 1 job(s), 50 s chacun                                                             |
        | 3630   | suite : 20 job(s), 182 s chacun                                                           |
        | 153600 | suite : 256 job(s), 600 s chacun                                                          |
        | 153601 | suite : 256 job(s), 601 s chacun ; le travail en demandait 257, une matrice en tient 256  |
        | 307200 | suite : 256 job(s), 1200 s chacun ; le travail en demandait 512, une matrice en tient 256 |

  Scenario Outline: <items> items dealt among <parts> parts are each in one part, and the parts differ by one item at most
    Then <items> items dealt among <parts> parts are each in one, in their order, and neighbours are apart

    Examples:
      | items | parts |
      | 1     | 1     |
      | 7     | 3     |
      | 5     | 8     |
      | 20000 | 256   |

  Scenario Outline: the component of <file> is <component>
    Then the component of "<file>" is "<component>"

    Examples:
      | file                             | component          |
      | packages/sandbox/src/a.ts        | packages/sandbox/  |
      | services/memory/worker/a.ts      | services/memory/   |
      | modules/broker/src/deep/a.ts     | modules/broker/    |
      | tools/test-gate/canary/canary.ts | tools/test-gate/   |
      | data/src/a.ts                    | data/              |
      | gateway/src/a.ts                 | gateway/           |
      | plugins/architect-os/lib/a.mjs   | none               |
      | features/data/src/a.ts           | none               |
      | packages/a.ts                    | none               |
      | database/src/a.ts                | none               |

  Rule: the first look at a mutant plays the scenarios most likely to see it, up to what opening a job costs

    Background:
      Given a first look of 10 s at most
      And a suite whose scenarios last:
        | scenario                     | s |
        | features/a.feature:1         | 4 |
        | modules/m/features/a.feature:1 | 6 |
        | modules/m/features/a.feature:2 | 1 |
        | modules/m/features/b.feature:1 | 3 |
        | modules/n/features/a.feature:1 | 2 |
        | modules/n/features/a.feature:2 | 5 |

    Scenario: the scenarios that ran it, all of them when they fit, in the order of the suite
      When a mutant of "modules/m/src/m.ts" is run by "modules/n/features/a.feature:1, features/a.feature:1"
      Then its first look plays "features/a.feature:1, modules/n/features/a.feature:1"
      And nothing is left

    Scenario: those of its component come before the faster ones of another
      When a mutant of "modules/m/src/m.ts" is run by "modules/m/features/a.feature:1, modules/m/features/b.feature:1, modules/n/features/a.feature:1"
      Then its first look plays "modules/m/features/a.feature:1, modules/m/features/b.feature:1"
      And "modules/n/features/a.feature:1" are left

    Scenario: a scenario that fills the time exactly is played, and one more is not
      When a mutant of "modules/m/src/m.ts" is run by "features/a.feature:1, modules/m/features/a.feature:1, modules/m/features/a.feature:2"
      Then its first look plays "modules/m/features/a.feature:1, modules/m/features/a.feature:2"
      And "features/a.feature:1" are left

    Scenario: one scenario at least, however long it lasts
      Given a first look of 1 s at most
      When a mutant of "modules/m/src/m.ts" is run by "modules/m/features/a.feature:1"
      Then its first look plays "modules/m/features/a.feature:1"
      And nothing is left

    Scenario: a mutant that runs at load may be seen by any scenario, those that ran its file first
      When a mutant of "modules/m/src/m.ts" that runs at load is in a file run by "modules/m/features/a.feature:1, modules/n/features/a.feature:1"
      Then its first look plays "modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/n/features/a.feature:1"
      And "features/a.feature:1, modules/m/features/b.feature:1, modules/n/features/a.feature:2" are left

    Scenario: without a scenario that ran its file, those of its component come first, the fastest of them before
      When a mutant of "modules/m/src/m.ts" that runs at load is in a file run by ""
      Then its first look plays "modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/m/features/b.feature:1"
      And "features/a.feature:1, modules/n/features/a.feature:1, modules/n/features/a.feature:2" are left

    Scenario: a file outside every component has no component to prefer
      When a mutant of "src/m.ts" that runs at load is in a file run by ""
      Then its first look plays "features/a.feature:1, modules/m/features/a.feature:2, modules/m/features/b.feature:1, modules/n/features/a.feature:1"
      And "modules/m/features/a.feature:1, modules/n/features/a.feature:2" are left

    Scenario: a mutant no scenario runs has nothing to play
      When a mutant of "modules/m/src/m.ts" is run by ""
      Then its first look plays ""
      And nothing is left

  Rule: the first run plays what the change needs, or what the canary needs when the change holds no mutant

    Scenario Outline: <mutants> mutant(s), of which <aside> set aside, with the canary in "<canary>"
      Given jobs of 1 s at most that cost 1 s to open, 20 at once, 256 at most in a matrix
      And a scenario takes 200 ms and a mutant 400 ms
      When a change of <mutants> mutant(s), <aside> of them set aside, is planned with the canary "<canary>", a functional suite of 11 scenarios and the scenarios "features/a.feature:1, modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/n/features/m.feature:1, features/modules/m/b.feature:1, modules/m/features/c.feature:1"
      Then its first run plays "<played>"
      And the plan opens 3 job(s) for the suite, <first> for the first run and <lanes> for the looks

      Examples:
        | mutants | aside | canary             | first | lanes | played |
        | 0       | 0     | modules/m/src/c.ts | 1     | 1     | modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/m/features/c.feature:1 |
        | 0       | 0     | src/c.ts           | 2     | 1     | features/a.feature:1, modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/n/features/m.feature:1, features/modules/m/b.feature:1, modules/m/features/c.feature:1 |
        | 1       | 1     | modules/m/src/c.ts | 2     | 1     | features/a.feature:1, modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/n/features/m.feature:1, features/modules/m/b.feature:1, modules/m/features/c.feature:1 |
        | 6       | 0     | modules/m/src/c.ts | 2     | 3     | features/a.feature:1, modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/n/features/m.feature:1, features/modules/m/b.feature:1, modules/m/features/c.feature:1 |
        | 6       | 4     | modules/m/src/c.ts | 2     | 1     | features/a.feature:1, modules/m/features/a.feature:1, modules/m/features/a.feature:2, modules/n/features/m.feature:1, features/modules/m/b.feature:1, modules/m/features/c.feature:1 |

    Scenario: the suite and its first run start together, and share the machines
      Given jobs of 600 s at most that cost 90 s to open, 20 at once, 256 at most in a matrix
      And a scenario takes 200000 ms and a mutant 100000 ms
      When a change of 3 mutant(s), 0 of them set aside, is planned with the canary "src/c.ts", a functional suite of 11 scenarios and the scenarios "features/a.feature:1, features/a.feature:2, features/a.feature:3, features/a.feature:4, features/a.feature:5, features/a.feature:6"
      Then the plan opens 13 job(s) for the suite, 7 for the first run and 3 for the looks

    Scenario: a plan with a file and no mutants listed for it is no plan
      Then a plan with a lot that names no file and no mutants is refused: "plan de la porte hors schéma : ✖ Invalid input: expected string, received undefined   → at lots[0].file ✖ Invalid input: expected array, received undefined   → at lots[0].mutants"

  Rule: what the first looks leave is cut into units of about one job, a mutant's scenarios among several when they fill more

    Scenario Outline: <mutants> mutants with <each> scenarios of <ms> ms each left are <jobs> unit(s)
      Given jobs of 600 s at most that cost 90 s to open, 20 at once, 256 at most in a matrix
      When <mutants> mutants each have <each> scenarios of <ms> ms left, and a run costs 1940 ms before its first scenario
      Then they are cut into <jobs> units
      And every scenario of every mutant is in one unit and one only, in its order
      And no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant

      Examples:
        | mutants | each   | ms  | jobs |
        | 0       | 0      | 114 | 1    |
        | 3       | 0      | 114 | 1    |
        | 1       | 1      | 114 | 1    |
        | 40      | 100    | 114 | 8    |
        | 1       | 20000  | 114 | 20   |
        | 1       | 16388  | 114 | 20   |
        | 2       | 100000 | 114 | 60   |
        | 700     | 400    | 114 | 60   |

    Scenario: a mutant with nothing left takes no place among those that have some
      Given jobs of 600 s at most that cost 90 s to open, 20 at once, 256 at most in a matrix
      When mutants have "0, 3000, 0, 1, 2500, 0" scenarios of 114 ms left, and a run costs 1940 ms before its first scenario
      Then they are cut into 7 units
      And every scenario of every mutant is in one unit and one only, in its order
      And no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant

    Scenario: many mutants with nothing left cost nothing, before one that has some
      Given jobs of 600 s at most that cost 90 s to open, 20 at once, 256 at most in a matrix
      When 200 mutants have nothing left before one with 10 scenarios of 114 ms, and a run costs 1940 ms before its first scenario
      Then they are cut into 1 units
      And no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant
