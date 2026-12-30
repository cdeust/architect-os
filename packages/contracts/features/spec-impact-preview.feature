Feature: A Spec impact projection is shown beside a Plan only if it is the one the operator expected

  `readSpecImpactContext` reads two documents the operator kept: the snapshot and digest it expected, and the
  `plan_impact_context_v1` projection Spec returned. The fixtures were written by Spec's own projection code at the
  pinned producer (journal §294). A malformed document is refused as invalid; a well-formed one for another run,
  Step, snapshot or digest is refused as a mismatch. Nothing is returned beside a refusal.

  Scenario Outline: the projection Spec wrote for the expected snapshot is returned whole: <fixture>
    Then the "<fixture>" Spec impact projection is returned for the run and Step of the first Plan

    Examples:
      | fixture |
      | simple  |
      | wide    |

  Scenario: a projection of more paths and facts than any fixture, with long names, is returned whole
    Then a Spec impact projection of 1000 paths and 1000 facts is returned whole

  Scenario Outline: a document outside its schema is refused as invalid: <document> <pointer>
    Then the "simple" Spec impact documents with the <document> at "<pointer>" set to <value> are refused with "PLAN_IMPACT_CONTEXT_INVALID"

    Examples:
      | document   | pointer                    | value                                                                 |
      | expected   |                            | null                                                                  |
      | projection |                            | []                                                                    |
      | expected   | /evidence_sha256           | "x37c160944ad14eb5efe77c17775d073435d1ba06b74911f111e9cdb409ecf6bc"   |
      | expected   | /evidence_sha256           | "37c160944ad14eb5efe77c17775d073435d1ba06b74911f111e9cdb409ecf6bcx"   |
      | expected   | /evidence_sha256           | "37C160944AD14EB5EFE77C17775D073435D1BA06B74911F111E9CDB409ECF6BC"    |
      | expected   | /snapshot/commit           | "xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"                           |
      | expected   | /snapshot/commit           | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaax"                           |
      | expected   | /snapshot/commit           | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"                             |
      | expected   | /snapshot/paths            | []                                                                    |
      | expected   | /snapshot/symbol           | ""                                                                    |
      | expected   | /snapshot/symbol           | "src.js::net\\u0007"                                                  |
      | expected   | /snapshot/symbol           | "src.js::net\\u200b"                                                  |
      | expected   | /run_id                    | 7                                                                     |
      | expected   | /extra                     | true                                                                  |
      | projection | /impact/provenance         | "attested"                                                            |
      | projection | /impact/approval_binding   | "plan"                                                                |
      | projection | /impact/coverage/freshness | "stale"                                                               |
      | projection | /impact/coverage/epistemic | "exact"                                                               |
      | projection | /impact/version            | "impact_evidence_v2"                                                  |
      | projection | /impact/extra              | true                                                                  |

  Scenario Outline: a well-formed document for another run, Step, snapshot or observation is refused as a mismatch: <document> <pointer>
    Then the "simple" Spec impact documents with the <document> at "<pointer>" set to <value> are refused with "PLAN_IMPACT_CONTEXT_MISMATCH"

    Examples:
      | document   | pointer                 | value                                                                |
      | expected   | /run_id                 | "another-run"                                                        |
      | expected   | /step                   | "another-step"                                                       |
      | projection | /run_id                 | "another-run"                                                        |
      | projection | /step                   | "another-step"                                                       |
      | expected   | /snapshot/commit        | "dddddddddddddddddddddddddddddddddddddddd"                           |
      | expected   | /snapshot/tree          | "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"                           |
      | expected   | /snapshot/paths         | ["other.js"]                                                         |
      | expected   | /snapshot/paths         | ["src.js", "other.js"]                                               |
      | expected   | /snapshot/symbol        | "src.js::other"                                                      |
      | expected   | /evidence_sha256        | "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"   |
      | projection | /impact/evidence_sha256 | "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"   |
      | projection | /impact/facts/0/caller  | "src.js::other"                                                      |
      | projection | /impact/facts           | []                                                                   |
