Feature: The durations of a job are appended as they end, and their receipt is formed once

  A job that judges mutants records the duration of each of its runs for whoever measures the gate again
  (tools/test-gate/src/infrastructure/timing-journal.ts). Each event is one line appended to a journal; the receipt is
  formed from it once, when the job ends. Rewriting the whole receipt at each event wrote bytes in the square of the
  events (journal 272).

  Scenario Outline: <events> events write <bytes> bytes, where rewriting the receipt at each event wrote <rewritten>
    When a job records <events> events, every other one a mutant and every other one a run
    Then the journal and its receipt were written in <bytes> bytes
    And rewriting the whole receipt at each event would have written <rewritten> bytes
    And the receipt is the one the rewriting left

    Examples:
      | events | bytes  | rewritten |
      | 500    | 124854 | 18379261  |
      | 1000   | 249604 | 73373261  |

  Scenario: a journal cut in its last line by a kill is read without that line
    Given a journal of two runs whose third line was cut by a kill
    Then the receipt read from the journal holds the two runs

  Scenario Outline: a journal with <fault> is refused, saying "<refusal>"
    Given a journal of two runs with <fault>
    Then reading the journal is refused, saying "<refusal>"

    Examples:
      | fault                                 | refusal                                                   |
      | nothing in it                         | journal des durées vide                                   |
      | no whole line                         | journal des durées vide                                   |
      | a first line that is no header        | journal des durées sans en-tête                           |
      | a line before the last cut            | journal des durées : ligne 2 illisible                    |
      | a line that is no event               | journal des durées : ligne 3 sans événement               |
      | an event of a list it did not declare | journal des durées : ligne 2 hors des listes déclarées    |

  Scenario Outline: the journal of <receipt> is <journal>
    Then the journal of the receipt "<receipt>" is "<journal>"

    Examples:
      | receipt                              | journal                                |
      | reports/lanes/1/timings.json | reports/lanes/1/timings.ndjson |
      | reports/runs.json.d/timings.json     | reports/runs.json.d/timings.ndjson     |

  Scenario: closing a journal whose file was removed is refused by its name
    Then closing the journal of "reports/lanes/1/timings.json" after its file was removed is refused, saying "reports/lanes/1/timings.ndjson absent"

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
