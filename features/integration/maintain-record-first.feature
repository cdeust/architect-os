Feature: Record technology-watch outcomes before trying to hold an intent
  These examples exercise decision, diagnostics, form and draft. The scheduled job is covered separately.

  Scenario Outline: An evaluator error cannot become a product finding
    Then a synthetic npm v2 report with severity "<item>", counted under "<count>", and exit <status> gives "<finding>"
    Examples:
      | item     | count    | status | finding     |
      | moderate | moderate |      1 | confirmed   |
      | moderate | moderate |      0 | unavailable |
      | high     | high     |      1 | confirmed   |
      | high     | high     |      0 | unavailable |
      | critical | critical |      1 | confirmed   |
      | info     | info     |      0 | clear       |
      | info     | info     |      1 | unavailable |
      | low      | low      |      0 | clear       |
      | low      | low      |      1 | unavailable |
      | low      | low      |      2 | unavailable |
      | low      | high     |      1 | unavailable |
      | high     | high     |      2 | unavailable |
      | urgent   | high     |      1 | unavailable |

  Scenario Outline: An audit is a finding only when its typed report and counts agree
    Then the npm audit observation "<input>" gives "<finding>"
    Examples:
      | input              | finding     |
      | empty audit        | clear       |
      | multiple entries   | confirmed   |
      | no process status  | unavailable |
      | null report        | unavailable |
      | different version  | unavailable |
      | npm error          | unavailable |
      | no metadata        | unavailable |
      | malformed counts   | unavailable |
      | entries as a list  | unavailable |
      | entries as text    | unavailable |
      | missing severity   | unavailable |
      | severity as a list | unavailable |
      | invalid entry      | unavailable |
      | missing count      | unavailable |
      | count as a string  | unavailable |
      | incorrect total    | unavailable |

  Scenario Outline: Queue eligibility requires a failed detector job and confirmed product finding
    Then an advisory job "<job>" with finding "<finding>" has tier "<tier>"
    Examples:
      | job       | finding     | tier   |
      | failure   | confirmed   | queue  |
      | failure   | unavailable | record |
      | failure   | clear       | record |
      | success   | confirmed   | record |
      | cancelled | confirmed   | record |
      | skipped   | confirmed   | record |

  Scenario: Invalid evidence cannot erase legitimate detector records
    Then an unknown observation refuses after the ordinary detector records and before any draft

  Scenario: A second write refusal cannot erase the first receipt
    Then two eligible draft writes with the second refused retain the first receipt and all records

  Scenario: Only the operator edit makes a draft acceptable to the Plan reader
    Then a confirmed synthetic finding yields a held draft read by the canonical Plan reader only after an operator edit

  Scenario: Only the specific detector invocation can supply the nominal product outcome
    Then a single synthetic invocation hands only its scoped status and finding to Maintain

  Scenario Outline: An audit receipt distinguishes unavailable evidence from an invalid transport
    Then the advisory receipt "<shape>" parses as "<finding>"
    Examples:
      | shape                   | finding     |
      | confirmed               | confirmed   |
      | clear                   | clear       |
      | unavailable with exit   | unavailable |
      | unavailable without it  | unavailable |
      | no receipt              | ignored     |
      | other run               | ignored     |
      | other attempt           | ignored     |
      | other detector          | ignored     |
      | enclosing whitespace    | ignored     |
      | malformed JSON          | ignored     |
      | null JSON               | ignored     |
      | missing exit            | ignored     |
      | negative exit           | ignored     |
      | fractional exit         | ignored     |
      | out-of-range exit       | ignored     |
      | exit as text            | ignored     |
      | too many bytes          | ignored     |
      | exactly at the limit    | unavailable |
      | invalid run             | ignored     |
      | invalid attempt         | ignored     |
      | run suffix              | ignored     |
      | run prefix              | ignored     |
      | numeric run             | ignored     |

  Scenario Outline: An inconclusive npm invocation still emits the exact receipt
    Then an audit capture of "<input>" reports an unavailable finding with exit <status>
    Examples:
      | input            | status |
      | unavailable      | null   |
      | incidental output | null   |
      | threw            | null   |
      | too high         | null   |
      | negative         | null   |
      | fractional       | null   |
      | last exit code   | 255    |

  Scenario: A pending evaluation keeps its originating run and attempt
    Then a deferred audit stays on its original run and attempt and cannot queue a foreign draft
