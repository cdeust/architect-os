Feature: The recurring scan reads every part that is due, and its new alerts become one intent (journal §421)
  The two jobs of codebase-scan.yml that hold no model run through their composition root, over a copy of the committed
  files and a GitHub that answers from a list of runs. The clock says 2026-03-31, 05:43 UTC. No scenario asks a model.
  An area is read in parts, as many as its size asks for: here "steps" has two, every other area one. In the lists below,
  "steps/2:again:25" is a pass over the second part of "steps" on the 25th whose alerts were published, one of them new.

  Scenario: the intent of a scan is in the form the Plan reads
    That each committed file is in one area is in features/repository/scan-areas.feature, which asks git.
    Then every part of the intent of a scan is a part of the form of the Plan

  Scenario: the first run reads every part of every area, in the order of the file, which is the baseline
    Given a repository that was scanned as ""
    When the job "select" of the scan runs
    Then it exits 0 and gives the parts "isolation 1, steps 1, steps 2, workflows 1, credentials 1, data 1, delivery 1, planning 1, gate 1, maintain 1"
    And it wrote down when it chose, "2026-03-31T05:43:00Z", for each area all its files, and for each part:
      | isolation 1 | packages/sandbox/profiles/reviewer.json, packages/sandbox/src/builder.ts |
      | steps 1     | packages/sandbox/prompts/build.md.txt, packages/sandbox/src/start.ts     |
      | steps 2     | packages/sandbox/src/step.ts                                             |

  Scenario Outline: a part is read again <case>
    Given a repository whose parts were all read on the 25 with nothing new, then "<calls>"
    When the job "select" of the scan runs
    Then it exits 0 and gives the parts "<parts>"

    Examples:
      | case                                                    | calls                                  | parts                |
      | not before its number of days                           |                                        |                      |
      | at once when its last pass found something new          | isolation/1:again:30                   | isolation 1          |
      | at once when a flaw it found is in no alert             | steps/2:unsent:30                      | steps 2              |
      | at once when its run was stopped once it had published  | steps/2:stopped:30                     | steps 2              |
      | at once when the job that says it is whole was lost     | steps/2:lost:30                        | steps 2              |
      | at once when its alerts did not reach the repository    | steps/2:unpublished:30                 | steps 2              |
      | at once when its flaws were not judged, main had moved  | steps/2:unjudged:30                    | steps 2              |
      | at once when the model failed                           | steps/1:failed:30                      | steps 1              |
      | not because of a job whose model was never asked        | steps/1:skipped:30                     |                      |
      | not because of a job that ended before its model        | steps/1:absent:30                      |                      |
      | the one that waits for the longest time first           | steps/2:again:29 isolation/1:again:30  | steps 2, isolation 1 |
      | not once its last pass found nothing, whatever came before | steps/2:again:29 steps/2:finished:30 |                      |
      | once its last pass found something, whatever came before | steps/2:finished:29 steps/2:again:30  | steps 2              |

  Scenario: the seventh day after, a part of a weekly area is due again, and no part of a monthly one
    Given a repository whose parts were all read on the 24 with nothing new, then ""
    When the job "select" of the scan runs
    Then it exits 0 and gives the parts "isolation 1, steps 1, steps 2, workflows 1, credentials 1"

  Scenario Outline: a run started again counts from the day it was, for what its new attempt did: <case>
    GitHub starts a run again up to 30 days after it was created, whole or by its failed jobs, and keeps its first date.
    Given a repository whose parts were all read on the 24 with nothing new, then ""
    And a run of "<created>" that read "isolation 1", <first>, and was started again on "<again>", <second>
    When the job "select" of the scan runs
    Then it exits 0 and gives the parts "<parts>"

    Examples:
      | case                                                    | created    | first    | again      | second   | parts                                              |
      | created before the slowest area was due                 | 2026-02-28 | failed   | 2026-03-29 | finished | steps 1, steps 2, workflows 1, credentials 1       |
      | its second reading failed, whatever the first published | 2026-03-29 | finished | 2026-03-30 | failed   | steps 1, steps 2, workflows 1, credentials 1, isolation 1 |
      | its second pass found nothing, the first one something  | 2026-03-29 | again    | 2026-03-30 | finished | steps 1, steps 2, workflows 1, credentials 1       |

  Scenario Outline: a run that ended before the slowest area was due is not opened: ended on <again>
    Given a repository that was scanned as ""
    And a run of "2026-02-10" that read "isolation 1", finished, and was started again on "<again>", finished
    When the job "select" of the scan runs
    Then it asked for the jobs of <count> runs

    Examples:
      | again      | count |
      | 2026-03-02 | 0     |
      | 2026-03-03 | 1     |

  Scenario: the scan keeps its own page size when the control bands use smaller pages
    Given a repository that was scanned as "isolation/1:finished:29"
    When the job "select" of the scan runs
    Then it read the jobs of all attempts in 1 page of at most 100

  Scenario: a call is on the log with what became of it, then the choice
    Given a repository that was scanned as "isolation/1:finished:29 steps/2:failed:30"
    When the job "select" of the scan runs
    Then the log of the scan says:
      | {"event":"scan-call","part":"steps 2","day":"2026-03-30","finished":false}    |
      | {"event":"scan-call","part":"isolation 1","day":"2026-03-29","finished":true} |
      | {"event":"scan-choice","parts":["steps 1","workflows 1","credentials 1","data 1","delivery 1","planning 1","gate 1","maintain 1","steps 2"],"waiting":0} |

  Scenario: a repository of 1,000 parts is read whole, as many at a time as a run of GitHub holds
    Given a repository that was scanned as ""
    And 1000 files as large as a session in the area "workflows"
    When the scan runs until no part is due
    Then its runs read 256, 256, 256, 242 parts, no part twice

  Scenario: an area that grows by a part has that part read, and not the others again
    Given a repository whose parts were all read on the 30 with nothing new, then ""
    And 1 file as large as a session in the area "workflows"
    When the job "select" of the scan runs
    Then it exits 0 and gives the parts "workflows 2"

  Scenario Outline: a scan <origin> counts for nothing
    A pull request may rewrite the workflow and name its jobs as it likes: such a run must not keep a part unread.
    Given a repository that was scanned <origin> as "isolation/1:finished:30"
    When the job "select" of the scan runs
    Then the log of the scan says:
      | {"event":"scan-choice","parts":["isolation 1","steps 1","steps 2","workflows 1","credentials 1","data 1","delivery 1","planning 1","gate 1","maintain 1"],"waiting":0} |

    Examples:
      | origin              |
      | from a fork         |
      | from another branch |
      | from a pull request |

  Scenario: the days looked back on are those of the slowest area, and the 30 a run can be started again in
    Given a repository that was scanned as ""
    When the job "select" of the scan runs
    Then it asked for the runs from "2026-02-01" to "2026-03-31"

  Scenario: a limit of GitHub is waited for, and the day is not lost
    Given a repository that was scanned as ""
    And GitHub asks for 1800 seconds before it gives the runs of the scan
    When the job "select" of the scan runs
    Then it waited 1800 seconds, exits 0 and gives the parts of a first pass

  Scenario Outline: nothing is read when <case>
    Given a repository that was scanned as ""
    And <case>
    When the job "select" of the scan runs
    Then it exits 2, warns "<refusal>" and outputs nothing

    Examples:
      | case                                       | refusal                                                                   |
      | GitHub does not give the runs of the scan  | architect-os watch: METRIC_UNREAD: status 404                             |
      | the file of the areas is gone              | architect-os watch: BANDS_FILE_MISSING: tools/watch/scans.json            |
      | the list of the committed files is gone    | architect-os watch: BANDS_FILE_MISSING: committed.txt                     |
      | no committed file is in the first area     | architect-os watch: SCAN_AREA_EMPTY: isolation                            |
      | the only file of an area is a link         | architect-os watch: SCAN_AREA_EMPTY: isolation                            |
      | a committed file has no size               | architect-os watch: SCAN_FILES_REFUSED                                    |
      | the list of the committed files is cut     | architect-os watch: SCAN_FILES_REFUSED                                    |

  Scenario Outline: a decision that the table does not know is refused by its name and its question: <decision>, <case>
    Given a repository that was scanned as "steps/1:finished:30"
    And GitHub asks for 1800 seconds before it gives the runs of the scan
    And the table "<table>" <fault>
    When the job "select" of the scan runs
    Then it exits 2, warns "architect-os watch: DECISION_UNKNOWN: <question>" and outputs nothing

    Examples:
      | decision | table       | case             | fault                                  | question                                                                          |
      | wait     | github_wait | it is absent     | lacks the decision "wait"              | wait: answered server_error limit too_many retry_after spent names_a_limit answer |
      | wait     | github_wait | its facts differ | reads "read" for "answered" in "wait"  | wait: answered server_error limit too_many retry_after spent names_a_limit answer |
      | patience | github_wait | it is absent     | lacks the decision "patience"          | patience: asked_again fits answer                                                 |
      | turn     | scan_rhythm | its facts differ | reads "over" for "days_over" in "turn" | turn: ended days_over answer                                                      |

  Scenario: a link and a module are no file to read
    Then of a file, a program, a link and a module, the list of the committed files keeps the first two

  Scenario Outline: a list of committed files <broken> is no list
    Then a list of committed files "<broken>" is refused

    Examples:
      | broken                    |
      | with an empty entry       |
      | with a word before a mode |
      | with a file of no name    |

  Scenario: new alerts leave one intent that names them by their numbers alone
    Given a repository that was scanned as ""
    When the job "hold" of the scan runs for the part "steps 2" with the alerts "[4,12]"
    Then it exits 0 and its one intent "codebase-scan-steps-2.intent.md" is one the Plan reads, whose problem ends with:
      """
      Part steps 2, read at commit 0123456789abcdef0123456789abcdef01234567 by codebase-scan.yml, run 900, attempt 2.

      The new alerts:

      - alert 4: https://github.com/cdeust/architect-os/security/code-scanning/4
      - alert 12: https://github.com/cdeust/architect-os/security/code-scanning/12
      """
    And the log of the scan says:
      | {"event":"scan-held","part":"steps 2","alerts":[4,12],"path":"codebase-scan-steps-2.intent.md"} |

  Scenario Outline: no intent is held for <case>
    Given a repository that was scanned as ""
    When the job "hold" of the scan runs for the part "<part>" with the alerts "<alerts>"
    Then it exits 2, warns "<refusal>" and outputs nothing

    Examples:
      | case                                | part        | alerts      | refusal                                           |
      | a part of an area nobody declared   | others 1    | [4]         | architect-os watch: SCAN_PART_UNKNOWN             |
      | an area without its part            | steps       | [4]         | architect-os watch: SCAN_PART_UNKNOWN             |
      | a part numbered zero                | steps 0     | [4]         | architect-os watch: SCAN_PART_UNKNOWN             |
      | a part with a path after it         | steps 1/x   | [4]         | architect-os watch: SCAN_PART_UNKNOWN             |
      | a part with a word before it        | a steps 1   | [4]         | architect-os watch: SCAN_PART_UNKNOWN             |
      | a text for a number                 | steps 1     | ["a flaw"]  | architect-os watch: SCAN_ALERTS_REFUSED: 0        |
      | an alert numbered zero              | steps 1     | [0]         | architect-os watch: SCAN_ALERTS_REFUSED: 0        |
      | a list that is not JSON             | steps 1     | 4,12        | architect-os watch: SCAN_ALERTS_REFUSED: not JSON |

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
      | a session that reads nothing        | sessionBytes     | 0                                                            | SCANS_REFUSED: sessionBytes        |
      | no area                             | areas            | []                                                           | SCANS_REFUSED: areas               |
      | two areas of one name               | areas.1.id       | "isolation"                                                  | SCANS_REFUSED: areas               |
      | a name in capitals                  | areas.0.id       | "Isolation"                                                  | SCANS_REFUSED: areas.0.id          |
      | a name with a slash                 | areas.0.id       | "a/b"                                                        | SCANS_REFUSED: areas.0.id          |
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
      | a smaller session              | sessionBytes | 1                                          |
      | a name of one letter           | areas.0.id | "a"                                          |
      | one area                       | areas      | [{"id":"a","files":"a","everyDays":1}]       |
