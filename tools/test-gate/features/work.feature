Feature: The hosted gate divides its work by the measured size of the work, so a run lasts about the same as the suite grows
  tools/test-gate/src/domain/work.ts. A division decides where a scenario or a mutant runs, never whether it is judged:
  every one of them is in one job and one only, whatever its size.

  Scenario Outline: <work> s of work, 100 s to a job and 20 jobs at once, open <jobs> jobs
    Given jobs of 100 s, 20 at once, 256 at most in a matrix
    Then <work> s of work open <jobs> jobs

    Examples: a job for each share that is filled, one at least
      | work | jobs |
      | 0    | 1    |
      | 100  | 1    |
      | 101  | 2    |
      | 1600 | 16   |
      | 1601 | 17   |
      | 2000 | 20   |

    Examples: past the jobs that run at once, whole rounds of them
      | work  | jobs |
      | 2001  | 40   |
      | 4000  | 40   |
      | 4001  | 60   |
      | 24000 | 240  |

    Examples: up to what a matrix holds
      | work    | jobs |
      | 24001   | 256  |
      | 1000000 | 256  |

  Scenario Outline: the plan says of each division how many jobs hold it and what each one holds: <work> s
    Given jobs of 100 s, 20 at once, 256 at most in a matrix
    Then the division of <work> s reads "<said>"

    Examples:
      | work  | said                                                                                        |
      | 50    | suite : 1 job(s), 50 s chacun                                                               |
      | 1601  | suite : 17 job(s), 95 s chacun                                                              |
      | 25600 | suite : 256 job(s), 100 s chacun                                                            |
      | 25601 | suite : 256 job(s), 101 s chacun ; le travail en demandait 257, une matrice en tient 256    |
      | 51200 | suite : 256 job(s), 200 s chacun ; le travail en demandait 512, une matrice en tient 256    |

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
      Given jobs of 1 s, 20 at once, 256 at most in a matrix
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

    Scenario: a plan with a file and no mutants listed for it is no plan
      Then a plan with a lot that names no file and no mutants is refused: "plan de la porte hors schéma : ✖ Invalid input: expected string, received undefined   → at lots[0].file ✖ Invalid input: expected array, received undefined   → at lots[0].mutants"

  Rule: what the first looks leave is cut into units of about one job, a mutant's scenarios among several when they fill more

    Scenario Outline: <mutants> mutants with <each> scenarios of <ms> ms each left are <jobs> unit(s)
      Given jobs of 260 s, 20 at once, 256 at most in a matrix
      When <mutants> mutants each have <each> scenarios of <ms> ms left, and a run costs 1940 ms before its first scenario
      Then they are cut into <jobs> units
      And every scenario of every mutant is in one unit and one only, in its order
      And no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant

      Examples:
        | mutants | each   | ms  | jobs |
        | 0       | 0      | 114 | 1    |
        | 3       | 0      | 114 | 1    |
        | 1       | 1      | 114 | 1    |
        | 40      | 100    | 114 | 3    |
        | 1       | 20000  | 114 | 9    |
        | 1       | 16388  | 114 | 8    |
        | 2       | 100000 | 114 | 100  |
        | 700     | 400    | 114 | 140  |

    Scenario: a mutant with nothing left takes no place among those that have some
      Given jobs of 260 s, 20 at once, 256 at most in a matrix
      When mutants have "0, 3000, 0, 1, 2500, 0" scenarios of 114 ms left, and a run costs 1940 ms before its first scenario
      Then they are cut into 3 units
      And every scenario of every mutant is in one unit and one only, in its order
      And no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant

    Scenario: many mutants with nothing left cost nothing, before one that has some
      Given jobs of 260 s, 20 at once, 256 at most in a matrix
      When 200 mutants have nothing left before one with 10 scenarios of 114 ms, and a run costs 1940 ms before its first scenario
      Then they are cut into 1 units
      And no unit is empty but the only one of nothing left, and none passes its share by more than one scenario and the runs of one mutant
