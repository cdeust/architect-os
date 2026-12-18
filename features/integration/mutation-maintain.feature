Feature: A new replayed production survivor is held, never acted on
  Scenario: Only a scheduled complete comparison can supply an observation
    Then a replayed arithmetic survivor names the report and committed debt, without changing the refusal

  Scenario: A comparison cannot claim ambiguous, missing or mixed identities
    Then only newly survived identities with an aligned unique history are returned

  Scenario: A scheduled comparison needs a complete producer context
    Then the comparison binds its commit and identifiers without changing the ordinary debt command

  Scenario: Losing the optional output channel cannot mask the debt refusal or leave a receipt
    Given a gate repository
    Then an unavailable comparison channel preserves the registry refusal and withholds the handoff

  Scenario: A real observation is not the final result of its job
    Then only the same finished job and uploaded reports yield one held mutation intent

  Scenario: A pass refused by its estimate holds one standing intent, not one a week
    Given a gate repository
    Then a pass refused by its estimate holds one intent while what decides it is new, and records the refusal after

  # The whole refused path, from the lines of the workflow itself in the order of its jobs (journal 272): the plan job,
  # the lanes its condition skips, the judge and its export, then Maintain and the draft it keeps with the run.
  Scenario Outline: The workflow of a pass refused <how>, played line by line, holds one intent and no second one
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
    And the gate repository holds the committed throughput of the full pass
    And the gate repository declares a mutation profile of one scenario
    And the gate first parent is committed
    And the gate repository file "src/sums.mjs" holds <functions> functions of one sum each
    And the gate head is committed
    When the scheduled full pass of main is played from the lines of mutation-full.yml, then again a week later
    Then each time its plan announces no lane, no lane starts, and its judge is red on the one step that names "<reason>"
    And Maintain holds the one intent of the refusal the first time, "<said>", and records it as held already the second
    And the line of the judge that requires its producers refuses lanes skipped behind a plan that did not refuse the pass

    Examples:
      | how                                  | functions | reason | said |
      | past the hour, as the tree is today  | 1000      | passage complet refusé : 12 lot(s), 86 min estimées, au moins 60 | Refused by its estimate: 12 lanes, 86 minutes estimated, against a target under 60 minutes. |
      | under the hour on the judge's bound  | 1         | passage complet refusé : 2 lot(s), 16 min estimées sur des bornes basses : judgeMs | Refused by its estimate: 2 lanes, 16 minutes estimated, against a target under 60 minutes, on the lower bounds judgeMs. |

  # Each link of the refused path, broken alone in a copy of the workflow, fails the play or one of its checks.
  Scenario Outline: A copy of the workflow with <fault> is refused on the refused path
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
    And the gate repository holds the committed throughput of the full pass
    And the gate repository declares a mutation profile of one scenario
    And the gate first parent is committed
    And the gate repository file "src/sums.mjs" holds 1000 functions of one sum each
    And the gate head is committed
    When the scheduled full pass of main is played twice from a copy of mutation-full.yml with <fault>
    Then the copy is refused, saying "<refusal>"

    Examples:
      | fault                                           | refusal                                                       |
      | an export without the output of refused         | Maintain is red                                               |
      | a plan that hides its refusal                   | the judge is not red on the one step that names the refusal   |
      | a judge without the step that names the refusal | the judge of a refused pass fetches lanes                     |
      | an admission that takes skipped lanes           | the admission takes success skipped no                        |
      | a Maintain without the result of refused        | Maintain is red                                               |

  Scenario: A scheduler snapshot keeps the job result separate from the bounded observation
    Then the full observation is bound to its producer before date or queue decisions

  Scenario: An observation must still match the approved files at export
    Then only the unchanged files in the scheduled report export retain their observation

  Scenario: Maintain reuses Gate admission and the existing queue
    Then the full mutation consumer depends only on the failed producer and verifies its export
