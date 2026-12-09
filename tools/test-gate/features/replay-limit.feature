Feature: Test gate, rule 7: the limit of a whole-suite replay run is measured, and the gate is red when the number of scenarios carries the projected run past the alarm
  `replay.limitMs` of gate.json bounds the controls, the discoveries and the runs without a control of the replay. A run
  of the whole suite takes from 488 s to 895 s on a hosted runner (runs 48219058428 and 48240831062, the same code), so
  the limit is stated in tools/test-gate/replay-limit.json with the runs it comes from, and the gate projects the
  duration of a run from the number of scenarios of the suite: red when the projection passes a fraction of the limit.
  The projection compares counts, never durations: it gives the same answer on any runner. The duration of every run
  the replay starts is recorded in timings.json for a lane and in replay-runs.json for the local replay, as each ends, for the next measure; nothing that judges reads it.

  Scenario: the replay limit file committed with the gate loads, repeats the limit of gate.json and names its runs
    Given the committed replay limit file
    Then the replay limit file is accepted
    And the replay limit file repeats the limit of gate.json: 1140000 ms
    And the replay limit file names the runs it was measured on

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
      | a longest run above the alarm           | measured.maxRunMs      | 912001                 |
      | no scenario measured                    | measured.scenarios     | 0                      |
      | no measured run                         | provenance.runs        | []                     |
      | a run that is no run address            | provenance.runs        | ["46603466474"]        |
      | no code                                 | provenance.code        | ""                     |
      | no whole-suite run                      | provenance.wholeSuiteRun | ""                   |
      | no rule                                 | provenance.rule        | ""                     |
      | no worst case                           | provenance.worstCase   | ""                     |
      | no refresh procedure                    | provenance.refresh     | ""                     |
      | an unknown key                          | extra                  | 1                      |
      | an unknown key of the measure           | measured.extra         | 1                      |
      | an unknown provenance                   | provenance.extra       | "x"                    |

  Scenario Outline: a replay limit file at the edge of its schema, <edge>, is accepted
    Given the committed replay limit file
    When the replay limit file field "measured.maxRunMs" is set to '<longest>'
    And the replay limit file field "<field>" is set to '<value>'
    Then the replay limit file is accepted

    Examples:
      | edge                         | longest | field              | value   |
      | the least ratio              | 11400   | alarmRatio         | 0.01    |
      | the greatest ratio           | 895492  | alarmRatio         | 0.99    |
      | a longest run of one         | 1       | limitMs            | 1140000 |
      | a longest run at the alarm   | 912000  | limitMs            | 1140000 |
      | one scenario measured        | 895492  | measured.scenarios | 1       |

  Scenario: the limit of gate.json is the one the file is read against
    Given the committed replay limit file
    When the gate states a replay limit of 600000 ms
    Then the replay limit file is refused with "limitMs differs from replay.limitMs 600000 of gate.json" at "limitMs"
    When the gate states a replay limit of 1140000 ms
    Then the replay limit file is accepted

  Scenario: a longest run above the alarm is refused for that, at its own field
    Given the committed replay limit file
    When the replay limit file field "measured.maxRunMs" is set to '912001'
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

  Scenario Outline: the committed numbers are red from 9731 scenarios, not before
    Then the limit of 1140000 ms, a run of 895492 ms measured on 9554 scenarios, <verdict> a suite of <scenarios> scenarios

    Examples:
      | scenarios | verdict |
      | 9554      | accepts |
      | 9730      | accepts |
      | 9731      | refuses |

  Scenario Outline: the local replay is refused before any run when its replay limit file is <fault>
    Given a gate repository
    And the gate repository holds the fixture specs "green.feature, second.feature"
    And the gate repository can run the fixture suite with cucumber-js
    And the gate repository holds "src/math.mjs" of the mutation fixture "survivor"
    And the gate head is committed
    And the gate configuration declares the replay
    And the gate mutation report is the fixture "survivor"
    And <setup>
    And the gate repository holds the receipt of runs of an earlier replay
    When the gate replays every mutant of the mutation report
    Then the gate refuses the replay limit file before any run, saying "<reason>"
    And a refused local replay leaves no receipt of runs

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
    And the gate repository holds the receipt of runs of an earlier replay
    When the gate replays every mutant of the mutation report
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
    And the gate repository holds the receipt of runs of an earlier replay
    When the gate replays every mutant of the mutation report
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
