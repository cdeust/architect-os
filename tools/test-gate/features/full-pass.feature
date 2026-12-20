Feature: The full mutation pass is planned from its measured throughput and refused when it cannot end within the hour
  A full pass is one plan job, lanes of two jobs (the native run, then the replay of each verdict), then the judge
  (docs/design/journal/272.md). It ends with its slowest lane, so a lane is estimated at its mean plus three standard
  deviations of what the plan cannot know (tools/test-gate/full-pass-throughput.json): the wait for its runners, the
  speed of each runner, and how many of its mutants cost a run of the whole suite or a replay stopped at its limit. A
  plan estimated at an hour or more is refused by name, with its numbers. A lane load reads covered/static/Ignored,
  as the planner reads it; a spread reads mean~deviation and a share count/observed.

  Scenario Outline: measured lane <lane> of run <run> took no longer than its estimate
    The forty jobs of the twenty lanes that ran to their end: run 48219058428, a pull request gate on 9,554 scenarios,
    and run 50019621820, a gate of main on 12,097, from their job logs and their artifacts gate-mutation-linux-1-N
    (native.json) and gate-replay-linux-1-N (timings.json). Each lane is given as the planner reads it, not as Stryker
    marked it: the planner read 7 static mutants where Stryker marked 26. No job took longer than its estimate; the
    nearest are the replay of lane 14 (1.21 times: one static mutant replayed the whole suite twice on a slow runner)
    and the mutation of lane 8 (1.33 times: six static mutants where the planner read one). The other side is wide
    for a lane of thirty verdicts and says so: such a lane is estimated as if it may hold one mutant that replays the
    whole suite, and most hold none.

    Given the committed throughput of the full pass
    And a suite of <scenarios> scenarios
    And a lane of <load> mutants
    Then its mutation, measured at <mutation> s, took no longer than its estimate, which is at most 3.5 times it
    And its replay, measured at <replay> s, took no longer than its estimate, which is at most 16 times it

    Examples:
      | run         | lane | scenarios | load   | mutation | replay |
      | 48219058428 | 1    | 9554      | 37/0/0 | 856      | 597    |
      | 48219058428 | 2    | 9554      | 36/0/0 | 1189     | 1265   |
      | 48219058428 | 3    | 9554      | 36/0/0 | 781      | 550    |
      | 48219058428 | 4    | 9554      | 36/0/0 | 912      | 346    |
      | 48219058428 | 5    | 9554      | 36/0/0 | 950      | 217    |
      | 48219058428 | 6    | 9554      | 36/0/1 | 640      | 1836   |
      | 48219058428 | 7    | 9554      | 34/1/0 | 1031     | 168    |
      | 48219058428 | 8    | 9554      | 34/1/0 | 1615     | 266    |
      | 48219058428 | 9    | 9554      | 34/1/0 | 971      | 167    |
      | 48219058428 | 10   | 9554      | 35/0/0 | 891      | 782    |
      | 48219058428 | 11   | 9554      | 35/0/0 | 862      | 253    |
      | 48219058428 | 12   | 9554      | 35/0/0 | 727      | 225    |
      | 48219058428 | 13   | 9554      | 35/0/0 | 1118     | 462    |
      | 48219058428 | 14   | 9554      | 33/1/0 | 962      | 2080   |
      | 48219058428 | 15   | 9554      | 33/1/0 | 964      | 167    |
      | 48219058428 | 16   | 9554      | 34/0/0 | 1080     | 231    |
      | 50019621820 | 1    | 12097     | 46/0/0 | 1572     | 245    |
      | 50019621820 | 2    | 12097     | 62/0/0 | 1244     | 273    |
      | 50019621820 | 3    | 12097     | 57/1/0 | 1892     | 299    |
      | 50019621820 | 4    | 12097     | 29/1/0 | 1185     | 210    |

  Scenario Outline: lane <lane> of the stopped full pass had taken no longer than the estimate of what it had tested
    The twelve lanes of run 50019634828, the only lanes of a full pass measured, stopped before any ended: for each,
    the covered mutants it had tested and the seconds since its job began, from its job log. Stryker tests the static
    mutants last, so none of these states holds one, and the estimate counts none. The nearest is lane 6, on the
    slowest runner (9.4 s a mutant where the mean is 5.8): 1.12 times.

    Given the committed throughput of the full pass
    And the committed throughput counts no static mutant the planner did not read
    And a suite of 12097 scenarios
    Then a lane that had tested <tested> covered mutants <seconds> s after its job began took no longer than the estimate of their mutation, which is at most 2.7 times it

    Examples:
      | lane | tested | seconds |
      | 1    | 472    | 2378    |
      | 2    | 484    | 3499    |
      | 3    | 471    | 3244    |
      | 4    | 396    | 3765    |
      | 5    | 391    | 3148    |
      | 6    | 213    | 3286    |
      | 7    | 419    | 3851    |
      | 8    | 466    | 3206    |
      | 9    | 474    | 3066    |
      | 10   | 278    | 3392    |
      | 11   | 297    | 3377    |
      | 12   | 419    | 3864    |

  Scenario Outline: over the lanes of run <run>, the means of the estimate stay near what the lanes took, and its slowest lane over theirs
    The mean of a lane is what the reserve is added to: summed over a run it must not drift from what was measured, or
    the reserve would hide a bias. The mutation of both runs stays within a third over. The replay of 48219058428
    stays within a sixth over; that of 50019621820 is 3.8 times over, and that is a limit of the data, not a band to
    trust: its 190 mutants are in files where Stryker marked 2 static mutants, none replaying the whole suite, while
    the estimate charges each lane the share of static mutants of the lanes of a full pass. What admission reads is
    the slowest lane: no run had a lane slower than the slowest estimate.

    Given the committed throughput of the full pass
    And a suite of <scenarios> scenarios
    And these measured lanes, each its load and the seconds of its mutation and of its replay:
      | <lanes> |
    Then over these lanes the mean of their mutation lies between 1.0 and 1.3 times what it took
    And over these lanes the mean of their replay lies between <low> and <high> times what it took
    And their slowest lane, both jobs together, took no longer than the slowest estimate, which is at most 3.0 times it

    Examples:
      | run         | scenarios | low | high | lanes                                                                                                                                                                                                                                                                 |
      | 48219058428 | 9554      | 1.0 | 1.2  | 37/0/0 856 597, 36/0/0 1189 1265, 36/0/0 781 550, 36/0/0 912 346, 36/0/0 950 217, 36/0/1 640 1836, 34/1/0 1031 168, 34/1/0 1615 266, 34/1/0 971 167, 35/0/0 891 782, 35/0/0 862 253, 35/0/0 727 225, 35/0/0 1118 462, 33/1/0 962 2080, 33/1/0 964 167, 34/0/0 1080 231 |
      | 50019621820 | 12097     | 3.8 | 3.9  | 46/0/0 1572 245, 62/0/0 1244 273, 57/1/0 1892 299, 29/1/0 1185 210                                                                                                                                                                                                    |

  Scenario: the longest whole-suite run of the replay limit agrees with the run the throughput estimates
    Given the committed throughput of the full pass
    Then the longest run of the whole suite the committed replay limit holds lies between the mean of a run and its estimate

  Scenario Outline: on the measured throughput, <plan> is refused
    Twelve lanes of the tree of journal 272 (31,474 mutants: 30,003 covered, 1,448 static by the planner's reading,
    23 Ignored) on the twelve free jobs: no worker count admits it, the replay of one verdict at a time is most of it.
    The lane of the canary alone, its eight covered mutants, ends within the hour, but on the judge's lower bound.

    Given the committed throughput of the full pass
    And the committed throughput runs <workers> workers per runner
    And a suite of 12097 scenarios
    When the full pass is estimated for <load> mutants shared by <lanes> lanes
    Then the full pass is refused with "<reason>"

    Examples:
      | plan                                                    | workers | lanes | load          | reason                                                                             |
      | the tree on twelve lanes                                | 1       | 12    | 30003/1448/23 | passage complet refusé : 12 lot(s), 1754 min estimées, au moins 60                 |
      | the tree on twelve lanes of sixteen workers             | 16      | 12    | 30003/1448/23 | passage complet refusé : 12 lot(s), 1107 min estimées, au moins 60                 |
      | the lane of the canary alone, its eight covered mutants | 1       | 1     | 8/0/0         | passage complet refusé : 1 lot(s), 50 min estimées sur des bornes basses : judgeMs |

  Scenario: once every lever of journal 272 is measured, the same tree is admitted within the hour, its reserve inside the estimate
    A run of the whole suite three times faster (297,687 ms, deviation 68,093), sixteen workers per runner, sixteen
    replay processes per lane, sixty simultaneous jobs and the judge measured: the pass opens the fewest lanes it
    estimates to end within the hour, forty-three, and forty-two would not. Its slowest lane takes 39 minutes on
    average; the 19 minutes between that and its estimate are the three standard deviations, not a margin left over.

    Given the committed throughput of the full pass
    And every lever of the full pass is measured
    And a suite of 12097 scenarios
    When the lanes of 30003/1448/23 mutants in 344 groups are counted, each count filled as evenly as it divides
    Then the pass opens 43 lanes, estimated at 3583294 ms and admitted
    And its slowest lane takes 2344114 ms on average, 1135180 ms under its estimate
    And on 42 lanes it would be refused with "passage complet refusé : 42 lot(s), 61 min estimées, au moins 60"

  Scenario Outline: with every lever measured but <lever>, the tree is refused
    No lever is enough without the others, and none can be left out. Without a faster run of the whole suite no count
    of lanes fits, whatever the workers: a static mutant that survives runs the whole suite once after the dry run,
    and one that no scenario detects replays it twice, each one piece of work that no worker shares.

    Given the committed throughput of the full pass
    And every lever of the full pass is measured but <term>
    And a suite of 12097 scenarios
    When the lanes of 30003/1448/23 mutants in 344 groups are counted, each count filled as evenly as it divides
    Then the pass opens <lanes> lanes and is refused with "<reason>"

    Examples:
      | lever                                | term             | lanes | reason                                                                              |
      | a faster run of the whole suite      | suiteRun         | 52    | passage complet refusé : 52 lot(s), 118 min estimées, au moins 60                   |
      | Stryker's workers on a runner        | workersPerRunner | 52    | passage complet refusé : 52 lot(s), 228 min estimées, au moins 60                   |
      | the replay of a lane in processes    | replayProcesses  | 52    | passage complet refusé : 52 lot(s), 197 min estimées, au moins 60                   |
      | more simultaneous jobs               | concurrentJobs   | 12    | passage complet refusé : 12 lot(s), 119 min estimées, au moins 60                   |
      | the judge of a full report, measured | lowerBounds      | 52    | passage complet refusé : 52 lot(s), 56 min estimées sur des bornes basses : judgeMs |

  Scenario Outline: while a run of the whole suite takes what it takes today, <workers> workers and <processes> replay processes on the most lanes a matrix holds are refused
    The levers above are not one choice among several counts of lanes: on the measured run of the whole suite, 893 s,
    the most lanes a matrix holds, 256, and up to 64 workers and 64 replay processes on each still end past the hour.
    A lane of a full pass holds static mutants, so it runs the whole suite for its dry run, may run it once more
    for a static mutant that survives, and replays it twice for one that no scenario detects: runs no worker shares.

    Given the committed throughput of the full pass
    And the committed throughput runs <workers> workers per runner and <processes> replay processes on 256 free jobs, its judge measured
    And a suite of 12097 scenarios
    When the lanes of 30003/1448/23 mutants in 344 groups are counted, each count filled as evenly as it divides
    Then the pass opens 256 lanes and is refused with "<reason>"

    Examples:
      | workers | processes | reason                                                             |
      | 1       | 1         | passage complet refusé : 256 lot(s), 176 min estimées, au moins 60 |
      | 16      | 16        | passage complet refusé : 256 lot(s), 99 min estimées, au moins 60  |
      | 64      | 64        | passage complet refusé : 256 lot(s), 97 min estimées, au moins 60  |

  Scenario Outline: the two jobs of a lane of <load> mutants, with <workers> workers, <processes> replay processes and a static share of <share>
    Every term a round number: a run of the whole suite takes 80 s on 1,000 scenarios and 160 s on the 2,000 of this
    suite, a runner a quarter faster or slower; a static mutant survives natively once in four and replays the whole
    suite once in two; a covered verdict is stopped at its limit once in four. The dry run and the set-up are paid
    once; the workers share the native mutants and the processes the verdicts, never one run of the whole suite; a
    lane that may replay the whole suite runs it on the original code first; and a lane is charged the larger of the
    static mutants the planner read and their share.

    Given a full-pass throughput with <workers> workers per runner, <processes> replay processes and 2 free jobs, whose terms are:
      | planPickupMs           | 1000        |
      | planMs                 | 2000        |
      | lanePickup             | 3000~4000   |
      | laneSetupMs            | 5000        |
      | suiteRun               | 80000~20000 |
      | suiteScenarios         | 1000        |
      | coveredMs              | 11000       |
      | staticMs               | 20000       |
      | staticWholeSuite       | 1/4         |
      | staticShare            | <share>     |
      | replayPickup           | 13000~3000  |
      | replaySetupMs          | 17000       |
      | replayVerdictMs        | 19000       |
      | replayTimeoutMs        | 99000       |
      | replayTimeout          | 1/4         |
      | replayStaticMs         | 4000        |
      | replayStaticWholeSuite | 1/2         |
      | judgePickupMs          | 23000       |
      | judgeMs                | 29000       |
    And a suite of 2000 scenarios
    And a lane of <load> mutants
    Then its mutation takes <mutation> ms on average and is estimated at <mutation upper> ms
    And its replay takes <replay> ms on average and is estimated at <replay upper> ms
    And the lane, its two waits counted, takes <lane> ms on average and is estimated at <lane upper> ms
    And a pass of lanes of "<load>" mutants is estimated at <wall> ms

    Examples:
      | workers | processes | share | load  | mutation | mutation upper | replay | replay upper | lane   | lane upper | wall    |
      | 1       | 1         | 0/1   | 0/0/0 | 165000   | 285000         | 17000  | 17000        | 198000 | 318934     | 373934  |
      | 1       | 1         | 0/1   | 2/0/0 | 187000   | 323500         | 95000  | 286052       | 298000 | 533283     | 588283  |
      | 2       | 1         | 0/1   | 2/0/0 | 176000   | 304250         | 95000  | 286052       | 287000 | 517595     | 572595  |
      | 1       | 2         | 0/1   | 2/0/0 | 187000   | 323500         | 56000  | 151526       | 259000 | 426280     | 481280  |
      | 1       | 1         | 0/1   | 0/1/0 | 220000   | 483062         | 179000 | 674139       | 415000 | 975883     | 1030883 |
      | 2       | 1         | 0/1   | 0/1/0 | 272500   | 498444         | 179000 | 674139       | 467500 | 1011961    | 1066961 |
      | 1       | 2         | 0/1   | 0/1/0 | 220000   | 483062         | 258000 | 558451       | 494000 | 893622     | 948622  |
      | 1       | 1         | 0/1   | 0/2/0 | 275000   | 631941         | 341000 | 758432       | 632000 | 1181437    | 1236437 |
      | 1       | 1         | 0/1   | 0/4/0 | 385000   | 889009         | 505000 | 1108620      | 906000 | 1692516    | 1747516 |
      | 2       | 2         | 0/1   | 0/4/0 | 355000   | 689823         | 421000 | 807535       | 792000 | 1303606    | 1358606 |
      | 1       | 1         | 0/1   | 0/0/1 | 165000   | 285000         | 177000 | 297000       | 358000 | 528368     | 583368  |
      | 1       | 2         | 0/1   | 0/0/2 | 165000   | 285000         | 257000 | 437000       | 438000 | 654853     | 709853  |
      | 1       | 1         | 1/2   | 4/0/0 | 297000   | 663553         | 419000 | 908061       | 732000 | 1343365    | 1398365 |
      | 1       | 1         | 1/2   | 1/3/0 | 341000   | 780437         | 462000 | 1010387      | 819000 | 1521893    | 1576893 |
      | 2       | 2         | 1/4   | 6/2/1 | 333000   | 619559         | 536000 | 988907       | 885000 | 1421158    | 1476158 |

  Scenario Outline: with <workers> workers and <processes> replay processes a mutant weighs the mean of its class, and a pass is estimated on its slowest lane
    The weight by which the lanes are balanced: what one mutant of a class adds to the mean of a lane, natively over the
    workers and in replay over the processes. A pass waits for the slowest of its lanes, wherever it comes in the plan.

    Given a full-pass throughput with <workers> workers per runner, <processes> replay processes and 2 free jobs, whose terms are:
      | planPickupMs           | 1000        |
      | planMs                 | 2000        |
      | lanePickup             | 3000~4000   |
      | laneSetupMs            | 5000        |
      | suiteRun               | 80000~20000 |
      | suiteScenarios         | 1000        |
      | coveredMs              | 11000       |
      | staticMs               | 20000       |
      | staticWholeSuite       | 1/4         |
      | staticShare            | 0/1         |
      | replayPickup           | 13000~3000  |
      | replaySetupMs          | 17000       |
      | replayVerdictMs        | 19000       |
      | replayTimeoutMs        | 99000       |
      | replayTimeout          | 1/4         |
      | replayStaticMs         | 4000        |
      | replayStaticWholeSuite | 1/2         |
      | judgePickupMs          | 23000       |
      | judgeMs                | 29000       |
    And a suite of 2000 scenarios
    Then a mutant weighs <covered> ms covered, <static> ms static and <ignored> ms Ignored
    And a pass of lanes of "2/0/0, 0/0/1" mutants is estimated at <wall> ms
    And a pass of lanes of "0/0/1, 2/0/0" mutants is estimated at <wall> ms

    Examples:
      | workers | processes | covered | static | ignored | wall   |
      | 1       | 1         | 50000   | 137000 | 160000  | 588283 |
      | 2       | 4         | 15250   | 48000  | 40000   | 583368 |

  Scenario Outline: a duration of mean <mean> ms and variance <variance> ms² is estimated at <estimate> ms
    Its mean plus three standard deviations, rounded up to the millisecond.

    Then a duration of mean <mean> ms and variance <variance> ms² is estimated at <estimate> ms

    Examples:
      | mean | variance | estimate |
      | 1000 | 0        | 1000     |
      | 1000 | 10000    | 1300     |
      | 1000 | 2        | 1005     |

  Scenario Outline: a plan is admitted under the hour only when no term is a lower bound
    Given a full-pass throughput with 1 workers per runner, 1 replay processes and 1 free jobs, whose terms are:
      | planPickupMs           | 1000        |
      | planMs                 | 2000        |
      | lanePickup             | 3000~4000   |
      | laneSetupMs            | 5000        |
      | suiteRun               | 80000~20000 |
      | suiteScenarios         | 1000        |
      | coveredMs              | 11000       |
      | staticMs               | 20000       |
      | staticWholeSuite       | 1/4         |
      | staticShare            | 0/1         |
      | replayPickup           | 13000~3000  |
      | replaySetupMs          | 17000       |
      | replayVerdictMs        | 19000       |
      | replayTimeoutMs        | 99000       |
      | replayTimeout          | 1/4         |
      | replayStaticMs         | 4000        |
      | replayStaticWholeSuite | 1/2         |
      | judgePickupMs          | 23000       |
      | judgeMs                | <judgeMs>   |
    And a suite of 2000 scenarios
    And the lower bounds of the throughput are "<lowerBounds>"
    When the full pass is estimated for 2/0/0 mutants shared by 1 lanes
    Then the full pass is <verdict>

    Examples:
      | judgeMs | lowerBounds     | verdict                                                                                                   |
      | 3040716 |                 | admitted, estimated at 3599999 ms                                                                         |
      | 3040717 |                 | refused with "passage complet refusé : 1 lot(s), 60 min estimées, au moins 60"                            |
      | 3040717 | judgeMs         | refused with "passage complet refusé : 1 lot(s), 60 min estimées, au moins 60"                            |
      | 3040716 | judgeMs         | refused with "passage complet refusé : 1 lot(s), 60 min estimées sur des bornes basses : judgeMs"         |
      | 29000   | judgeMs, planMs | refused with "passage complet refusé : 1 lot(s), 10 min estimées sur des bornes basses : judgeMs, planMs" |

  Scenario Outline: the lanes a pass opens follow its workers per runner: <workers> workers, <load> mutants in <groups> groups
    A mutant costs ten minutes on one worker and every other term a millisecond, without spread: the pass opens the
    fewest lanes it can end in within the hour, as many as its free jobs when none can, and fills only a count whose
    lanes, even perfectly balanced, could be admitted, never the most.

    Given a full-pass throughput with <workers> workers per runner, 1 replay processes and 4 free jobs, whose terms are:
      | planPickupMs           | 1      |
      | planMs                 | 1      |
      | lanePickup             | 1~0    |
      | laneSetupMs            | 1      |
      | suiteRun               | 1~0    |
      | suiteScenarios         | 1      |
      | coveredMs              | 600000 |
      | staticMs               | 1      |
      | staticWholeSuite       | 0/1    |
      | staticShare            | 0/1    |
      | replayPickup           | 1~0    |
      | replaySetupMs          | 1      |
      | replayVerdictMs        | 1      |
      | replayTimeoutMs        | 1      |
      | replayTimeout          | 0/1    |
      | replayStaticMs         | 1      |
      | replayStaticWholeSuite | 0/1    |
      | judgePickupMs          | 1      |
      | judgeMs                | 1      |
    And a suite of 1 scenarios
    When the lanes of <load> mutants in <groups> groups are counted, each count filled as evenly as it divides
    Then the pass opens <lanes> lanes, filling "<filled>", estimated at <estimate> ms and <verdict>

    Examples:
      | workers | load   | groups | lanes | filled | estimate | verdict  |
      | 1       | 12/0/0 | 12     | 3     | 3      | 2400013  | admitted |
      | 2       | 12/0/0 | 12     | 2     | 2      | 1800015  | admitted |
      | 4       | 12/0/0 | 12     | 1     | 1      | 1800021  | admitted |
      | 2       | 13/0/0 | 13     | 2     | 2      | 2100016  | admitted |
      | 1       | 17/0/0 | 17     | 4     | 3      | 3000014  | admitted |
      | 1       | 30/0/0 | 30     | 4     |        | 4800017  | refused  |
      | 1       | 12/0/0 | 2      | 2     |        | 3600015  | refused  |
      | 1       | 0/0/0  | 0      | 1     |        | 9        | admitted |
