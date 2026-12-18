Feature: The durations of a replay are appended as they end, and their receipt is formed once

  A replay records the duration of each mutant and each run for whoever measures the gate again
  (tools/test-gate/src/infrastructure/timing-journal.ts). Each event is one line appended to a journal; the receipt is
  formed from it once, when the replay ends. Rewriting the whole receipt at each event wrote bytes in the square of the
  events (journal 272).

  Scenario Outline: <events> events write <bytes> bytes, where rewriting the receipt at each event wrote <rewritten>
    When a replay records <events> events, every other one a mutant and every other one a run
    Then the journal and its receipt were written in <bytes> bytes
    And rewriting the whole receipt at each event would have written <rewritten> bytes
    And the receipt is the one the rewriting left

    Examples:
      | events | bytes  | rewritten |
      | 500    | 124864 | 18381766  |
      | 1000   | 249614 | 73378266  |

  Scenario: a journal cut in its last line by a kill is read without that line
    Given a journal of two runs whose third line was cut by a kill
    Then the receipt read from the journal holds the two runs

  Scenario Outline: a journal with <fault> is refused, saying "<refusal>"
    Given a journal of two runs with <fault>
    Then reading the journal is refused, saying "<refusal>"

    Examples:
      | fault                                 | refusal                                                   |
      | nothing in it                         | journal des durées : ligne 1 illisible                    |
      | a first line that is no header        | journal des durées sans en-tête                           |
      | a line before the last cut            | journal des durées : ligne 2 illisible                    |
      | a line that is no event               | journal des durées : ligne 3 sans événement               |
      | an event of a list it did not declare | journal des durées : ligne 2 hors des listes déclarées    |
