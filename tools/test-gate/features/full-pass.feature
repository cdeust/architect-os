Feature: The full mutation pass is planned from its measured throughput and refused when it cannot end within the hour
  A full pass is one plan job, lanes of two jobs (the native run, then the replay of each verdict), then the judge
  (docs/design/journal/272.md). Its wall clock is estimated from tools/test-gate/full-pass-throughput.json, every
  term the slowest measured, and a plan estimated at an hour or more is refused by name, with its numbers. A lane load
  reads covered/static/ignored mutants.

  Scenario Outline: on the measured throughput, <plan> is refused
    Given the committed throughput of the full pass
    When the full pass is estimated for <lanes> lanes of <load> mutants
    Then the full pass is refused with "<reason>"

    Examples:
      | plan                                          | lanes | load     | reason                                                                       |
      | the 64 lanes of journal 268 on 12 free jobs   | 64    | 471/31/0 | passage complet refusé : 64 lot(s), 12702 min estimées, au moins 60          |
      | a lane of one static mutant                   | 1     | 0/1/0    | passage complet refusé : 1 lot(s), 103 min estimées, au moins 60             |
      | a lane of one Ignored mutant                  | 1     | 0/0/1    | passage complet refusé : 1 lot(s), 80 min estimées, au moins 60              |
      | a lane of one covered mutant                  | 1     | 1/0/0    | passage complet refusé : 1 lot(s), 59 min estimées sur des bornes basses : judgeMs |
      | a lane of the canary alone, holding no mutant | 1     | 0/0/0    | passage complet refusé : 1 lot(s), 58 min estimées sur des bornes basses : judgeMs |

  Scenario Outline: the two jobs of a lane and the wall clock of a pass, with <workers> workers per runner and <free> free jobs
    Given a full-pass throughput with <workers> workers per runner and <free> free jobs, whose terms are:
      | planPickupMs   | 1000  |
      | planMs         | 2000  |
      | lanePickupMs   | 3000  |
      | laneSetupMs    | 5000  |
      | dryRunMs       | 70000 |
      | mutantMs       | 11000 |
      | replayPickupMs | 13000 |
      | replaySetupMs  | 17000 |
      | replayMutantMs | 19000 |
      | replaySuiteMs  | 31000 |
      | judgePickupMs  | 23000 |
      | judgeMs        | 29000 |
    Then lanes of "<loads>" mutants take "<mutation>" ms of mutation, "<replay>" ms of replay and the pass <wall> ms

    Examples:
      | workers | free | loads        | mutation      | replay        | wall   |
      | 1       | 1    | 2/0/0        | 97000         | 55000         | 223000 |
      | 2       | 1    | 3/0/0        | 91500         | 74000         | 236500 |
      | 3       | 1    | 4/0/0        | 89667         | 93000         | 253667 |
      | 4       | 1    | 1/0/0        | 86000         | 36000         | 193000 |
      | 2       | 1    | 1/1/0        | 145000        | 67000         | 283000 |
      | 1       | 1    | 0/0/1        | 75000         | 48000         | 194000 |
      | 1       | 1    | 0/0/0        | 75000         | 17000         | 163000 |
      | 1       | 2    | 2/0/0, 1/0/0 | 97000, 86000  | 55000, 36000  | 223000 |
      | 1       | 1    | 2/0/0, 1/0/0 | 97000, 86000  | 55000, 36000  | 529000 |

  Scenario Outline: a plan is admitted under the hour only when no term is a lower bound
    Given a full-pass throughput with 1 workers per runner and 1 free jobs, whose terms are:
      | planPickupMs   | 1000      |
      | planMs         | 2000      |
      | lanePickupMs   | 3000      |
      | laneSetupMs    | 5000      |
      | dryRunMs       | 70000     |
      | mutantMs       | 11000     |
      | replayPickupMs | 13000     |
      | replaySetupMs  | 17000     |
      | replayMutantMs | 19000     |
      | replaySuiteMs  | 31000     |
      | judgePickupMs  | 23000     |
      | judgeMs        | <judgeMs> |
    And the lower bounds of the throughput are "<lowerBounds>"
    When the full pass is estimated for 1 lanes of 2/0/0 mutants
    Then the full pass is <verdict>

    Examples:
      | judgeMs | lowerBounds     | verdict                                                                                         |
      | 3405999 |                 | admitted, estimated at 3599999 ms                                                               |
      | 3406000 |                 | refused with "passage complet refusé : 1 lot(s), 60 min estimées, au moins 60"                  |
      | 3406000 | judgeMs         | refused with "passage complet refusé : 1 lot(s), 60 min estimées, au moins 60"                  |
      | 3405999 | judgeMs         | refused with "passage complet refusé : 1 lot(s), 60 min estimées sur des bornes basses : judgeMs" |
      | 29000   | judgeMs, planMs | refused with "passage complet refusé : 1 lot(s), 4 min estimées sur des bornes basses : judgeMs, planMs" |

  Scenario Outline: the lanes a pass opens follow its workers per runner: <workers> workers, <total> covered mutants in <groups> groups
    A mutant costs ten minutes on one worker and every other term a millisecond: the pass opens the fewest lanes it
    can end in within the hour, as many as its free jobs when none can, and fills only a count whose lanes, even
    perfectly balanced, could be admitted, never the most.

    Given a full-pass throughput with <workers> workers per runner and 4 free jobs, whose terms are:
      | planPickupMs   | 1      |
      | planMs         | 1      |
      | lanePickupMs   | 1      |
      | laneSetupMs    | 1      |
      | dryRunMs       | 1      |
      | mutantMs       | 600000 |
      | replayPickupMs | 1      |
      | replaySetupMs  | 1      |
      | replayMutantMs | 1      |
      | replaySuiteMs  | 1      |
      | judgePickupMs  | 1      |
      | judgeMs        | 1      |
    When the lanes of <total> covered mutants in <groups> groups are counted, each count filled as evenly as it divides
    Then the pass opens <lanes> lanes, filling "<filled>", estimated at <estimate> ms and <verdict>

    Examples:
      | workers | total | groups | lanes | filled | estimate | verdict  |
      | 1       | 12    | 12     | 3     | 3      | 2400013  | admitted |
      | 2       | 12    | 12     | 2     | 2      | 1800015  | admitted |
      | 4       | 12    | 12     | 1     | 1      | 1800021  | admitted |
      | 2       | 13    | 13     | 2     | 2      | 2100016  | admitted |
      | 1       | 17    | 17     | 4     | 3      | 3000014  | admitted |
      | 1       | 30    | 30     | 4     |        | 4800017  | refused  |
      | 1       | 12    | 2      | 2     |        | 3600015  | refused  |
      | 1       | 0     | 0      | 1     |        | 9        | admitted |
