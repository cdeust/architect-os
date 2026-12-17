Feature: The full mutation pass is planned from its measured throughput and refused when it cannot end within the hour
  A full pass is one plan job, lanes of two jobs (the native run, then the replay of each verdict), then the judge
  (docs/design/journal/272.md). Its wall clock is estimated from tools/test-gate/full-pass-throughput.json: each class
  of mutant at the mean it was measured to cost, natively and in replay; the waits, the set-up of a job and the dry
  run at their ninetieth percentile; the replay of the whole suite projected from tools/test-gate/replay-limit.json. A
  plan estimated at an hour or more is refused by name, with its numbers. A lane load reads covered/static/Ignored.

  Scenario Outline: the estimate of measured lane <lane> of run <run> stays within its band of what the lane took
    The forty jobs of the twenty lanes that ran to their end: run 48219058428, a pull request gate on 9,554 scenarios,
    and run 50019621820, a gate of main on 12,097, from their job logs and their artifacts gate-mutation-linux-1-N
    (native.json: the static marks) and gate-replay-linux-1-N (timings.json: the Ignored verdicts replayed). The
    covered count holds the mutants without coverage, which the plan cannot tell apart. The mutation job is estimated
    from under to about twice what it took, the slowest runners at the slowest percentile; the replay of a lane of
    thirty verdicts is not predictable lane by lane: one static mutant replays in three seconds when a scenario killed
    it and in fifteen minutes when none did, and the plan only knows the share of each. The scenario below this one
    holds the sum, which is what a lane of thousands of verdicts pays.

    Given the committed throughput of the full pass
    And a suite of <scenarios> scenarios, its whole replay projected from the committed replay limit
    Then a lane of <load> mutants measured at <mutation> s of mutation and <replay> s of replay is estimated within 0.9 to 2.2 times its mutation and 0.39 to 8.3 times its replay

    Examples:
      | run         | lane | scenarios | load   | mutation | replay |
      | 48219058428 | 1    | 9554      | 35/2/0 | 856      | 597    |
      | 48219058428 | 2    | 9554      | 34/2/0 | 1189     | 1265   |
      | 48219058428 | 3    | 9554      | 35/1/0 | 781      | 550    |
      | 48219058428 | 4    | 9554      | 36/0/0 | 912      | 346    |
      | 48219058428 | 5    | 9554      | 35/1/0 | 950      | 217    |
      | 48219058428 | 6    | 9554      | 35/1/1 | 640      | 1836   |
      | 48219058428 | 7    | 9554      | 34/1/0 | 1031     | 168    |
      | 48219058428 | 8    | 9554      | 29/6/0 | 1615     | 266    |
      | 48219058428 | 9    | 9554      | 33/2/0 | 971      | 167    |
      | 48219058428 | 10   | 9554      | 35/0/0 | 891      | 782    |
      | 48219058428 | 11   | 9554      | 34/1/0 | 862      | 253    |
      | 48219058428 | 12   | 9554      | 34/1/0 | 727      | 225    |
      | 48219058428 | 13   | 9554      | 33/2/0 | 1118     | 462    |
      | 48219058428 | 14   | 9554      | 32/2/0 | 962      | 2080   |
      | 48219058428 | 15   | 9554      | 32/2/0 | 964      | 167    |
      | 48219058428 | 16   | 9554      | 34/0/0 | 1080     | 231    |
      | 50019621820 | 1    | 12097     | 46/0/0 | 1572     | 245    |
      | 50019621820 | 2    | 12097     | 62/0/0 | 1244     | 273    |
      | 50019621820 | 3    | 12097     | 57/1/0 | 1892     | 299    |
      | 50019621820 | 4    | 12097     | 29/1/0 | 1185     | 210    |

  Scenario Outline: over the lanes of run <run>, the estimate never falls under what they took, nor reaches two and a half times it
    A lane of the full pass holds about 2,600 verdicts: what bounds the pass is the sum, not one lane of thirty. On each
    measured run the sum of the estimates stays at or over the sum measured, for each of the two jobs: the plan is not
    admitted on an estimate the runs contradict. What admission reads is the slowest lane: its estimate stays at or
    over the slowest lane measured too, whichever lanes they are. Run 48219058428 gave part of the means the estimate uses (the replay of
    a covered verdict, the static marks); run 50019621820 gave none but its share of covered verdicts.

    Given the committed throughput of the full pass
    And a suite of <scenarios> scenarios, its whole replay projected from the committed replay limit
    Then over these measured lanes the estimate of each job lies between 1.0 and 2.5 times what it took:
      | <lanes> |
    And the estimate of their slowest lane lies between 1.0 and 2.5 times their slowest measured lane, both jobs together

    Examples:
      | run         | scenarios | lanes                                                                                                                                                                                                                                                                       |
      | 48219058428 | 9554      | 35/2/0 856 597, 34/2/0 1189 1265, 35/1/0 781 550, 36/0/0 912 346, 35/1/0 950 217, 35/1/1 640 1836, 34/1/0 1031 168, 29/6/0 1615 266, 33/2/0 971 167, 35/0/0 891 782, 34/1/0 862 253, 34/1/0 727 225, 33/2/0 1118 462, 32/2/0 962 2080, 32/2/0 964 167, 34/0/0 1080 231 |
      | 50019621820 | 12097     | 46/0/0 1572 245, 62/0/0 1244 273, 57/1/0 1892 299, 29/1/0 1185 210                                                                                                                                                                                                          |

  Scenario Outline: on the measured throughput, <plan> is refused
    Twelve lanes of the tree of journal 272 (31,474 mutants: 30,003 covered, 1,448 static by the planner's reading,
    23 Ignored) on the twelve free jobs: no worker count admits it, the replay of one verdict at a time is most of it.
    The lane of the canary alone, its eight covered mutants, ends within the hour, but on the judge's lower bound.

    Given the committed throughput of the full pass
    And the committed throughput runs <workers> workers per runner
    And a suite of 12097 scenarios, its whole replay projected from the committed replay limit
    When the full pass is estimated for <load> mutants shared by <lanes> lanes
    Then the full pass is refused with "<reason>"

    Examples:
      | plan                                                   | workers | lanes | load         | reason                                                                             |
      | the tree on twelve lanes                               | 1       | 12    | 30003/1448/23 | passage complet refusé : 12 lot(s), 1321 min estimées, au moins 60                 |
      | the tree on twelve lanes of sixteen workers            | 16      | 12    | 30003/1448/23 | passage complet refusé : 12 lot(s), 826 min estimées, au moins 60                  |
      | the lane of the canary alone, its eight covered mutants | 1       | 1     | 8/0/0        | passage complet refusé : 1 lot(s), 31 min estimées sur des bornes basses : judgeMs |

  Scenario: once the levers of journal 272 land, the same tree is admitted within the hour
    Sixteen workers per runner (the parallel suite, journal 273), sixteen replay processes per lane (the parallel
    replay), sixty simultaneous jobs (a larger runner plan) and the judge measured: the pass opens the fewest lanes it
    estimates to end within the hour, thirty-three, and thirty-two would not.

    Given the committed throughput of the full pass
    And the committed throughput runs 16 workers per runner, 16 replay processes and 60 concurrent jobs, its judge measured
    And a suite of 12097 scenarios, its whole replay projected from the committed replay limit
    When the lanes of 30003/1448/23 mutants in 344 groups are counted, each count filled as evenly as it divides
    Then the pass opens 33 lanes, estimated at 3578545 ms and admitted
    And on 32 lanes it would be refused with "passage complet refusé : 32 lot(s), 61 min estimées, au moins 60"

  Scenario Outline: the two jobs of a lane and the wall clock of a pass, with <workers> workers and <processes> replay processes
    Every term a round number, a static mutant surviving natively once in four and replaying the whole suite once in
    two, the dry run measured on 1,000 scenarios and a suite of 2,000: the dry run doubles, the workers share the
    native mutants and never the dry run, the replay processes share the verdicts and never the set-up, and a lane
    that replays the whole suite runs it once more on the original code first.

    Given a full-pass throughput with <workers> workers per runner, <processes> replay processes and 2 free jobs, whose terms are:
      | planPickupMs          | 1000  |
      | planMs                | 2000  |
      | lanePickupMs          | 3000  |
      | laneSetupMs           | 5000  |
      | dryRunMs              | 70000 |
      | dryRunScenarios       | 1000  |
      | coveredMs             | 11000 |
      | staticMs              | 20000 |
      | staticWholeSuite      | 1/4   |
      | replayPickupMs        | 13000 |
      | replaySetupMs         | 17000 |
      | replayVerdictMs       | 19000 |
      | replayStaticKilledMs  | 4000  |
      | replayStaticWholeSuite | 1/2  |
      | judgePickupMs         | 23000 |
      | judgeMs               | 29000 |
    And a suite of 2000 scenarios whose whole replay takes 31000 ms
    Then lanes of "<loads>" mutants take "<mutation>" ms of mutation, "<replay>" ms of replay and the pass <wall> ms

    Examples:
      | workers | processes | loads         | mutation       | replay        | wall   |
      | 1       | 1         | 0/0/0         | 145000         | 17000         | 233000 |
      | 1       | 1         | 2/0/0         | 167000         | 55000         | 293000 |
      | 2       | 1         | 2/0/0         | 156000         | 55000         | 282000 |
      | 1       | 2         | 2/0/0         | 167000         | 36000         | 274000 |
      | 1       | 1         | 0/1/0         | 195000         | 50000         | 316000 |
      | 2       | 1         | 0/1/0         | 170000         | 50000         | 291000 |
      | 1       | 1         | 0/2/0         | 245000         | 83000         | 399000 |
      | 1       | 1         | 0/0/1         | 145000         | 79000         | 295000 |
      | 1       | 1         | 0/0/2         | 145000         | 110000        | 326000 |
      | 1       | 2         | 0/0/2         | 145000         | 63500         | 279500 |
      | 1       | 1         | 2/0/0, 0/0/1  | 167000, 145000 | 55000, 79000  | 295000 |

  Scenario Outline: a plan is admitted under the hour only when no term is a lower bound
    Given a full-pass throughput with 1 workers per runner, 1 replay processes and 1 free jobs, whose terms are:
      | planPickupMs           | 1000      |
      | planMs                 | 2000      |
      | lanePickupMs           | 3000      |
      | laneSetupMs            | 5000      |
      | dryRunMs               | 70000     |
      | dryRunScenarios        | 1000      |
      | coveredMs              | 11000     |
      | staticMs               | 20000     |
      | staticWholeSuite       | 1/4       |
      | replayPickupMs         | 13000     |
      | replaySetupMs          | 17000     |
      | replayVerdictMs        | 19000     |
      | replayStaticKilledMs   | 4000      |
      | replayStaticWholeSuite | 1/2       |
      | judgePickupMs          | 23000     |
      | judgeMs                | <judgeMs> |
    And a suite of 1000 scenarios whose whole replay takes 31000 ms
    And the lower bounds of the throughput are "<lowerBounds>"
    When the full pass is estimated for 2/0/0 mutants shared by 1 lanes
    Then the full pass is <verdict>

    Examples:
      | judgeMs | lowerBounds     | verdict                                                                                                  |
      | 3405999 |                 | admitted, estimated at 3599999 ms                                                                        |
      | 3406000 |                 | refused with "passage complet refusé : 1 lot(s), 60 min estimées, au moins 60"                           |
      | 3406000 | judgeMs         | refused with "passage complet refusé : 1 lot(s), 60 min estimées, au moins 60"                           |
      | 3405999 | judgeMs         | refused with "passage complet refusé : 1 lot(s), 60 min estimées sur des bornes basses : judgeMs"        |
      | 29000   | judgeMs, planMs | refused with "passage complet refusé : 1 lot(s), 4 min estimées sur des bornes basses : judgeMs, planMs" |

  Scenario Outline: the lanes a pass opens follow its workers per runner: <workers> workers, <load> mutants in <groups> groups
    A mutant costs ten minutes on one worker and every other term a millisecond: the pass opens the fewest lanes it
    can end in within the hour, as many as its free jobs when none can, and fills only a count whose lanes, even
    perfectly balanced, could be admitted, never the most.

    Given a full-pass throughput with <workers> workers per runner, 1 replay processes and 4 free jobs, whose terms are:
      | planPickupMs           | 1      |
      | planMs                 | 1      |
      | lanePickupMs           | 1      |
      | laneSetupMs            | 1      |
      | dryRunMs               | 1      |
      | dryRunScenarios        | 1      |
      | coveredMs              | 600000 |
      | staticMs               | 1      |
      | staticWholeSuite       | 0/1    |
      | replayPickupMs         | 1      |
      | replaySetupMs          | 1      |
      | replayVerdictMs        | 1      |
      | replayStaticKilledMs   | 1      |
      | replayStaticWholeSuite | 0/1    |
      | judgePickupMs          | 1      |
      | judgeMs                | 1      |
    And a suite of 1 scenarios whose whole replay takes 1 ms
    When the lanes of <load> mutants in <groups> groups are counted, each count filled as evenly as it divides
    Then the pass opens <lanes> lanes, filling "<filled>", estimated at <estimate> ms and <verdict>

    Examples:
      | workers | load    | groups | lanes | filled | estimate | verdict  |
      | 1       | 12/0/0  | 12     | 3     | 3      | 2400013  | admitted |
      | 2       | 12/0/0  | 12     | 2     | 2      | 1800015  | admitted |
      | 4       | 12/0/0  | 12     | 1     | 1      | 1800021  | admitted |
      | 2       | 13/0/0  | 13     | 2     | 2      | 2100016  | admitted |
      | 1       | 17/0/0  | 17     | 4     | 3      | 3000014  | admitted |
      | 1       | 30/0/0  | 30     | 4     |        | 4800017  | refused  |
      | 1       | 12/0/0  | 2      | 2     |        | 3600015  | refused  |
      | 1       | 0/0/0   | 0      | 1     |        | 9        | admitted |
