Feature: case observations of one runner distinguish the result of a case from the result of its batch
  A completed prefix does not tell us that a later case completed. A cleanup failure or an
  incomplete terminal observation must not erase the reason of a case already known to fail.

  # P = a passed case; F = a failed case; - = no recorded result
  # The first three cases are in a.feature, the fourth in b.feature.
  # A case active at line 14 of a.feature is another case not in the selection.
  Scenario Outline: the host interprets <kind>
    Then the run observations "<seen>" with active case "<active>", terminal "<terminal>", process "<process>", duration <duration> and hooks "<hooks>" establish "<statuses>" across <reached> files

    Examples:
      | kind                                       | seen | active | terminal | process    | duration | hooks | statuses                                    | reached |
      | completed green runner                     | PPPP | none   | pass     | success    | 20       | none  | passed passed passed passed                 | 2       |
      | normal mixed batch                         | PFPP | none   | fail     | failure    | 20       | none  | passed failed passed passed                 | 2       |
      | process cannot start cases                 | ---- | none   | missing  | failure    | 20       | none  | unreached unreached unreached unreached     | 2       |
      | runner ends during a case                  | P--- | second | missing  | exit-3     | 20       | none  | passed failed unreached -                   | 1       |
      | runner exhausts its memory                 | P--- | second | missing  | abort      | 20       | none  | passed failed unreached -                   | 1       |
      | runner externally stopped                  | P--- | second | missing  | terminated | 20       | none  | passed killed killed -                      | 1       |
      | deadline at equal durations                | P--- | second | missing  | deadline   | 20       | none  | passed late late late                       | 2       |
      | deadline exceeded by one ms                | P--- | second | missing  | deadline   | 21       | none  | passed hung late late                       | 2       |
      | deadline before any case                   | ---- | none   | missing  | deadline   | 21       | none  | late late late late                         | 2       |
      | no terminal observation after green        | PPPP | none   | missing  | terminated | 20       | none  | unfinished unfinished unfinished unfinished | 2       |
      | no terminal after mixed observations       | PFPP | none   | missing  | terminated | 20       | none  | unfinished failed? unfinished unfinished    | 2       |
      | another case interrupted                   | P--- | other  | missing  | terminated | 20       | none  | unfinished killed killed -                  | 1       |
      | successful cases and failed cleanup        | PPPP | none   | missing  | failure    | 20       | fail  | run_failed run_failed run_failed run_failed | 2       |
      | failed setup leaves all unplayed           | ---- | none   | missing  | failure    | 20       | fail  | run_failed run_failed run_failed run_failed | 2       |
      | failed cleanup with mixed cases            | PFPP | none   | missing  | failure    | 20       | fail  | run_failed failed run_failed run_failed     | 2       |
      | reported end inconsistent with active case | P--- | second | pass     | deadline   | 20       | none  | unfinished late late late                   | 2       |
      | recorded completion but process failed     | PPPP | none   | pass     | failure    | 20       | none  | unfinished unfinished unfinished unfinished | 2       |

  Scenario: a reported current file absent from the selected file list is not a basis for retrying the same batch
    Then a runner observation referring to an unlisted active file establishes no progress
