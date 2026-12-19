Feature: Test gate, rule 7: the bound of a whole-suite replay run follows the scenarios of the suite, under a ceiling the timeout of a replay lot sets, and the gate is red when the projected run passes the alarm of that ceiling
  A run of the whole suite takes from 488 s to 895 s on a hosted runner (runs 48219058428 and 48240831062, the same
  code), so tools/test-gate/replay-limit.json states the longest run measured with the runs it comes from, and the gate
  projects the duration of a run from the number of scenarios of the suite. The bound of a control, of a discovery and
  of a run without a control is that projection over the ratio of the file, rounded up to the minute: it follows the
  suite, and stops a run slower than the measured rate. `replay.limitMs` of gate.json is the ceiling of that bound: the
  greatest under which the worst case of a mutant still holds in the timeout of a replay lot less its reserve
  (`hardBound` of the file). The gate is red when the projection passes a fraction of the ceiling, not when the suite
  grows past its measure. The projection compares counts, never durations: it gives the same answer on any runner. The
  duration of every run the replay starts is recorded in timings.json for a lane and in replay-runs.json for the local
  replay, as each ends, for the next measure; nothing that judges reads it.

  Scenario: the replay limit file committed with the gate loads, repeats the limit of gate.json and names its runs
    Given the committed replay limit file
    Then the replay limit file is accepted
    And the replay limit file repeats the limit of gate.json: 1920000 ms
    And the replay limit file names the runs it was measured on
    And the replay limit file states the hard bound: a lot of 360 minutes, 30 of reserve, 10 runs and 20000 ms
    And the lot timeout of the replay limit file is the timeout of the replay job of the hosted lane workflow

  Scenario Outline: a replay limit file with <fault> is refused
    Given the committed replay limit file
    When the replay limit file field "<field>" is set to '<value>'
    Then the replay limit file is refused with a reason holding "<field>"

    Examples:
      | fault                                   | field                  | value                  |
      | a unit that is not the gate's           | unit                   | "seconds"              |
      | no description                          | description            | ""                     |
      | a limit of zero                         | limitMs                | 0                      |
      | a fractional limit                      | limitMs                | 1.5                    |
      | a limit that is not the one of gate.json | limitMs               | 600000                 |
      | a ratio of zero                         | alarmRatio             | 0                      |
      | a ratio of one                          | alarmRatio             | 1                      |
      | a ratio above one                       | alarmRatio             | 1.5                    |
      | a longest run of zero                   | measured.maxRunMs      | 0                      |
      | a fractional longest run                | measured.maxRunMs      | 1.5                    |
      | a longest run above the alarm           | measured.maxRunMs      | 1536001                |
      | no scenario measured                    | measured.scenarios     | 0                      |
      | no hard bound                           | hardBound              | null                   |
      | a lot timeout of zero                   | hardBound.lotTimeoutMinutes | 0                 |
      | a fractional lot timeout                | hardBound.lotTimeoutMinutes | 360.5             |
      | a reserve of zero                       | hardBound.reserveMinutes | 0                    |
      | a fractional reserve                    | hardBound.reserveMinutes | 1.5                  |
      | no run in the worst case                | hardBound.worstCaseRuns | 0                     |
      | a fractional number of runs             | hardBound.worstCaseRuns | 9.5                   |
      | no extra time in the worst case         | hardBound.worstCaseExtraMs | 0                  |
      | a fractional extra time                 | hardBound.worstCaseExtraMs | 0.5                |
      | no measured run                         | provenance.runs        | []                     |
      | a run that is no run address            | provenance.runs        | ["46603466474"]        |
      | no code                                 | provenance.code        | ""                     |
      | no whole-suite run                      | provenance.wholeSuiteRun | ""                   |
      | no rule                                 | provenance.rule        | ""                     |
      | no worst case                           | provenance.worstCase   | ""                     |
      | no refresh procedure                    | provenance.refresh     | ""                     |
      | an unknown key                          | extra                  | 1                      |
      | an unknown key of the measure           | measured.extra         | 1                      |
      | an unknown key of the hard bound        | hardBound.extra        | 1                      |
      | an unknown provenance                   | provenance.extra       | "x"                    |

  Scenario Outline: a replay limit file at the edge of its schema, <edge>, is accepted
    Given the committed replay limit file
    When the replay limit file field "measured.maxRunMs" is set to '<longest>'
    And the replay limit file field "<field>" is set to '<value>'
    Then the replay limit file is accepted

    Examples:
      | edge                         | longest | field              | value   |
      | the least ratio              | 19200   | alarmRatio         | 0.01    |
      | the greatest ratio           | 895492  | alarmRatio         | 0.99    |
      | a longest run of one         | 1       | limitMs            | 1920000 |
      | a longest run at the alarm   | 1536000 | limitMs            | 1920000 |
      | one scenario measured        | 895492  | measured.scenarios | 1       |

  Scenario Outline: the ceiling must hold the worst case of a mutant in the lot less its reserve: <case> is <verdict>
    The committed ceiling, 1920000 ms, costs 10 runs and 20000 ms, 19220000 ms, in the 19800000 ms a lot of 360
    minutes leaves after 30 minutes of reserve.

    Given the committed replay limit file
    When the replay limit file field "<field>" is set to '<value>'
    Then the replay limit file is <verdict> for its hard bound

    Examples:
      | case                                              | field                       | value  | verdict  |
      | an extra time that fills the lot to the millisecond | hardBound.worstCaseExtraMs | 600000 | accepted |
      | an extra time one millisecond past the lot        | hardBound.worstCaseExtraMs  | 600001 | refused  |
      | a reserve that leaves the worst case its room     | hardBound.reserveMinutes    | 39     | accepted |
      | a reserve that takes the room of the worst case   | hardBound.reserveMinutes    | 40     | refused  |
      | a lot timeout that still holds the worst case     | hardBound.lotTimeoutMinutes | 351    | accepted |
      | a lot timeout the worst case passes               | hardBound.lotTimeoutMinutes | 350    | refused  |
      | one run fewer in the worst case                   | hardBound.worstCaseRuns     | 9      | accepted |
      | one run more in the worst case                    | hardBound.worstCaseRuns     | 11     | refused  |

  Scenario: a ceiling raised past the hard bound in both files is refused for the hard bound
    Given the committed replay limit file
    When the replay limit file field "limitMs" is set to '1980000'
    And the gate states a replay limit of 1980000 ms
    Then the replay limit file is refused with "the worst case of a mutant under limitMs is above the lot timeout less its reserve" at "hardBound"

  Scenario: the limit of gate.json is the one the file is read against
    Given the committed replay limit file
    When the gate states a replay limit of 600000 ms
    Then the replay limit file is refused with "limitMs differs from replay.limitMs 600000 of gate.json" at "limitMs"
    When the gate states a replay limit of 1920000 ms
    Then the replay limit file is accepted

  Scenario: a longest run above the alarm is refused for that, at its own field
    Given the committed replay limit file
    When the replay limit file field "measured.maxRunMs" is set to '1536001'
    Then the replay limit file is refused with "maxRunMs is above the alarm, alarmRatio times limitMs" at "measured.maxRunMs"

  Scenario: an absent or an unreadable replay limit file is refused
    Then the replay limit file is refused when it is absent
    And the replay limit file is not valid JSON

  Scenario Outline: the duration of a run is projected from the scenarios of the suite, rounded up
    Then a suite of <scenarios> scenarios is projected at <projected> ms by a run of <longest> ms measured on <measured> scenarios

    Examples:
      | scenarios | projected | longest | measured |
      | 10        | 100       | 100     | 10       |
      | 20        | 200       | 100     | 10       |
      | 1         | 34        | 100     | 3        |
      | 2         | 67        | 100     | 3        |
      | 9554      | 895492    | 895492  | 9554     |

  Scenario Outline: the gate is red from the number of scenarios whose projected run passes the alarm: <scenarios>
    Then the limit of 1000 ms, a run of 100 ms measured on 10 scenarios, <verdict> a suite of <scenarios> scenarios

    Examples:
      | scenarios | verdict |
      | 1         | accepts |
      | 79        | accepts |
      | 80        | accepts |
      | 81        | refuses |
      | 82        | refuses |
      | 1000      | refuses |

  Scenario Outline: the committed numbers are red from 16388 scenarios, not before: <scenarios> (<what>)
    Then the limit of 1920000 ms, a run of 895492 ms measured on 9554 scenarios, <verdict> a suite of <scenarios> scenarios

    Examples:
      | scenarios | verdict | what                                                     |
      | 9554      | accepts | the suite when it was measured                           |
      | 9731      | accepts | the first count the rule of a fixed limit refused        |
      | 9742      | accepts | pull request 218 on the main of 9 December 2026          |
      | 9955      | accepts | pull requests 215, 218 and 219 together                  |
      | 16387     | accepts | the last count under the alarm of the ceiling            |
      | 16388     | refuses | the first count whose worst case would not hold in a lot |

  Scenario Outline: the bound of a run follows the scenarios of the suite: <scenarios> scenarios are bounded at <bound> ms (<what>)
    Then a run of a suite of <scenarios> scenarios is bounded at <bound> ms under the ceiling of <ceiling> ms by a run of <longest> ms measured on <measured> scenarios

    Examples:
      | scenarios | bound   | ceiling | longest | measured | what                                                   |
      | 9554      | 1140000 | 1920000 | 895492  | 9554     | the measured run over the ratio, up to the minute      |
      | 9730      | 1140000 | 1920000 | 895492  | 9554     | the last count of that minute                          |
      | 9731      | 1200000 | 1920000 | 895492  | 9554     | the next minute, where the fixed limit was red         |
      | 9955      | 1200000 | 1920000 | 895492  | 9554     | three pull requests together                           |
      | 10243     | 1260000 | 1920000 | 895492  | 9554     | one minute more                                        |
      | 16387     | 1920000 | 1920000 | 895492  | 9554     | the ceiling, at the last count the gate accepts        |
      | 20000     | 1920000 | 1920000 | 895492  | 9554     | never above the ceiling                                |
      | 10        | 60000   | 1920000 | 48000   | 10       | a projection that is a whole minute over the ratio     |
      | 11        | 120000  | 1920000 | 48000   | 10       | one scenario more, the minute above                    |
      | 2         | 60000   | 600000  | 100     | 1000     | the fixture suites: the least bound, one minute        |
      | 10        | 1000    | 1000    | 100     | 10       | a ceiling under one minute                             |
      | 0         | 60000   | 1920000 | 895492  | 9554     | a report without a scenario: one minute, never zero    |

  Scenario Outline: the local replay is refused before any run when its replay limit file is <fault>
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate head is committed
    And the gate configuration declares the replay
    And the gate mutation report is the fixture "survivor"
    And <setup>
    And the gate repository holds the receipt of runs of an earlier replay and its journal
    When the gate replays the mutation report
    Then the gate refuses the replay limit file before any run, saying "<reason>"
    And a refused local replay leaves no receipt of runs nor their journal

    Examples:
      | fault                                 | setup                                                                                          | reason                       |
      | absent                                | the gate replay limit file is removed                                                          | absent                       |
      | not the limit of gate.json            | the gate replay limit file states 700000 ms of limit and a longest run of 100 ms on 1000 scenarios | limitMs                      |
      | above its alarm                       | the gate replay limit file states 600000 ms of limit and a longest run of 480001 ms on 1 scenario | maxRunMs                     |
      | one that the suite already outgrows   | the gate replay limit file states 600000 ms of limit and a longest run of 480000 ms on 1 scenario | scénarios projettent un run  |

  Scenario: the local replay of a suite that fits its limit runs
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate head is committed
    And the gate configuration declares the replay
    And the gate mutation report is the fixture "survivor"
    And the gate replay limit file is the fixture of the gate configuration
    And the gate repository holds the receipt of runs of an earlier replay and its journal
    When the gate replays the mutation report
    Then the gate output starts with "rejeu : "
    And the local replay records every run it started beside its record, both naming the same report
    And no temporary file is left in the reports of the gate repository

  Scenario: the replay reports each run it starts, as it ended, and no other
    Given a gate repository
    Then the replay reports each run it starts, as it ended, and only those

  Scenario: a local replay that starts no run still leaves the receipt of its report, with no run
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate head is committed
    And the gate configuration declares the replay
    And the gate mutation report is the fixture "survivor"
    And the gate mutation report keeps only the mutants ""
    And the gate replay limit file is the fixture of the gate configuration
    And the gate repository holds the receipt of runs of an earlier replay and its journal
    When the gate replays the mutation report
    Then the gate exits with 0
    And the local replay left the receipt of its report with no run

  Scenario: the workspace replaces a receipt by a rename and leaves no temporary file
    Given a gate repository
    Then the workspace replaces a receipt, leaving no temporary file and no open descriptor

  Scenario Outline: the workspace that cannot replace a receipt, when <obstacle>, keeps the old one whole
    Given a gate repository
    Then the workspace fails to replace a receipt when "<obstacle>" with "<code>", leaving the old receipt whole, what it found untouched and no temporary file of its own

    Examples:
      | obstacle                                         | code   |
      | the directory refuses a new file                 | EACCES |
      | a directory holds the name of the temporary file | EEXIST |
      | a link holds the name of the temporary file      | EEXIST |
      | a dangling link holds the name of the temporary file | EEXIST |
      | a directory holds the name of the receipt        | EISDIR |

  Scenario: a replay that stops on an error leaves the receipt of the runs it made
    Given a gate repository
    Then a replay that throws after two runs leaves the receipt of those runs

  Scenario: a hosted replay lane that stops before its first run still leaves its receipt of timings, with no run
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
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
    And only the second fixture exercises the nested return value
    And the gate head is committed
    When the hosted mutation chains complete independently in "changed lines" mode
    Then a hosted replay lane that cannot apply its first mutant leaves the receipt of timings of its lane, with no mutant and no run

  Scenario: the judge of the hosted lanes is red when the suite outgrows the limit and green while it fits
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate mutation fixture declares its independent mutation profile
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate first parent is committed
    And the gate repository file "src/nested.mjs" reads:
      """
      export function pick(value) {
        return value && true;
      }
      """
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
    And only the second fixture exercises the nested return value
    And the gate head is committed
    When the hosted mutation chains complete independently in "changed lines" mode
    Then the receipt of timings of each lane records every run of the suite and no verdict reads it
    And no temporary file is left in the reports of the gate repository
    And the hosted judge is green on the same lanes
    Given the gate replay limit file states 600000 ms of limit and a longest run of 480000 ms on 1 scenario
    Then the hosted judge is red on the suite size of every lane, and writes no record
    Given the gate replay limit file states 700000 ms of limit and a longest run of 100 ms on 1000 scenarios
    Then the hosted judge refuses the replay limit file: ": hors schéma : ✖ limitMs differs from replay.limitMs 600000 of gate.json   → at limitMs"
    And the hosted plan job is refused by the replay limit file: ": hors schéma : ✖ limitMs differs from replay.limitMs 600000 of gate.json   → at limitMs"
    Given the gate replay limit file is removed
    Then the hosted judge refuses the replay limit file: "absent"
    And the hosted plan job is refused by the replay limit file: "absent"
