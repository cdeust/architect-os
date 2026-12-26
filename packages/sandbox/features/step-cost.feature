Feature: the cost of an accepted Step, from the published records
  A refused Step starts again through `npm run step:next`, which writes in the step.json of the next pass the Step it
  follows and the sha256 of its record.json. A series is a first pass and the linked passes after it; it is accepted
  when its last pass passed. Its cost is every session of every pass, and every reflection made on one of them. An
  unknown cost makes every sum it enters unknown, never zero. `npm run step:cost` prints the register of the records
  the commit of HEAD holds, read through packages/sandbox/src/committed-tree.ts, and writes nothing (journal §148).

  Rule: a series sums every pass until the accepted one

    Scenario: three passes and a reflection make one accepted Step; a refused pass with no successor stays open
      Given the published passes:
        | name | after | number | link | outcome | costs      | tokens          |
        | a    | -     | -      | -    | refused | 0.5 0.25   | 10/20/70/5 -    |
        | b    | a     | 2      | ok   | refused | 0.25       | 0/0/100/1       |
        | c    | b     | 3      | ok   | passed  | 0.125 0.5  | 0/0/0/1 0/0/0/1 |
        | d    | -     | -      | -    | refused | 1          | -               |
        | e    | -     | -      | -    | passed  | 0.0625     | 0/50/50/2       |
      And the reflections cost "a=0.5"
      When the cost register is computed
      Then the cost register is:
        """
        {
          "records": 5,
          "series": [
            { "steps": ["a", "b", "c"], "outcome": "accepted", "costUsd": 2.125, "tokens": null, "cacheReadShare": null },
            { "steps": ["d"], "outcome": "open", "costUsd": 1, "tokens": null, "cacheReadShare": null },
            { "steps": ["e"], "outcome": "accepted", "costUsd": 0.0625, "tokens": { "input": 0, "cacheCreation": 50, "cacheRead": 50, "output": 2 }, "cacheReadShare": 0.5 }
          ],
          "accepted": { "count": 2, "costUsd": 2.1875, "perStep": 1.09375 },
          "open": { "count": 1, "costUsd": 1 },
          "allPerAccepted": 1.59375
        }
        """

    Scenario: the tokens of every session of a series are summed, and give the share of its prompt read from the cache
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens               |
        | a    | -     | -      | -    | refused | 1 1   | 10/20/70/5 0/0/100/1 |
        | b    | a     | 2      | ok   | passed  | 1     | 0/0/0/4              |
      When the cost register is computed
      Then the series 1 of the register is:
        """
        { "steps": ["a", "b"], "outcome": "accepted", "costUsd": 3, "tokens": { "input": 10, "cacheCreation": 20, "cacheRead": 170, "output": 10 }, "cacheReadShare": 0.85 }
        """

    Scenario: an unknown cost makes its series, the accepted sum and both ratios unknown, never zero
      Given the published passes:
        | name | after | number | link | outcome | costs  | tokens |
        | a    | -     | -      | -    | refused | 1 null | -      |
        | b    | a     | 2      | ok   | passed  | 1      | -      |
        | c    | -     | -      | -    | passed  | 2      | -      |
        | d    | -     | -      | -    | refused | 4      | -      |
      When the cost register is computed
      Then the register gives the accepted "{ \"count\": 2, \"costUsd\": null, \"perStep\": null }", the open "{ \"count\": 1, \"costUsd\": 4 }" and all per accepted "null"

    Scenario: an unknown cost in an open series makes the open sum and the ratio over all unknown, the accepted sum known
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens |
        | a    | -     | -      | -    | passed  | 2     | -      |
        | b    | -     | -      | -    | refused | null  | -      |
      When the cost register is computed
      Then the register gives the accepted "{ \"count\": 1, \"costUsd\": 2, \"perStep\": 2 }", the open "{ \"count\": 1, \"costUsd\": null }" and all per accepted "null"

    Scenario: an unknown reflection cost makes its series unknown
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens |
        | a    | -     | -      | -    | refused | 1     | -      |
        | b    | a     | 2      | ok   | passed  | 1     | -      |
      And the reflections cost "a=null"
      When the cost register is computed
      Then the series 1 of the register costs "null"

    Scenario: no accepted Step has no cost per accepted Step; the open cost is still summed
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens |
        | a    | -     | -      | -    | refused | 0.5   | -      |
        | b    | a     | 2      | ok   | refused | 0.25  | -      |
      When the cost register is computed
      Then the register gives the accepted "{ \"count\": 0, \"costUsd\": 0, \"perStep\": null }", the open "{ \"count\": 1, \"costUsd\": 0.75 }" and all per accepted "null"

    Scenario: no record gives an empty register
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens |
      When the cost register is computed
      Then the cost register is:
        """
        { "records": 0, "series": [], "accepted": { "count": 0, "costUsd": 0, "perStep": null }, "open": { "count": 0, "costUsd": 0 }, "allPerAccepted": null }
        """

    Scenario: the series are ordered by the name of their first pass, whatever the order of the folders
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens |
        | z    | -     | -      | -    | passed  | 1     | -      |
        | m    | -     | -      | -    | refused | 1     | -      |
        | n    | m     | 2      | ok   | passed  | 1     | -      |
      When the cost register is computed
      Then the series of the register are "m n, z"

  Rule: a pass that is not linked to the refused pass it names is refused by name

    Scenario Outline: refused: <case>
      Given the published passes:
        | name | after   | number   | link   | outcome | costs | tokens |
        | a    | -       | -        | -      | <first> | 1     | -      |
        | b    | <after> | <number> | <link> | refused | 1     | -      |
        | c    | <third> | 2        | ok     | passed  | 1     | -      |
      And the reflections cost "<reflection>"
      When the cost register is computed
      Then the cost register is refused with "<code>" for the step "<step>"

      Examples:
        | case                                       | first   | after | number | link  | third | reflection | code                          | step |
        | a pass after a Step that is not published  | refused | x     | 2      | ok    | -     | -          | STEP_COST_PASS_UNLINKED       | b    |
        | a pass that cites another record           | refused | a     | 2      | wrong | -     | -          | STEP_COST_PASS_MISMATCH       | b    |
        | a pass after a Step that passed            | passed  | a     | 2      | ok    | -     | -          | STEP_COST_PASS_NOT_AFTER_REFUSED   | b    |
        | a second pass numbered 3                   | refused | a     | 3      | ok    | -     | -          | STEP_COST_PASS_NUMBER         | b    |
        | a third pass numbered 2                    | refused | a     | 2      | ok    | b     | -          | STEP_COST_PASS_NUMBER         | c    |
        | two passes after the same refused Step     | refused | a     | 2      | ok    | a     | -          | STEP_COST_PASS_FORK           | c    |
        | a reflection of a Step that is not published | refused | a   | 2      | ok    | -     | x=1        | STEP_COST_REFLECTION_UNLINKED | x    |

    Scenario: the first fork is found in the order of the names, whatever the order of the folders
      Given the published passes:
        | name | after | number | link | outcome | costs | tokens |
        | c    | a     | 2      | ok   | passed  | 1     | -      |
        | b    | a     | 2      | ok   | passed  | 1     | -      |
        | a    | -     | -      | -    | refused | 1     | -      |
      When the cost register is computed
      Then the cost register is refused with "STEP_COST_PASS_FORK" for the step "c"

  Rule: `npm run step:cost` reads the step folders and the base of errors the commit of HEAD records, never the disk nor the index, prints one JSON line and writes nothing

    Scenario: the records published by 19 November 2026 give the reference of journal §129: $4.44 per accepted Step
      Given the committed folders of steps/ started before "2026-11-20T00:00:00.000Z"
      When I run the cost register of the repository
      Then the cost command exits with 0 and writes nothing on its error output
      And the printed register has 75 records, 31 accepted series and 44 open series, each of one pass
      And the printed register rounds to "40.72" accepted, "96.95" open, "1.31" per accepted Step and "4.44" over all per accepted Step
      And no series of the printed register knows its tokens

    Scenario: every published execution is in the register, and its sums are those of the sessions
      Given the committed folders of steps/
      When I run the cost register of the repository
      Then the cost command exits with 0 and writes nothing on its error output
      And the printed register holds every committed step once, and its sums are those of their sessions and reflections

    Scenario: a proposal alongside a published Step cannot change historical cost
      Given a repository whose steps/ holds the passes "a=refused b=passed"
      And the cost command has printed the register of that repository
      And that repository commits the review paths "b/intent.md"
      When I run the cost command in that repository with the arguments ""
      Then the cost command prints the same register again, exits with 0 and writes nothing on its error output

    Scenario: a proposal cannot cover a missing terminal record
      Given a repository whose steps/ holds the passes "a=refused b=passed"
      And that repository commits the review paths "b/intent.md"
      And that repository is broken with steps/b/record.json removed
      When I run the cost command in that repository with the arguments ""
      Then the cost command exits with 2, prints nothing and writes on its error output "architect-os step:cost: STEP_COST_RECORD_REFUSED b"

    Scenario: an execution proof moved under review is refused
      Given a repository whose steps/ holds the passes "a=refused b=passed"
      And that repository commits the review paths "a/intent.md a/record.json"
      When I run the cost command in that repository with the arguments ""
      Then the cost command exits with 2, prints nothing and writes on its error output "architect-os step:cost: STEP_COST_RECORD_REFUSED _review"

    Scenario: with no argument, the register is read from the current directory
      Given a repository whose steps/ holds the passes "a=refused b=passed"
      When I run the cost command in that repository with the arguments ""
      Then the cost command exits with 0 and writes nothing on its error output
      And the printed register has 2 records, 1 accepted series and 1 open series

    Scenario: of two refused folders, the one named first is named, whatever the order of git
      Given a repository whose commit holds the folders "a a-b", each without its record
      When I run the cost command in that repository with the arguments "<root>"
      Then the cost command exits with 2, prints nothing and writes on its error output "architect-os step:cost: STEP_COST_RECORD_REFUSED a"

    Scenario Outline: refused, nothing printed: <case>
      Given a repository whose steps/ holds the passes "a=refused b=passed"
      And that repository is broken with <defect>
      When I run the cost command in that repository with the arguments "<arguments>"
      Then the cost command exits with 2, prints nothing and writes on its error output "<error>"

      Examples:
        | case                         | defect                                 | arguments   | error                                                           |
        | two arguments                | nothing                                | <root> <root> | architect-os step:cost: usage: step:cost [<absolute repository root>] |
        | a relative root              | nothing                                | steps       | architect-os step:cost: usage: step:cost [<absolute repository root>] |
        | no repository                | no repository                          | <root>      | architect-os step:cost: STEP_COST_STEPS_UNREADABLE              |
        | no steps/                    | steps/ removed                         | <root>      | architect-os step:cost: STEP_COST_STEPS_UNREADABLE              |
        | no steps/ in the commit      | steps/ removed from the commit alone   | <root>      | architect-os step:cost: STEP_COST_STEPS_UNREADABLE              |
        | a folder without its record  | steps/b/record.json removed            | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED b              |
        | a folder without its step    | steps/b/step.json removed              | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED b              |
        | a record that is not JSON    | steps/b/record.json replaced by "{"    | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED b              |
        | a record the schema refuses  | steps/b/record.json replaced by "{}"   | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED b              |
        | a step file the schema refuses | steps/b/step.json replaced by "{}"   | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED b              |
        | a record of another step     | the record of a copied into steps/b    | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED b              |
        | a file directly in steps/    | a file steps/x                         | <root>      | architect-os step:cost: STEP_COST_RECORD_REFUSED x              |
        | a record committed as a link | steps/b/record.json as a link whose blob is a valid record | <root> | architect-os step:cost: STEP_COST_RECORD_REFUSED b |
        | no base of errors            | reflection/errors.json removed         | <root>      | architect-os step:cost: STEP_COST_ERRORS_UNREADABLE             |
        | a base committed as a link   | reflection/errors.json as a link whose blob is a valid base | <root> | architect-os step:cost: STEP_COST_ERRORS_UNREADABLE |
        | a base of errors refused     | reflection/errors.json replaced by "{}" | <root>     | architect-os step:cost: STEP_COST_ERRORS_REFUSED                |
        | a pass with a broken link    | a pass c after a citing another record | <root>      | architect-os step:cost: STEP_COST_PASS_MISMATCH c               |
        | a record that is not UTF-8   | steps/b/record.json replaced by bytes ff | <root>    | architect-os step:cost: STEP_COST_STEPS_UNREADABLE              |

    Scenario Outline: what the disk holds beside the commit does not enter the register: <case>
      Given a repository whose steps/ holds the passes "a=refused b=passed"
      And the cost command has printed the register of that repository
      When that repository then has <state>, not committed
      And I run the cost command in that repository with the arguments "<root>"
      Then the cost command prints the same register again, exits with 0 and writes nothing on its error output

      Examples:
        | case                                 | state                                                            |
        | a staging folder of a publication    | a folder steps/.c.publishing-Ab12Cd holding a step.json alone     |
        | an untracked folder of a valid pass  | a folder steps/c holding a passed pass                           |
        | an untracked file in steps/          | a file steps/.DS_Store                                           |
        | a record rewritten on the disk       | steps/b/record.json rewritten as a refused record                |
        | steps/ removed from the disk         | steps/ removed                                                   |
        | a folder of a valid pass, staged     | a folder steps/c holding a passed pass, staged                   |
        | the base of errors rewritten         | reflection/errors.json rewritten as "{}"                         |
