Feature: Record technology-watch outcomes before trying to hold an intent
  The hosted queue is not active. These examples exercise decision, diagnostics, form and draft only.

  Scenario Outline: An evaluator error cannot become a product finding
    Then a synthetic npm v2 report with severity "<item>", counted under "<count>", and exit <status> gives "<finding>"
    Examples:
      | item     | count    | status | finding     |
      | moderate | moderate |      1 | confirmed   |
      | high     | high     |      0 | unavailable |
      | critical | critical |      1 | confirmed   |
      | low      | low      |      0 | clear       |
      | low      | low      |      1 | unavailable |
      | low      | high     |      1 | unavailable |
      | high     | high     |      2 | unavailable |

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

  Scenario: A pending evaluation keeps its originating run and attempt
    Then a deferred audit stays on its original run and attempt and cannot queue a foreign draft
