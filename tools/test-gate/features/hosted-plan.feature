Feature: The hosted mutation plan follows the estimated cost, and the judge derives it again
  The number of hosted lanes is no constant (docs/design/platform-v3-srt.md §7, « Lots hébergés »): the planner opens
  as many lanes as the estimated cost of the perimeter is worth, one when the perimeter is empty. The plan decides who
  mutates what, never what is judged: every mutant of the inventory is in exactly one lane.

  Scenario Outline: the slices of a perimeter of <mutants> mutants, <loaded> of them outside a function, are that perimeter
    Given a synthetic hosted inventory of <mutants> mutants in <files> files, <loaded> of them outside every function body
    When the hosted planner slices it for a lane worth 10 plain mutants, at most 16 lanes
    Then every mutant of the synthetic inventory is in exactly one hosted slice
    And every hosted slice mutates the canary, whole
    And no hosted slice is without a production mutant unless it is the only one
    And the hosted planner opens <lanes> lanes
    And slicing the same synthetic inventory again gives the same slices, byte for byte

    Examples:
      | mutants | files | loaded | lanes |
      | 0       | 0     | 0      | 1     |
      | 1       | 1     | 0      | 1     |
      | 1       | 1     | 1      | 1     |
      | 5       | 2     | 0      | 1     |
      | 5       | 2     | 2      | 4     |
      | 300     | 7     | 0      | 16    |
      | 300     | 7     | 40     | 16    |
      | 45      | 3     | 0      | 4     |

  Scenario Outline: an estimated cost of <cost> is worth <lanes> lanes when a lane is worth 100 and at most 5 are allowed
    Then an estimated cost of <cost> is worth <lanes> lanes for a lane worth 100, at most 5 lanes

    Examples:
      | cost | lanes |
      | 0    | 1     |
      | 99   | 1     |
      | 100  | 1     |
      | 199  | 1     |
      | 200  | 2     |
      | 499  | 4     |
      | 500  | 5     |
      | 9000 | 5     |

  Scenario: lanes open one by one as the estimated cost of separate mutants crosses the worth of a lane
    Then 1 to 12 separate mutants worth 100 each, for a lane worth 200 and at most 4 lanes, open "1, 1, 1, 2, 2, 3, 3, 4, 4, 4, 4, 4" lanes

  Scenario: a lane that would be left without a production mutant is not opened
    Then one mutant measured at 500, for a lane worth 100 and at most 5 lanes, opens a single lane that holds it

  Scenario: a 231-mutant perimeter with deeply nested files opens enough lanes under the committed policy to stay below 25 minutes per lane
    Given a synthetic hosted inventory of 231 mutants in 3 files nested to depth 5
    When the hosted planner slices it with the committed hosted lane policy and mutation costs
    Then every mutant of the synthetic inventory is in exactly one hosted slice
    And every hosted slice mutates the canary, whole
    And no hosted slice is without a production mutant unless it is the only one
    And the hosted planner opens at least 8 lanes
    And no production file in the hosted plan is collapsed whole into a single slice
    And slicing the same synthetic inventory again gives the same slices, byte for byte

  Scenario: a multi-lane perimeter widens to split a heavy nested file instead of collapsing it whole
    Given a synthetic hosted inventory of 30 mutants in 1 files nested to depth 5
    When the hosted planner slices it for a lane worth 10 plain mutants, at most 16 lanes
    Then every mutant of the synthetic inventory is in exactly one hosted slice
    And every hosted slice mutates the canary, whole
    And no hosted slice is without a production mutant unless it is the only one
    And the hosted planner opens 6 lanes
    And no production file in the hosted plan is collapsed whole into a single slice

  Scenario: a tiny nested perimeter stays on one lane
    Given a synthetic hosted inventory of 10 mutants in 1 files nested to depth 5
    When the hosted planner slices it for a lane worth 10 plain mutants, at most 16 lanes
    Then every mutant of the synthetic inventory is in exactly one hosted slice
    And the hosted planner opens 1 lanes

  Scenario: a tiny nested perimeter stays on one lane under the committed policy
    Given a synthetic hosted inventory of 10 mutants in 1 files nested to depth 5
    When the hosted planner slices it with the committed hosted lane policy and mutation costs
    Then every mutant of the synthetic inventory is in exactly one hosted slice
    And the hosted planner opens 1 lanes

  Scenario: a file nested deeper than the lane ceiling stays within maxLanes and keeps every mutant
    Given a synthetic hosted inventory of 30 mutants in 1 files nested to depth 7
    When the hosted planner slices it for a lane worth 10 plain mutants, at most 5 lanes
    Then every mutant of the synthetic inventory is in exactly one hosted slice
    And the hosted planner opens 1 lanes

  Scenario Outline: depth widening follows the exact boundaries of cost, depth and maxLanes (<case>)
    Then a file of cost <fileCost> and depth <depth>, with another of cost <otherCost>, opens <lanes> lanes for a lane worth 100, at most <maxLanes> lanes

    Examples:
      | case                                  | fileCost | depth | otherCost | maxLanes | lanes |
      | light file below target does not widen | 99       | 5     | 201       | 16       | 3     |
      | file at exact target does not widen   | 100      | 5     | 200       | 16       | 3     |
      | heavy file at depth equal to base     | 200      | 2     | 0         | 16       | 3     |
      | heavy file widening right to maxLanes | 200      | 4     | 0         | 5        | 5     |
      | heavy file one deeper than maxLanes   | 200      | 5     | 0         | 5        | 2     |

  Scenario: a mutant outside every function body costs what a load-time mutant was measured to cost, unless it has its own sample
    Then a mutant no function body encloses is estimated at the cost of a load-time mutant
    And a mutant inside a block body or an arrow body keeps the fallback of its file
    And a measured sample is taken before either estimate
    And an ignored mutant costs nothing wherever it is

  Scenario Outline: a mutant runs at load unless a body holds it, whatever the order of its lot: <case>
    Then the lot with <case> is estimated at <estimate>, a load-time mutant at 1000 and any other at 10

    Examples:
      | case                                                                            | estimate |
      | a mutant before a body, given after it                                          | 1010     |
      | two bodies given the last first and a mutant inside the first                   | 30       |
      | a mutant inside an outer body after the body nested in it                       | 30       |
      | a body that starts where the one before it ends and a mutant inside it          | 30       |
      | two bodies of one start given the smaller first and a mutant after the smaller  | 30       |
      | a mutant after every body                                                       | 1010     |

  Scenario: the hosted lane policy committed with the gate loads
    Given the committed hosted lane policy
    Then the hosted lane policy is accepted
    And it names the runs its measurements come from

  Scenario Outline: a hosted lane policy with <fault> is refused
    Given the committed hosted lane policy
    When its field "<field>" is set to '<value>'
    Then the hosted lane policy is refused with a reason holding "<field>"

    Examples:
      | fault                         | field             | value                 |
      | a unit that is not the gate's | unit              | "seconds"             |
      | no description                | description       | ""                    |
      | a load-time cost of zero      | loadTimeMutantMs  | 0                     |
      | a fractional load-time cost   | loadTimeMutantMs  | 1.5                   |
      | a lane worth nothing          | laneTargetMs      | 0                     |
      | a fractional lane worth       | laneTargetMs      | 0.5                   |
      | no lane at all                | maxLanes          | 0                     |
      | more lanes than a matrix has  | maxLanes          | 257                   |
      | half a lane                   | maxLanes          | 2.5                   |
      | no measured run               | provenance.runs   | []                    |
      | a run that is no run address  | provenance.runs   | ["45739094567"]       |
      | no measurement                | provenance.dryRun | ""                    |
      | no load-time measurement      | provenance.loadTime | ""                  |
      | no rule                       | provenance.rule   | ""                    |
      | no reason for the bound       | provenance.bound  | ""                    |
      | an unknown key                | extra             | 1                     |
      | an unknown provenance         | provenance.extra  | "x"                   |

  Scenario Outline: a hosted lane policy at the edge of its schema, <edge>, is accepted
    Given the committed hosted lane policy
    When its field "<field>" is set to '<value>'
    Then the hosted lane policy is accepted

    Examples:
      | edge                   | field        | value |
      | one lane               | maxLanes     | 1     |
      | a whole matrix         | maxLanes     | 256   |
      | the least load-time cost | loadTimeMutantMs | 1     |
      | the least lane worth   | laneTargetMs | 1     |

  Scenario: the hosted mutation costs committed with the gate load
    Given the committed hosted mutation costs
    Then the hosted mutation costs are accepted

  Scenario Outline: hosted mutation costs with <fault> are refused
    Given the smallest hosted mutation costs
    When their field "<field>" is set to '<value>'
    Then the hosted mutation costs are refused with a reason holding "<field>"

    Examples:
      | fault                        | field                 | value   |
      | a negative fallback          | fallback              | -1      |
      | a fallback that is no number | fallback              | "661"   |
      | files that are no table      | files                 | []      |
      | a negative file fallback     | files.a.fallback      | -1      |
      | a negative sample            | files.a.samples.k     | -1      |
      | a sample that is no number   | files.a.samples.k     | "1"     |
      | an unknown key in a file     | files.a.extra         | 1       |
      | an unknown key               | extra                 | 1       |
      | a reference that is no text  | reference             | 1       |

  Scenario: the plan job and the judge derive the same plan from two checkouts of one commit
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 3
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
    And the gate head is committed
    When the hosted plan is derived in the gate repository and in a second checkout of the same commit
    Then both checkouts announce the same lanes, more than one
    And both checkouts write the same manifest for every lane, byte for byte
    And a lane outside the plan is refused by name in either checkout

  Scenario: an empty perimeter plans one lane, which mutates the canary alone
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 3
    And the gate first parent is committed
    And the gate head is committed
    When the hosted plan is derived in the gate repository
    Then the manifest of hosted lane 1 mutates the canary alone
    And hosted lane 2 is refused as outside the plan
    And the hosted plan announces the lanes "[1]"

  Scenario: a broken lane policy or broken costs stop the hosted plan before it announces anything
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 3
    And the gate head is committed
    When the hosted plan is derived in the gate repository
    Then a later plan with a lane policy outside its schema is refused and leaves no announced plan
    And a later plan with costs outside their schema is refused and leaves no announced plan
    And a later plan without a lane policy is refused and leaves no announced plan

  # The full pass (docs/design/journal/268.md) is a campaign of the same lots under the scope `full`: every production
  # file of the commit, whole, in the fewest lanes its throughput admits within the hour (journal 272); no scope, or
  # `diff`, keeps the plan of a change.
  Scenario: the full scope plans every production file of the commit whole, and no scope keeps the plan of a change
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 1
    And the full throughput of the gate repository admits lanes of at most 7 covered mutants, on 3 free jobs
    And the gate repository declares a mutation profile of one scenario
    And the gate repository file "src/kept.mjs" reads:
      """
      export function keep(value) {
        return value > 1 ? 'many' : 'one';
      }
      """
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
    And the gate head is committed
    When the hosted plan is derived in the gate repository under the scope "full"
    And the hosted plan is derived in the gate repository under no scope
    And the hosted plan is derived in the gate repository under the scope "diff"
    Then the plan of the full scope mutates "src/kept.mjs, src/nested.mjs" whole with the canary "zz/probe.mjs", in 3 lanes
    And the plan of the gate of a change mutates "src/nested.mjs" alone with the canary "zz/probe.mjs", in 1 lanes
    And the scope "diff" plans the same lanes and manifests as no scope, byte for byte
    And a later plan of the full scope without its throughput is refused and leaves no announced plan
    And a later plan of the full scope whose lanes cannot end within the hour is refused by name for every command

  Scenario Outline: the judge of the scheduled pass of main names a pass refused by its estimate, <held> <seconds> s after what decides it changed
    A refused pass is its own outcome: the plan announces no lane and the judge, deriving the plan again, is red with
    the claim Maintain reads (its day, the lanes, the estimate, the hour, the lower bounds that refused it, the digest
    of the throughput). The intent it leaves stands once per change of the throughput or of the estimate, not every
    week: the claim says whether that change is newer than the scheduled pass seven days, 604,800 seconds, before. A
    plan under the hour on a lower bound is refused the same way, the bound named.

    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 1
    And the full throughput of the gate repository admits lanes of at most <capacity> covered mutants, on 3 free jobs
    And the full throughput of the gate repository counts "<bounds>" as lower bounds
    And the gate repository declares a mutation profile of one scenario
    And the gate repository file "src/kept.mjs" reads:
      """
      export function keep(value) {
        return value > 1 ? 'many' : 'one';
      }
      """
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
    And the gate head is committed
    When the judge of the scheduled full pass of main names the refusal <seconds> seconds after the throughput was committed
    Then the judge is red with "<reason>" and holds the dated claim of the refusal, <held> for the operator

    Examples:
      | capacity | bounds  | seconds | held | reason                                                                       |
      | 1        |         | 0       | new  | passage complet refusé : 3 lot(s), 211 min estimées, au moins 60             |
      | 1        |         | 604799  | new  | passage complet refusé : 3 lot(s), 211 min estimées, au moins 60             |
      | 1        |         | 604800  | held | passage complet refusé : 3 lot(s), 211 min estimées, au moins 60             |
      | 1        |         | 2592000 | held | passage complet refusé : 3 lot(s), 211 min estimées, au moins 60             |
      | 7        | judgeMs | 0       | new  | passage complet refusé : 3 lot(s), 53 min estimées sur des bornes basses : judgeMs |

  Scenario: a scope other than none, diff or full is refused before any plan, and the full scope refuses a changed checkout
    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 3
    And the gate repository declares a mutation profile of one scenario
    And the gate repository file "src/kept.mjs" reads:
      """
      export function keep(value) {
        return value > 1 ? 'many' : 'one';
      }
      """
    And the gate first parent is committed
    And the gate head is committed
    Then every hosted command under a scope other than diff or full is refused by name and leaves nothing of an earlier command
    And the full scope refuses a production file the checkout changed, deleted or added, by name, and no other file

  Scenario: the full scope refuses a link where production sources could be, which no path of the commit names
    Git lists a link as one path that no production glob matches: the full scope, which reads the files of the commit,
    would plan without it while the tests loaded the sources behind it.

    Given a gate repository
    And the gate repository file "zz/probe.mjs" reads:
      """
      export function probe(value) {
        return !value;
      }
      """
    And the gate configuration declares the canary "zz/probe.mjs" with:
      """
      {"probe":"Survived"}
      """
    And the gate configuration declares the replay
    And the hosted lane policy of the gate repository opens a lane per mutant, at most 3
    And the gate repository file "src/kept.mjs" reads:
      """
      export function keep(value) {
        return value > 1 ? 'many' : 'one';
      }
      """
    And the gate first parent is committed
    And the gate head is committed
    And the gate repository replaces "mod/one" with a directory link to a disposable sibling
    Then the hosted plan of the full scope is refused with "GATE_SOURCE_LINK : mod/one" and announces nothing

  Scenario: the throughput of the full pass committed with the gate loads
    Given the committed throughput of the full pass, as written
    Then the throughput of the full pass is accepted
    And it names the runs it was measured on, and its Stryker workers per runner are the concurrency of stryker.config.mjs

  Scenario Outline: a throughput of the full pass with <fault> is refused
    Given the committed throughput of the full pass, as written
    When its field "<field>" is set to '<value>'
    Then the throughput of the full pass is refused with a reason holding "<field>"

    Examples:
      | fault                                    | field                  | value                             |
      | a unit that is not the gate's            | unit                   | "seconds"                         |
      | no description                           | description            | ""                                |
      | no worker                                | workersPerRunner       | 0                                 |
      | half a worker                            | workersPerRunner       | 1.5                               |
      | a run of the whole suite of no time      | suiteRun               | {"meanMs":0,"sdMs":1}             |
      | a run of the suite of negative deviation | suiteRun               | {"meanMs":1,"sdMs":-1}            |
      | a run of the suite without its deviation | suiteRun               | {"meanMs":1}                      |
      | a run of the suite as one number         | suiteRun               | 893061                            |
      | a wait with an unknown key               | lanePickup             | {"meanMs":1,"sdMs":1,"p90":1}     |
      | a wait of half a millisecond             | replayPickup           | {"meanMs":1.5,"sdMs":1}           |
      | a run measured on no scenario            | suiteScenarios         | 0                                 |
      | a covered mutant of negative time        | coveredMs              | -1                                |
      | no replay process                        | replayProcesses        | 0                                 |
      | a share above what was observed          | staticWholeSuite       | {"count":2,"observed":1}          |
      | a share of nothing observed              | replayStaticWholeSuite | {"count":0,"observed":0}          |
      | a share of half a mutant                 | staticShare            | {"count":0.5,"observed":32}       |
      | a share with an unknown key              | replayTimeout          | {"count":1,"observed":2,"of":"x"} |
      | the dry run as a term of its own         | dryRunMs               | 1208178                           |
      | the replay of the suite as data          | replaySuiteMs          | 1346904                           |
      | a term missing                           | judgeMs                | null                              |
      | no job left to the pass                  | reservedForGates       | 20                                |
      | more lanes than a matrix holds           | concurrentJobs         | 265                               |
      | the hour as data                         | hourMs                 | 3600000                           |
      | the deviations of an estimate as data    | dispersion             | 3                                 |
      | a lower bound that is no term            | lowerBounds            | ["hourMs"]                        |
      | no measured run                          | provenance.runs        | []                                |
      | a run that is no run address             | provenance.runs        | ["50019634828"]                   |
      | a term without its measurement           | provenance.suiteRun    | ""                                |
      | a term whose measurement is not written  | provenance.coveredMs   | null                              |
      | an unknown key                           | extra                  | 1                                 |
      | an unknown provenance                    | provenance.extra       | "x"                               |

  Scenario: the lanes of the full pass weigh each mutant by the cost of its class
    A static mutant runs the suite natively until a scenario fails, a covered one runs its own scenarios, an ignored
    one is only replayed: each class weighs what it adds to the mean of a lane, not what every lane pays whatever it
    holds.

    Then the lanes of the full pass are balanced on what each class of mutant costs, not on how many mutants they hold

  Scenario: a share above what was observed is refused by the rule it breaks
    Given the committed throughput of the full pass, as written
    When its field "staticWholeSuite" is set to '{"count":2,"observed":1}'
    Then the throughput of the full pass is refused with a reason holding "une part compte au plus ce qui a été observé"

  Scenario Outline: a throughput of the full pass at the edge of its schema, <edge>, is accepted
    Given the committed throughput of the full pass, as written
    When its field "<field>" is set to '<value>'
    Then the throughput of the full pass is accepted

    Examples:
      | edge                                    | field                  | value                      |
      | one job left to the pass                | reservedForGates       | 19                         |
      | as many free jobs as a matrix holds     | concurrentJobs         | 264                        |
      | no lower bound                          | lowerBounds            | []                         |
      | no static mutant observed to survive    | staticWholeSuite       | {"count":0,"observed":1}   |
      | every static mutant replaying the suite | replayStaticWholeSuite | {"count":32,"observed":32} |
      | a wait that never varies                | lanePickup             | {"meanMs":1,"sdMs":0}      |
