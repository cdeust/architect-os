Feature: The recurring scan picks one area a day, and its new alerts become one intent (journal §421)
  The two jobs of codebase-scan.yml that hold no model run through their composition root, over a copy of the committed
  files and a GitHub that answers from a list of runs. The clock says 2026-03-31, 05:43 UTC. No scenario asks a model.
  In the lists below, "steps:published:25" is a scan of the area "steps" on the 25th whose alerts were published.

  Scenario: the intent of a scan is in the form the Plan reads
    That each committed file is in one area is in features/repository/scan-areas.feature, which asks git.
    Then every part of the intent of a scan is a part of the form of the Plan

  Scenario: the first pass takes the areas in the order of the file, which is the baseline
    Given a repository that was scanned as ""
    When the job "select" of the scan runs
    Then it exits 0, reads the area "isolation" and gives its files
    And the files it gives are "packages/sandbox/profiles/reviewer.json packages/sandbox/src/builder.ts"

  Scenario Outline: the area read is the due one whose last call is the oldest: <case>
    Given a repository that was scanned as "<calls>"
    When the job "select" of the scan runs
    Then it exits 0, reads the area "<area>" and gives its files

    Examples:
      | case                                              | area        | calls                                                                                                                                                                                                    |
      | an area never read comes before one read long ago | steps       | isolation:published:05                                                                                                                                                                                   |
      | an area that failed takes its turn after the others | steps     | isolation:failed:30                                                                                                                                                                                      |
      | published is what counts, not read                | steps       | isolation:unpublished:30                                                                                                                                                                                 |
      | a scan no model answered is no scan               | isolation   | isolation:skipped:30                                                                                                                                                                                     |
      | a job that never reached its model is no scan     | isolation   | isolation:absent:30                                                                                                                                                                                      |
      | the oldest call of those that are due             | workflows   | isolation:published:24 steps:published:23 workflows:published:22 credentials:published:24 data:published:21 delivery:published:21 planning:published:21 gate:published:21 maintain:published:21           |
      | the seventh day after, an area is due again       | isolation   | isolation:published:24 steps:published:25 workflows:published:25 credentials:published:25 data:published:21 delivery:published:21 planning:published:21 gate:published:21 maintain:published:21           |
      | the last call of an area, not its first           | steps       | isolation:published:18 isolation:published:23 steps:published:21 workflows:published:25 credentials:published:25 data:published:20 delivery:published:20 planning:published:20 gate:published:20 maintain:published:20 |

  Scenario: a call is on the log with what became of it, then the choice
    Given a repository that was scanned as "isolation:published:29 steps:failed:30"
    When the job "select" of the scan runs
    Then the log of the scan says:
      | {"event":"scan-call","area":"steps","day":"2026-03-30","published":false}    |
      | {"event":"scan-call","area":"isolation","day":"2026-03-29","published":true} |
      | {"event":"scan-choice","choice":"scan","area":"workflows"}                   |

  Scenario Outline: no area is read when <case>
    Given a repository that was scanned as "<calls>"
    When the job "select" of the scan runs
    Then it exits 0, reads no area and says <choice>

    Examples:
      | case                              | choice                                                             | calls |
      | none is due                       | {"event":"scan-choice","choice":"nothing-due"}                     | isolation:published:25 steps:published:25 workflows:published:25 credentials:published:25 data:published:21 delivery:published:21 planning:published:21 gate:published:21 maintain:published:21 |
      | seven days hold six calls already | {"event":"scan-choice","choice":"budget-spent","area":"steps"}     | isolation:failed:25 isolation:failed:26 isolation:failed:27 isolation:failed:28 isolation:failed:29 isolation:failed:30 |

  Scenario: a call of the seventh day before is out of the budget
    Given a repository that was scanned as "isolation:failed:24 isolation:failed:26 isolation:failed:27 isolation:failed:28 isolation:failed:29 isolation:failed:30"
    When the job "select" of the scan runs
    Then it exits 0, reads the area "steps" and gives its files

  Scenario Outline: a scan <origin> counts for nothing
    A pull request may rewrite the workflow and name its jobs as it likes: such a run must not keep an area unread.
    Given a repository that was scanned <origin> as "isolation:published:30"
    When the job "select" of the scan runs
    Then it exits 0, reads the area "isolation" and gives its files

    Examples:
      | origin              |
      | from a fork         |
      | from another branch |
      | from a pull request |

  Scenario: the days looked back on are those of the slowest area
    Given a repository that was scanned as ""
    When the job "select" of the scan runs
    Then it asked for the runs from "2026-03-03" to "2026-03-31"

  Scenario Outline: nothing is read when <case>
    Given a repository that was scanned as ""
    And <case>
    When the job "select" of the scan runs
    Then it exits 2, warns "<refusal>" and outputs nothing

    Examples:
      | case                                       | refusal                                                                   |
      | GitHub does not give the runs of the scan  | architect-os watch: METRIC_UNREAD: status 404                                     |
      | the file of the areas is gone              | architect-os watch: BANDS_FILE_MISSING: tools/watch/scans.json            |
      | the list of the committed files is gone    | architect-os watch: BANDS_FILE_MISSING: committed.txt                     |
      | no committed file is in the area           | architect-os watch: SCAN_AREA_EMPTY: isolation                            |

  Scenario: new alerts leave one intent that names them by their numbers alone
    Given a repository that was scanned as ""
    When the job "hold" of the scan runs for the area "steps" with the alerts "[4,12]"
    Then it exits 0 and its one intent "codebase-scan-steps.intent.md" is one the Plan reads, whose problem ends with:
      """
      Area steps, read at commit 0123456789abcdef0123456789abcdef01234567 by codebase-scan.yml, run 900, attempt 2.

      The new alerts:

      - alert 4: https://github.com/cdeust/architect-os/security/code-scanning/4
      - alert 12: https://github.com/cdeust/architect-os/security/code-scanning/12
      """
    And the log of the scan says:
      | {"event":"scan-held","area":"steps","alerts":[4,12],"path":"codebase-scan-steps.intent.md"} |

  Scenario Outline: no intent is held for <case>
    Given a repository that was scanned as ""
    When the job "hold" of the scan runs for the area "<area>" with the alerts "<alerts>"
    Then it exits 2, warns "<refusal>" and outputs nothing

    Examples:
      | case                        | area   | alerts      | refusal                                      |
      | an area nobody declared     | others | [4]         | architect-os watch: SCAN_AREA_UNKNOWN        |
      | a text for a number         | steps  | ["a flaw"]  | architect-os watch: SCAN_ALERTS_REFUSED: 0   |
      | an alert numbered zero      | steps  | [0]         | architect-os watch: SCAN_ALERTS_REFUSED: 0   |
      | a list that is not JSON     | steps  | 4,12        | architect-os watch: SCAN_ALERTS_REFUSED: not JSON |

  Scenario Outline: the jobs of the scan run nowhere but in codebase-scan.yml of main: <case>
    Given a repository that was scanned as ""
    When the job "select" of the scan runs with <case>
    Then it exits 2, warns "architect-os watch: BANDS_HOST_UNAVAILABLE" and outputs nothing

    Examples:
      | case                 |
      | the workflow bands   |
      | another branch       |

  Scenario Outline: a copy of the areas with <fault> is refused
    Then a copy of the areas with <path> set to <value> is refused as "<refusal>"

    Examples:
      | fault                               | path             | value                                                        | refusal                            |
      | another version                     | version          | 2                                                            | SCANS_REFUSED: version             |
      | another workflow                    | workflow         | "bands.yml"                                                  | SCANS_REFUSED: workflow            |
      | another repository                  | repository       | "other/fork"                                                 | SCANS_REFUSED: repository          |
      | another branch                      | branch           | "next"                                                       | SCANS_REFUSED: branch              |
      | the event of a pull request         | events.0         | "pull_request"                                               | SCANS_REFUSED: events.0            |
      | another second event                | events.1         | "push"                                                       | SCANS_REFUSED: events.1            |
      | a budget of nothing                 | perWeek          | 0                                                            | SCANS_REFUSED: perWeek             |
      | a budget under the rhythm           | perWeek          | 5                                                            | SCANS_REFUSED: perWeek             |
      | no area                             | areas            | []                                                           | SCANS_REFUSED: areas               |
      | two areas of one name               | areas.1.id       | "isolation"                                                  | SCANS_REFUSED: areas               |
      | a name in capitals                  | areas.0.id       | "Isolation"                                                  | SCANS_REFUSED: areas.0.id          |
      | a name with a slash                 | areas.0.id       | "a/b"                                                        | SCANS_REFUSED: areas.0.id          |
      | a name of 41 letters                | areas.0.id       | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"                  | SCANS_REFUSED: areas.0.id          |
      | an expression that cannot be read   | areas.0.files    | "("                                                          | SCANS_REFUSED: areas.0.files       |
      | an area read every zero days        | areas.0.everyDays | 0                                                           | SCANS_REFUSED: areas.0.everyDays   |
      | a key the schema does not know      | areas.0.owner    | "me"                                                         | SCANS_REFUSED: areas.0             |
      | an unread rule that cannot be read  | unscanned        | "["                                                          | SCANS_REFUSED: unscanned           |
      | evidence under no section           | intent.evidence  | "Proof"                                                      | SCANS_REFUSED: intent.evidence     |
      | an empty title                      | intent.title     | ""                                                           | SCANS_REFUSED: intent.title        |
      | an owner nobody knows               | owner            | "me"                                                         | SCANS_REFUSED: root                |

  Scenario Outline: a copy of the areas with <change> loads
    Then a copy of the areas with <path> set to <value> loads

    Examples:
      | change                         | path       | value                                        |
      | a larger budget                | perWeek    | 7                                            |
      | a name of 40 letters           | areas.0.id | "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"   |
      | a name of one letter           | areas.0.id | "a"                                          |
      | the rhythm of its whole budget | areas      | [{"id":"a","files":"a","everyDays":2},{"id":"b","files":"b","everyDays":7},{"id":"c","files":"c","everyDays":7},{"id":"d","files":"d","everyDays":14}] |
